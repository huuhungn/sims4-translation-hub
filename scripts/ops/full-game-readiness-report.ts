import 'dotenv/config';
import { readdir, readFile, stat, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { db } from '../../db';
import { gameKnowledgeBase, translations } from '../../db/schema';
import { buildEvaluationPromptHash, EVALUATION_VERSION } from '../../lib/evaluation-metadata';
import { getEvaluationChatModelName } from '../../lib/evaluation-model';
import { loadLocalEnvFile } from '../../lib/load-local-env';
import { getOpsQueueHealth } from '../../services/ops.service';
import { getActivePrompts } from '../../services/prompt.service';
import { buildApprovedQualityAudit } from './approved-quality-sweep';

type ScoreFreshnessSummary = {
  translationsWithScores: number;
  candidateScores: number;
  staleCandidateScores: number;
  staleTranslationsEstimate: number;
  notScoredScores: number;
  notScoredTranslationsEstimate: number;
  translationsWithoutScoredCandidate: number;
  legacyGemmaLatestScores: number;
  legacyGemmaLatestTranslationsEstimate: number;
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
};

type Gate = {
  name: string;
  ok: boolean;
  detail: string;
};

const REPORT_DIR = path.join('.omx', 'reports');
const FANON_REFERENCE_CONFIDENCE = 'fanon_reference';

function percent(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 1000) / 10 : 0;
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

async function getScoreFreshnessSummary(): Promise<ScoreFreshnessSummary> {
  const prompts = await getActivePrompts();
  const promptHash = buildEvaluationPromptHash(prompts.evaluationPrompt);
  const modelName = getEvaluationChatModelName();
  const stalePredicate = sql`
    coalesce(score ->> 'evaluationVersion', '') <> ${EVALUATION_VERSION}
    or coalesce(score ->> 'promptHash', '') <> ${promptHash}
    or coalesce(score ->> 'modelName', '') <> ${modelName}
  `;
  const notScoredPredicate = sql`
    coalesce(score ->> 'scoreStatus', '') = 'not_scored'
    or coalesce(score ->> 'llmFallbackReason', '') <> ''
    or coalesce(score ->> 'qualityFallbackReason', '') <> ''
  `;
  const scoredCandidatePredicate = sql`
    coalesce(score ->> 'scoreStatus', 'scored') <> 'not_scored'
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
    not_scored_scores: number;
    not_scored_translations_estimate: number;
    translations_without_scored_candidate: number;
    legacy_gemma_latest_scores: number;
    legacy_gemma_latest_translations_estimate: number;
  }>(sql`
    select
      count(distinct t.id)::int as translations_with_scores,
      count(score)::int as candidate_scores,
      count(score) filter (where ${stalePredicate})::int as stale_candidate_scores,
      count(distinct t.id) filter (where ${stalePredicate})::int as stale_translations_estimate,
      count(score) filter (where ${notScoredPredicate})::int as not_scored_scores,
      count(distinct t.id) filter (where ${notScoredPredicate})::int as not_scored_translations_estimate,
      count(distinct t.id) filter (
        where not exists (
          select 1
          from jsonb_array_elements(t.candidate_scores) as scored_candidate
          where ${scoredCandidatePredicate}
        )
      )::int as translations_without_scored_candidate,
      count(score) filter (where ${legacyPredicate})::int as legacy_gemma_latest_scores,
      count(distinct t.id) filter (where ${legacyPredicate})::int as legacy_gemma_latest_translations_estimate
    from ${translations} t
    cross join lateral jsonb_array_elements(t.candidate_scores) as score
    where t.candidate_scores is not null
      and jsonb_typeof(t.candidate_scores) = 'array'
  `);
  const row = rows[0];
  return {
    translationsWithScores: Number(row?.translations_with_scores ?? 0),
    candidateScores: Number(row?.candidate_scores ?? 0),
    staleCandidateScores: Number(row?.stale_candidate_scores ?? 0),
    staleTranslationsEstimate: Number(row?.stale_translations_estimate ?? 0),
    notScoredScores: Number(row?.not_scored_scores ?? 0),
    notScoredTranslationsEstimate: Number(row?.not_scored_translations_estimate ?? 0),
    translationsWithoutScoredCandidate: Number(row?.translations_without_scored_candidate ?? 0),
    legacyGemmaLatestScores: Number(row?.legacy_gemma_latest_scores ?? 0),
    legacyGemmaLatestTranslationsEstimate: Number(row?.legacy_gemma_latest_translations_estimate ?? 0),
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
  return {
    path: latest.fullPath,
    runId: typeof parsed.runId === 'string' ? parsed.runId : null,
    selectedCount: typeof parsed.selectedCount === 'number' ? parsed.selectedCount : 0,
    scoredCount: typeof parsed.scoredCount === 'number' ? parsed.scoredCount : 0,
    notScoredCount: typeof parsed.notScoredCount === 'number' ? parsed.notScoredCount : 0,
    failedCount: typeof parsed.evaluationFailedCount === 'number' ? parsed.evaluationFailedCount : 0,
    manualReviewRows: Array.isArray(parsed.manualReviewRows) ? parsed.manualReviewRows.length : 0,
  };
}

function buildGates(input: {
  scoreFreshness: ScoreFreshnessSummary;
  severeApprovedFindings: number;
  latestQualityRun: LatestQualityRunSummary;
  queueHealth: { active: number; waiting: number; failed: number; completed: number };
}): Gate[] {
  const staleRate = percent(input.scoreFreshness.staleCandidateScores, input.scoreFreshness.candidateScores);
  const noScoredCandidateRate = percent(input.scoreFreshness.translationsWithoutScoredCandidate, input.scoreFreshness.translationsWithScores);
  return [
    {
      name: 'Stale scores below 1%',
      ok: input.scoreFreshness.candidateScores > 0 && staleRate <= 1,
      detail: `${input.scoreFreshness.staleCandidateScores.toLocaleString()} / ${input.scoreFreshness.candidateScores.toLocaleString()} stale scores (${staleRate.toFixed(1)}%).`,
    },
    {
      name: 'Rows without scored candidate below 1% and no legacy model evidence',
      ok: input.scoreFreshness.translationsWithScores > 0 && noScoredCandidateRate <= 1 && input.scoreFreshness.legacyGemmaLatestScores === 0,
      detail: `${input.scoreFreshness.translationsWithoutScoredCandidate.toLocaleString()} row(s) have no scored candidate (${noScoredCandidateRate.toFixed(1)}%); ${input.scoreFreshness.notScoredScores.toLocaleString()} deferred/not-scored option score(s); ${input.scoreFreshness.legacyGemmaLatestScores.toLocaleString()} legacy gemma4:latest score(s).`,
    },
    {
      name: 'Approved sweep has 0 severe',
      ok: input.severeApprovedFindings === 0,
      detail: `${input.severeApprovedFindings.toLocaleString()} severe approved finding(s).`,
    },
    {
      name: 'Bulk quality run manual-review list is empty',
      ok: input.latestQualityRun.manualReviewRows === 0,
      detail: `${input.latestQualityRun.manualReviewRows.toLocaleString()} manual-review row(s) in latest quality translate/evaluate report.`,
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
    `- stale candidate scores: ${scoreFreshness.staleCandidateScores.toLocaleString()}`,
    `- stale translations estimate: ${scoreFreshness.staleTranslationsEstimate.toLocaleString()}`,
    `- not-scored scores: ${scoreFreshness.notScoredScores.toLocaleString()}`,
    `- translations without scored candidate: ${scoreFreshness.translationsWithoutScoredCandidate.toLocaleString()}`,
    `- legacy gemma4:latest scores: ${scoreFreshness.legacyGemmaLatestScores.toLocaleString()}`,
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
