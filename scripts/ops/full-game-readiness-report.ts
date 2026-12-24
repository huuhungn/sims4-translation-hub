import '../../lib/env-loader-config';
import { readdir, readFile, stat, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { inArray, sql } from 'drizzle-orm';
import { db } from '../../db';
import { gameKnowledgeBase, translations } from '../../db/schema';
import { staleScoreSql } from '../../domain/evaluation/freshness';
import { buildEvaluationPromptHash, EVALUATION_VERSION } from '../../lib/evaluation-metadata';
import { loadLocalEnvFile, printDbTarget } from '../../lib/env-loader';
import { getConfiguredEvaluationChatModelName } from '../../services/ollama.service';
import { getOpsQueueHealth } from '../../services/ops.service';
import { getActivePrompts } from '../../services/prompt.service';
import type { CandidateScore } from '../../types';
import { buildApprovedQualityAudit } from './approved-quality-sweep';

type ScoreFreshnessSummary = {
  translationsWithScores: number;
  candidateScores: number;
  staleCandidateScores: number;
  staleTranslationsEstimate: number;
  translationsWithFreshScoredCandidate: number;
  translationsWithoutFreshScoredCandidate: number;
  notScoredScores: number;
  notScoredTranslationsEstimate: number;
  translationsWithoutScoredCandidate: number;
  legacyGemmaLatestScores: number;
  legacyGemmaLatestTranslationsEstimate: number;
  legacyGemmaLatestTranslationsWithoutFreshScore: number;
};

type KnowledgeSummaryRow = {
  sourceLabel: string;
  sourceConfidence: string;
  chunks: number;
  embeddedChunks: number;
  latestUpdatedAt: string | null;
  latestRevisionAt: string | null;
};

type LatestQualityRunSummary = {
  path: string | null;
  runId: string | null;
  selectedCount: number;
  scoredCount: number;
  notScoredCount: number;
  failedCount: number;
  manualReviewRows: number;
  currentManualReviewRows: number;
  currentManualReviewSampleIds: number[];
};

type Gate = {
  name: string;
  ok: boolean;
  detail: string;
};

const REPORT_DIR = path.join('.omx', 'reports');
const FANON_REFERENCE_CONFIDENCE = 'fanon_reference';
const MANUAL_REVIEW_HARD_BLOCKERS = new Set([
  'source_copy',
  'english_dominant',
  'mixed_language',
  'format_mismatch',
  'empty_translation',
  'literal_mistranslation',
  'grounding_hallucination',
]);
const APPROVED_WARNING_KEEP_CATEGORIES = new Set([
  'acceptable_preserved_name',
  'acceptable_loanword',
  'acceptable_stylized_text',
  'audit_false_positive',
  'score_metadata_only',
]);

function percent(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 1000) / 10 : 0;
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

async function getScoreFreshnessSummary(): Promise<ScoreFreshnessSummary> {
  const prompts = await getActivePrompts();
  const promptHash = buildEvaluationPromptHash(prompts.evaluationPrompt);
  const modelName = getConfiguredEvaluationChatModelName();
  const stalePredicate = sql`
    ${staleScoreSql(sql, 'score', { evaluationVersion: EVALUATION_VERSION, promptHash, modelName }, '\n    or ')}
  `;
  const notScoredPredicate = sql`
    coalesce(score ->> 'scoreStatus', '') = 'not_scored'
    or coalesce(score ->> 'llmFallbackReason', '') <> ''
    or coalesce(score ->> 'qualityFallbackReason', '') <> ''
  `;
  const scoredCandidatePredicate = sql`
    coalesce(score ->> 'scoreStatus', 'scored') <> 'not_scored'
  `;
  const freshScoredCandidatePredicate = sql`
    ${scoredCandidatePredicate}
    and not (${stalePredicate})
  `;
  const legacyPredicate = sql`
    coalesce(score ->> 'modelName', '') = 'gemma4:latest'
    or score::text ilike '%gemma4:latest%'
  `;
  const rows = await db.execute<{
    translations_with_scores: number;
    candidate_scores: number;
    stale_candidate_scores: number;
    stale_translations_estimate: number;
    translations_with_fresh_scored_candidate: number;
    translations_without_fresh_scored_candidate: number;
    not_scored_scores: number;
    not_scored_translations_estimate: number;
    translations_without_scored_candidate: number;
    legacy_gemma_latest_scores: number;
    legacy_gemma_latest_translations_estimate: number;
    legacy_gemma_latest_translations_without_fresh_score: number;
  }>(sql`
    with score_rows as (
      select
        t.id,
        score,
        (${stalePredicate}) as is_stale,
        (${notScoredPredicate}) as is_not_scored,
        (${scoredCandidatePredicate}) as is_scored,
        (${freshScoredCandidatePredicate}) as is_fresh_scored,
        (${legacyPredicate}) as is_legacy
      from ${translations} t
      cross join lateral jsonb_array_elements(t.candidate_scores) as score
      where t.candidate_scores is not null
        and jsonb_typeof(t.candidate_scores) = 'array'
    ),
    translation_flags as (
      select
        id,
        count(score)::int as score_count,
        bool_or(is_stale) as has_stale,
        bool_or(is_not_scored) as has_not_scored,
        bool_or(is_scored) as has_scored,
        bool_or(is_fresh_scored) as has_fresh_scored,
        bool_or(is_legacy) as has_legacy
      from score_rows
      group by id
    )
    select
      count(distinct id)::int as translations_with_scores,
      coalesce(sum(score_count), 0)::int as candidate_scores,
      (select count(*)::int from score_rows where is_stale) as stale_candidate_scores,
      count(*) filter (where has_stale)::int as stale_translations_estimate,
      count(*) filter (where has_fresh_scored)::int as translations_with_fresh_scored_candidate,
      count(*) filter (where not has_fresh_scored)::int as translations_without_fresh_scored_candidate,
      (select count(*)::int from score_rows where is_not_scored) as not_scored_scores,
      count(*) filter (where has_not_scored)::int as not_scored_translations_estimate,
      count(*) filter (where not has_scored)::int as translations_without_scored_candidate,
      (select count(*)::int from score_rows where is_legacy) as legacy_gemma_latest_scores,
      count(*) filter (where has_legacy)::int as legacy_gemma_latest_translations_estimate,
      count(*) filter (where has_legacy and not has_fresh_scored)::int as legacy_gemma_latest_translations_without_fresh_score
    from translation_flags
  `);
  const row = rows[0];
  return {
    translationsWithScores: Number(row?.translations_with_scores ?? 0),
    candidateScores: Number(row?.candidate_scores ?? 0),
    staleCandidateScores: Number(row?.stale_candidate_scores ?? 0),
    staleTranslationsEstimate: Number(row?.stale_translations_estimate ?? 0),
    translationsWithFreshScoredCandidate: Number(row?.translations_with_fresh_scored_candidate ?? 0),
    translationsWithoutFreshScoredCandidate: Number(row?.translations_without_fresh_scored_candidate ?? 0),
    notScoredScores: Number(row?.not_scored_scores ?? 0),
    notScoredTranslationsEstimate: Number(row?.not_scored_translations_estimate ?? 0),
    translationsWithoutScoredCandidate: Number(row?.translations_without_scored_candidate ?? 0),
    legacyGemmaLatestScores: Number(row?.legacy_gemma_latest_scores ?? 0),
    legacyGemmaLatestTranslationsEstimate: Number(row?.legacy_gemma_latest_translations_estimate ?? 0),
    legacyGemmaLatestTranslationsWithoutFreshScore: Number(row?.legacy_gemma_latest_translations_without_fresh_score ?? 0),
  };
}

async function getKnowledgeSummary(): Promise<KnowledgeSummaryRow[]> {
  const rows = await db.execute<{
    source_label: string | null;
    source_confidence: string | null;
    chunks: number;
    embedded_chunks: number;
    latest_updated_at: Date | string | null;
    latest_revision_at: Date | string | null;
  }>(sql`
    select
      coalesce(${gameKnowledgeBase.canonicalSourceLabel}, 'unknown') as source_label,
      coalesce(${gameKnowledgeBase.sourceConfidence}, 'unknown') as source_confidence,
      count(*)::int as chunks,
      count(${gameKnowledgeBase.embedding})::int as embedded_chunks,
      max(${gameKnowledgeBase.updatedAt}) as latest_updated_at,
      max(${gameKnowledgeBase.wikiRevisionTimestamp}) as latest_revision_at
    from ${gameKnowledgeBase}
    where ${gameKnowledgeBase.sourceType} = 'wiki'
      and ${gameKnowledgeBase.knowledgeLifecycle} = 'active'
    group by 1, 2
    order by 1, 2
  `);
  return rows.map((row) => ({
    sourceLabel: row.source_label ?? 'unknown',
    sourceConfidence: row.source_confidence ?? 'unknown',
    chunks: Number(row.chunks ?? 0),
    embeddedChunks: Number(row.embedded_chunks ?? 0),
    latestUpdatedAt: row.latest_updated_at ? new Date(row.latest_updated_at).toISOString() : null,
    latestRevisionAt: row.latest_revision_at ? new Date(row.latest_revision_at).toISOString() : null,
  }));
}

async function findLatestQualityRunReport(): Promise<LatestQualityRunSummary> {
  const empty: LatestQualityRunSummary = {
    path: null,
    runId: null,
    selectedCount: 0,
    scoredCount: 0,
    notScoredCount: 0,
    failedCount: 0,
    manualReviewRows: 0,
    currentManualReviewRows: 0,
    currentManualReviewSampleIds: [],
  };
  const entries = await readdir(REPORT_DIR).catch(() => []);
  const candidates = await Promise.all(entries
    .filter((name) => /^quality-translate-eval-run-.+\.json$/.test(name))
    .map(async (name) => {
      const fullPath = path.join(REPORT_DIR, name);
      const info = await stat(fullPath);
      return { fullPath, mtimeMs: info.mtimeMs };
    }));
  const latest = candidates.sort((left, right) => right.mtimeMs - left.mtimeMs)[0];
  if (!latest) return empty;
  const parsed = JSON.parse(await readFile(latest.fullPath, 'utf8')) as {
    runId?: unknown;
    selectedCount?: unknown;
    scoredCount?: unknown;
    notScoredCount?: unknown;
    evaluationFailedCount?: unknown;
    manualReviewRows?: unknown;
  };
  const manualReviewIds = Array.isArray(parsed.manualReviewRows)
    ? parsed.manualReviewRows
        .map((row) => typeof row === 'object' && row !== null && 'id' in row ? Number((row as { id?: unknown }).id) : NaN)
        .filter((id) => Number.isInteger(id) && id > 0)
    : [];
  const currentManualReview = await summarizeCurrentManualReviewRows(manualReviewIds);
  return {
    path: latest.fullPath,
    runId: typeof parsed.runId === 'string' ? parsed.runId : null,
    selectedCount: typeof parsed.selectedCount === 'number' ? parsed.selectedCount : 0,
    scoredCount: typeof parsed.scoredCount === 'number' ? parsed.scoredCount : 0,
    notScoredCount: typeof parsed.notScoredCount === 'number' ? parsed.notScoredCount : 0,
    failedCount: typeof parsed.evaluationFailedCount === 'number' ? parsed.evaluationFailedCount : 0,
    manualReviewRows: Array.isArray(parsed.manualReviewRows) ? parsed.manualReviewRows.length : 0,
    currentManualReviewRows: currentManualReview.count,
    currentManualReviewSampleIds: currentManualReview.sampleIds,
  };
}

function normalizeCandidateScores(value: unknown): CandidateScore[] {
  if (!Array.isArray(value)) return [];
  return value.filter((score): score is CandidateScore => {
    if (!score || typeof score !== 'object') return false;
    const record = score as Partial<CandidateScore>;
    return typeof record.id === 'string' && typeof record.text === 'string' && typeof record.score === 'number';
  });
}

function scorePercent(score: CandidateScore): number | null {
  if (score.scoreStatus === 'not_scored') return null;
  if (typeof score.absoluteScore === 'number' && Number.isFinite(score.absoluteScore)) return score.absoluteScore;
  if (typeof score.scorePercent === 'number' && Number.isFinite(score.scorePercent)) return score.scorePercent;
  return Number.isFinite(score.score) ? Math.round(score.score * 10) : null;
}

function isCurrentFreshScoredCandidate(score: CandidateScore, promptHash: string, modelName: string): boolean {
  return (
    score.scoreStatus !== 'not_scored' &&
    score.evaluationVersion === EVALUATION_VERSION &&
    score.promptHash === promptHash &&
    score.modelName === modelName
  );
}

function stillNeedsManualReview(score: CandidateScore, status: string): boolean {
  const scoreValue = scorePercent(score);
  if (scoreValue === null) return true;
  if (status !== 'approved' && scoreValue < 75) return true;
  if (score.qualityVerdict === 'bad') return true;
  return (score.riskFlags ?? []).some((flag) => MANUAL_REVIEW_HARD_BLOCKERS.has(flag));
}

async function loadApprovedWarningResolution(): Promise<{
  hasReport: boolean;
  keepIds: Set<number>;
  warningIds: Set<number>;
}> {
  const entries = await readdir(REPORT_DIR).catch(() => []);
  const candidates = await Promise.all(entries
    .filter((name) => /^approved-warning-review-.+\.json$/.test(name))
    .map(async (name) => {
      const fullPath = path.join(REPORT_DIR, name);
      const info = await stat(fullPath);
      return { fullPath, mtimeMs: info.mtimeMs };
    }));
  const latest = candidates.sort((left, right) => right.mtimeMs - left.mtimeMs)[0];
  if (!latest) return { hasReport: false, keepIds: new Set(), warningIds: new Set() };
  const parsed = JSON.parse(await readFile(latest.fullPath, 'utf8')) as { rows?: unknown };
  if (!Array.isArray(parsed.rows)) return { hasReport: false, keepIds: new Set(), warningIds: new Set() };
  const warningRows = parsed.rows
    .filter((row): row is { translationId: unknown; reviewCategory?: unknown; recommendedAction?: unknown } =>
      typeof row === 'object' && row !== null && 'translationId' in row
    );
  const warningIds = new Set(warningRows
    .map((row) => Number(row.translationId))
    .filter((id) => Number.isInteger(id) && id > 0));
  const keepIds = new Set(warningRows
    .filter((row) =>
      row.recommendedAction === 'keep' &&
      typeof row.reviewCategory === 'string' &&
      APPROVED_WARNING_KEEP_CATEGORIES.has(row.reviewCategory)
    )
    .map((row) => Number(row.translationId))
    .filter((id) => Number.isInteger(id) && id > 0));
  return { hasReport: true, keepIds, warningIds };
}

async function summarizeCurrentManualReviewRows(ids: number[]): Promise<{ count: number; sampleIds: number[] }> {
  if (ids.length === 0) return { count: 0, sampleIds: [] };
  const [prompts, approvedWarningResolution] = await Promise.all([
    getActivePrompts(),
    loadApprovedWarningResolution(),
  ]);
  const promptHash = buildEvaluationPromptHash(prompts.evaluationPrompt);
  const modelName = getConfiguredEvaluationChatModelName();
  const rows = await db
    .select({
      id: translations.id,
      status: translations.status,
      candidateScores: translations.candidateScores,
    })
    .from(translations)
    .where(inArray(translations.id, ids));
  const unresolvedIds: number[] = [];
  for (const row of rows) {
    if (
      row.status === 'approved' &&
      approvedWarningResolution.hasReport &&
      (!approvedWarningResolution.warningIds.has(row.id) || approvedWarningResolution.keepIds.has(row.id))
    ) {
      continue;
    }
    const bestFresh = normalizeCandidateScores(row.candidateScores)
      .filter((score) => isCurrentFreshScoredCandidate(score, promptHash, modelName))
      .sort((left, right) => (scorePercent(right) ?? -1) - (scorePercent(left) ?? -1))[0];
    if (!bestFresh || stillNeedsManualReview(bestFresh, row.status)) {
      unresolvedIds.push(row.id);
    }
  }
  const foundIds = new Set(rows.map((row) => row.id));
  for (const id of ids) {
    if (!foundIds.has(id)) unresolvedIds.push(id);
  }
  return { count: unresolvedIds.length, sampleIds: unresolvedIds.slice(0, 20) };
}

function buildGates(input: {
  scoreFreshness: ScoreFreshnessSummary;
  severeApprovedFindings: number;
  latestQualityRun: LatestQualityRunSummary;
  queueHealth: { active: number; waiting: number; failed: number; completed: number };
}): Gate[] {
  const staleRate = percent(input.scoreFreshness.translationsWithoutFreshScoredCandidate, input.scoreFreshness.translationsWithScores);
  const noScoredCandidateRate = percent(input.scoreFreshness.translationsWithoutScoredCandidate, input.scoreFreshness.translationsWithScores);
  return [
    {
      name: 'Rows without fresh scored candidate below 1%',
      ok: input.scoreFreshness.translationsWithScores > 0 && staleRate <= 1,
      detail: `${input.scoreFreshness.translationsWithoutFreshScoredCandidate.toLocaleString()} / ${input.scoreFreshness.translationsWithScores.toLocaleString()} row(s) lack a current scored candidate (${staleRate.toFixed(1)}%); historical stale score entries: ${input.scoreFreshness.staleCandidateScores.toLocaleString()}.`,
    },
    {
      name: 'Rows without scored candidate below 1% and no active legacy-only evidence',
      ok: input.scoreFreshness.translationsWithScores > 0 && noScoredCandidateRate <= 1 && input.scoreFreshness.legacyGemmaLatestTranslationsWithoutFreshScore === 0,
      detail: `${input.scoreFreshness.translationsWithoutScoredCandidate.toLocaleString()} row(s) have no scored candidate (${noScoredCandidateRate.toFixed(1)}%); ${input.scoreFreshness.notScoredScores.toLocaleString()} deferred/not-scored option score(s); ${input.scoreFreshness.legacyGemmaLatestTranslationsWithoutFreshScore.toLocaleString()} row(s) have legacy gemma4:latest evidence without fresh score.`,
    },
    {
      name: 'Approved sweep has 0 severe',
      ok: input.severeApprovedFindings === 0,
      detail: `${input.severeApprovedFindings.toLocaleString()} severe approved finding(s).`,
    },
    {
      name: 'Bulk quality run manual-review rows are resolved by current evidence',
      ok: input.latestQualityRun.currentManualReviewRows === 0,
      detail: `${input.latestQualityRun.currentManualReviewRows.toLocaleString()} current manual-review row(s) remain from ${input.latestQualityRun.manualReviewRows.toLocaleString()} originally reported; sample IDs: ${input.latestQualityRun.currentManualReviewSampleIds.join(', ') || 'none'}.`,
    },
    {
      name: 'Queues idle and no failed jobs',
      ok: input.queueHealth.active === 0 && input.queueHealth.waiting === 0 && input.queueHealth.failed === 0,
      detail: `active=${input.queueHealth.active}, waiting=${input.queueHealth.waiting}, failed=${input.queueHealth.failed}.`,
    },
  ];
}

async function main() {
  loadLocalEnvFile();
  printDbTarget();
  const [scoreFreshness, approvedAudit, queueHealth, latestQualityRun, knowledgeSummary] = await Promise.all([
    getScoreFreshnessSummary(),
    buildApprovedQualityAudit({ includePasses: false, maxFindings: 1000 }),
    getOpsQueueHealth(),
    findLatestQualityRunReport(),
    getKnowledgeSummary(),
  ]);
  const severeApprovedFindings = approvedAudit.findings.filter((finding) => finding.severity === 'severe').length;
  const gates = buildGates({ scoreFreshness, severeApprovedFindings, latestQualityRun, queueHealth });
  const readyForFullAutomation = gates.every((gate) => gate.ok);
  const fanonReferenceChunks = knowledgeSummary
    .filter((row) => row.sourceConfidence === FANON_REFERENCE_CONFIDENCE)
    .reduce((sum, row) => sum + row.chunks, 0);
  const report = {
    generatedAt: new Date().toISOString(),
    readyForFullAutomation,
    scoreFreshness,
    approvedAudit: {
      auditedCount: approvedAudit.auditedCount,
      severeApprovedFindings,
      warningCount: approvedAudit.warningCount,
    },
    queueHealth,
    latestQualityRun,
    knowledgeSummary,
    fanonReferenceChunks,
    gates,
    recommendation: readyForFullAutomation
      ? 'Ready to run staged full-game automation: Translate missing -> Evaluate quality -> Eval+Approve eligible rows.'
      : 'Not ready for unattended full-game approval. Continue stale-score re-evaluation, legacy not-scored cleanup, and manual-review evidence triage first.',
  };
  await mkdir(REPORT_DIR, { recursive: true });
  const markdownPath = path.join(REPORT_DIR, `full-game-readiness-${stamp()}.md`);
  const jsonPath = markdownPath.replace(/\.md$/, '.json');
  const lines = [
    '# Full Game Automation Readiness',
    '',
    `Generated: ${report.generatedAt}`,
    `Ready: ${report.readyForFullAutomation ? 'yes' : 'no'}`,
    '',
    '## Gates',
    '',
    ...gates.map((gate) => `- ${gate.ok ? 'PASS' : 'BLOCKED'} | ${gate.name}: ${gate.detail}`),
    '',
    '## Score Freshness',
    '',
    `- candidate scores: ${scoreFreshness.candidateScores.toLocaleString()}`,
    `- historical stale candidate scores: ${scoreFreshness.staleCandidateScores.toLocaleString()}`,
    `- stale translations estimate: ${scoreFreshness.staleTranslationsEstimate.toLocaleString()}`,
    `- translations with fresh scored candidate: ${scoreFreshness.translationsWithFreshScoredCandidate.toLocaleString()}`,
    `- translations without fresh scored candidate: ${scoreFreshness.translationsWithoutFreshScoredCandidate.toLocaleString()}`,
    `- not-scored scores: ${scoreFreshness.notScoredScores.toLocaleString()}`,
    `- translations without scored candidate: ${scoreFreshness.translationsWithoutScoredCandidate.toLocaleString()}`,
    `- historical legacy gemma4:latest scores: ${scoreFreshness.legacyGemmaLatestScores.toLocaleString()}`,
    `- legacy rows without fresh score: ${scoreFreshness.legacyGemmaLatestTranslationsWithoutFreshScore.toLocaleString()}`,
    '',
    '## Knowledge Context',
    '',
    ...(knowledgeSummary.length
      ? knowledgeSummary.map((row) =>
          `- ${row.sourceLabel} / ${row.sourceConfidence}: ${row.embeddedChunks.toLocaleString()} / ${row.chunks.toLocaleString()} embedded, latest revision ${row.latestRevisionAt ?? 'n/a'}`
        )
      : ['- no wiki knowledge chunks found']),
    `- fanon reference chunks: ${fanonReferenceChunks.toLocaleString()}`,
    '',
    '## Recommendation',
    '',
    report.recommendation,
    '',
  ];
  await writeFile(markdownPath, `${lines.join('\n')}\n`, 'utf8');
  await writeFile(jsonPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`[full-game-readiness] report=${markdownPath}`);
  console.log(`[full-game-readiness] json=${jsonPath}`);
  console.log(`[full-game-readiness] ready=${report.readyForFullAutomation ? 'yes' : 'no'}`);
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/ops/full-game-readiness-report.ts')) {
  main().then(() => {
    process.exit(0);
  }).catch((error) => {
    console.error('[full-game-readiness] failed', error);
    process.exit(1);
  });
}
