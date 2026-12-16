import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { asc, inArray, sql } from 'drizzle-orm';
import { db } from '../../db';
import { translations } from '../../db/schema';
import { buildEvaluationPromptHash, EVALUATION_VERSION } from '../../lib/evaluation-metadata';
import {
  shouldDeferUnchangedPetBreedAutoApproval,
  UNCHANGED_PET_BREED_AUTO_APPROVAL_DEFERRAL,
} from '../../lib/automation-approval-guards';
import { loadLocalEnvFile } from '../../lib/load-local-env';
import { getGlossaryImpactAudit } from '../../services/glossary-impact-audit.service';
import { getConfiguredEvaluationChatModelName } from '../../services/ollama.service';
import { listOpsJobs, type OpsJobKind, type OpsJobRow, type OpsJobStatus } from '../../services/ops.service';
import { getActivePrompts } from '../../services/prompt.service';
import { buildApprovedWarningReviewReport, type ApprovedWarningReviewReport } from './approved-warning-review';
import type { CandidateScore } from '../../types';

type EvaluationMode = 'quality' | 'balanced' | 'latency' | 'deep';
type WindowPhase = 'translate' | 'evaluate' | 'deep_evaluate';
type SelectionBucket =
  | 'not_translated'
  | 'missing_or_weak_candidate'
  | 'stale_or_not_scored'
  | 'glossary_context_sensitive'
  | 'manual_review_followup'
  | 'approved_warning_evidence'
  | 'needs_review_fill';
type RowAction =
  | 'approved'
  | 'already_approved'
  | 'needs_ai_translate'
  | 'needs_deep_evaluate'
  | 'needs_manual_edit'
  | 'proper_name_keep'
  | 'blocked_hard_guard'
  | 'insufficient_rag_trust'
  | 'eligible_not_approved'
  | 'bad_candidate_score_risk';

type RunArgs = {
  baseUrl: string;
  runId: string | null;
  resume: string | null;
  limit: number;
  startAfterId: number | null;
  windowSize: number;
  translateChunkSize: number;
  evaluateChunkSize: number;
  maxLlmOptions: number | null;
  rowTimeoutMs: number;
  evaluationMode: EvaluationMode;
  poll: boolean;
  clearStop: boolean;
  stopAfterWindow: boolean;
  timeoutMs: number;
  intervalMs: number;
  includeApprovedWarnings: boolean;
  deepReviewLimit: number;
  reportPath: string | null;
  jsonReportPath: string | null;
};

type FreshnessContext = {
  evaluationVersion: string;
  promptHash: string;
  modelName: string;
};

type RunRow = {
  id: number;
  status: string;
  englishText: string;
  vietnameseText: string;
  aiSuggestion: string | null;
  candidates: string[];
  candidateScores: CandidateScore[];
};

type SelectedRow = {
  id: number;
  status: string;
  bucket: SelectionBucket;
  shouldTranslate: boolean;
  reason: string;
  sourcePreview: string;
};

type InFlightWindow = {
  index: number;
  ids: number[];
  translateIds: number[];
  evaluateIds: number[];
  deepEvaluateIds: number[];
  runCircuitKey: string;
  phase: WindowPhase;
  translateQueuedAtMs: number | null;
  evaluateQueuedAtMs: number | null;
  deepEvaluateQueuedAtMs: number | null;
};

type WindowSummary = {
  index: number;
  ids: number[];
  translateIds: number[];
  evaluateIds: number[];
  deepEvaluateIds: number[];
  approvedIds: number[];
  skippedIds: number[];
  actionCounts: Record<RowAction, number>;
  notScoredCount: number;
  hardBlockerCount: number;
  failedJobCount: number;
  startedAt: string;
  finishedAt: string | null;
};

type RunState = {
  runId: string;
  createdAt: string;
  updatedAt: string;
  selectedRows: SelectedRow[];
  nextIndex: number;
  windowSize: number;
  translateChunkSize: number;
  evaluateChunkSize: number;
  maxLlmOptions: number | null;
  rowTimeoutMs: number;
  evaluationMode: EvaluationMode;
  includeApprovedWarnings: boolean;
  deepReviewLimit: number;
  inFlightWindow: InFlightWindow | null;
  queuedTranslateIds: number[];
  queuedEvaluationIds: number[];
  queuedDeepEvaluateIds: number[];
  approvedIds: number[];
  skippedApprovalIds: number[];
  failedJobIds: string[];
  windows: WindowSummary[];
  consecutiveHighNotScoredWindows: number;
  stopReason: string | null;
  reportPath: string;
  jsonReportPath: string;
};

type StopRequest = {
  runId: string;
  mode: 'after_current_window';
  reason: string;
  requestedAt: string;
  requestedBy: string;
};

type BatchTranslateResponse = {
  acceptedCount: number;
  acceptedIds: number[];
  skippedCount: number;
  chunkCount: number;
};

type EvaluationQueueResponse = {
  requestedCount: number;
  eligibleCount: number;
  queuedCount: number;
  skippedCount: number;
  chunkCount: number;
};

type BulkApproveBestResponse = {
  requestedCount: number;
  approvedCount: number;
  skippedCount: number;
  approvedIds: number[];
};

const STATE_DIR = path.join('.omx', 'state', 'full-game-automation-runs');
const REPORT_DIR = path.join('.omx', 'reports');
const DEFAULT_LIMIT = 1000;
const DEFAULT_WINDOW_SIZE = 25;
const DEFAULT_TRANSLATE_CHUNK_SIZE = 3;
const DEFAULT_EVALUATE_CHUNK_SIZE = 1;
const DEFAULT_ROW_TIMEOUT_MS = 180_000;
const QUALITY_STOP_FAILURE_RATE = 0.1;
const QUALITY_STOP_NOT_SCORED_RATE = 0.2;
const LIVE_STATUSES: OpsJobStatus[] = ['active', 'waiting', 'delayed', 'paused'];
const TERMINAL_STATUSES: OpsJobStatus[] = ['completed', 'failed'];
const HARD_BLOCKERS = new Set([
  'source_copy',
  'english_dominant',
  'mixed_language',
  'format_mismatch',
  'empty_translation',
  'literal_mistranslation',
  'grounding_hallucination',
  'glossary_locked_missing',
]);

function readValue(args: string[], name: string): string | null {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] ?? null : null;
}

function readNumber(args: string[], name: string): number | null {
  const raw = readValue(args, name);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? Math.floor(parsed) : null;
}

function parseEvaluationMode(raw: string | null): EvaluationMode {
  return raw === 'quality' || raw === 'balanced' || raw === 'latency' || raw === 'deep' ? raw : 'quality';
}

function parseMaxLlmOptions(raw: string | null): number | null {
  if (!raw) return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return null;
  return Math.max(1, Math.min(12, Math.floor(parsed)));
}

export function parseArgs(argv = process.argv.slice(2)): RunArgs {
  return {
    baseUrl: (readValue(argv, '--base-url') ?? process.env.SIMS4_HUB_URL ?? 'http://localhost:3000').replace(/\/+$/, ''),
    runId: readValue(argv, '--run-id'),
    resume: readValue(argv, '--resume'),
    limit: Math.max(1, Math.min(10000, readNumber(argv, '--limit') ?? DEFAULT_LIMIT)),
    startAfterId: readNumber(argv, '--start-after-id'),
    windowSize: Math.max(1, Math.min(50, readNumber(argv, '--window-size') ?? DEFAULT_WINDOW_SIZE)),
    translateChunkSize: Math.max(1, Math.min(50, readNumber(argv, '--translate-chunk-size') ?? DEFAULT_TRANSLATE_CHUNK_SIZE)),
    evaluateChunkSize: Math.max(1, Math.min(50, readNumber(argv, '--evaluate-chunk-size') ?? DEFAULT_EVALUATE_CHUNK_SIZE)),
    maxLlmOptions: parseMaxLlmOptions(readValue(argv, '--max-llm-options')),
    rowTimeoutMs: Math.max(10_000, Math.min(10 * 60_000, readNumber(argv, '--row-timeout-ms') ?? DEFAULT_ROW_TIMEOUT_MS)),
    evaluationMode: parseEvaluationMode(readValue(argv, '--evaluation-mode')),
    poll: argv.includes('--poll'),
    clearStop: argv.includes('--clear-stop'),
    stopAfterWindow: argv.includes('--stop-after-window'),
    timeoutMs: Math.max(60_000, readNumber(argv, '--timeout-ms') ?? 2 * 60 * 60_000),
    intervalMs: Math.max(1000, readNumber(argv, '--interval-ms') ?? 5000),
    includeApprovedWarnings: argv.includes('--include-approved-warnings'),
    deepReviewLimit: Math.max(0, Math.min(50, readNumber(argv, '--deep-review-limit') ?? 0)),
    reportPath: readValue(argv, '--report'),
    jsonReportPath: readValue(argv, '--json-report'),
  };
}

function statePath(runId: string): string {
  return path.join(STATE_DIR, `${runId}.json`);
}

function stopRequestPath(runId: string): string {
  return path.join(STATE_DIR, `${runId}.stop.json`);
}

function defaultReportPath(runId: string): string {
  return path.join(REPORT_DIR, `full-game-automation-${runId}.md`);
}

function defaultJsonReportPath(runId: string): string {
  return path.join(REPORT_DIR, `full-game-automation-${runId}.json`);
}

function authHeaders(): HeadersInit {
  const password = process.env.ADMIN_PASSWORD;
  return password
    ? {
        authorization: `Basic ${Buffer.from(`admin:${password}`).toString('base64')}`,
        'x-editor-id': 'admin@sims4.local',
      }
    : { 'x-editor-id': 'admin@sims4.local' };
}

async function apiPost<T>(args: RunArgs, pathname: string, body: unknown): Promise<T> {
  const response = await fetch(`${args.baseUrl}${pathname}`, {
    method: 'POST',
    headers: {
      ...authHeaders(),
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.success === false) {
    throw new Error(payload?.error?.message ?? payload?.message ?? `POST ${pathname} failed with ${response.status}`);
  }
  return payload.data as T;
}

function compactPreview(value: string, max = 140): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized.length <= max ? normalized : `${normalized.slice(0, max - 1)}...`;
}

function normalizeCandidates(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => String(item).trim()).filter(Boolean) : [];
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
  if (typeof score.score === 'number' && Number.isFinite(score.score)) return score.score <= 10 ? score.score * 10 : score.score;
  return null;
}

function isNotScored(score: CandidateScore): boolean {
  const rawScore = scorePercent({ ...score, scoreStatus: 'scored' });
  return score.scoreStatus === 'not_scored' ||
    (Boolean(score.llmFallbackReason || score.qualityFallbackReason) && rawScore !== null && rawScore <= 1);
}

function hasHardBlocker(score: CandidateScore): boolean {
  if ((score.riskFlags ?? []).some((flag) => HARD_BLOCKERS.has(String(flag)))) return true;
  if (score.formatStatus === 'mismatch') return true;
  return score.languageStatus === 'english' || score.languageStatus === 'source_copy';
}

function scoreIsFresh(score: CandidateScore, freshness: FreshnessContext): boolean {
  return score.evaluationVersion === freshness.evaluationVersion &&
    score.promptHash === freshness.promptHash &&
    score.modelName === freshness.modelName &&
    !isNotScored(score);
}

function bestScored(scores: CandidateScore[]): CandidateScore | null {
  return [...scores]
    .filter((score) => !isNotScored(score))
    .sort((left, right) => (scorePercent(right) ?? -1) - (scorePercent(left) ?? -1))[0] ?? null;
}

function bestFreshScored(row: RunRow, freshness: FreshnessContext): CandidateScore | null {
  return bestScored(row.candidateScores.filter((score) => scoreIsFresh(score, freshness)));
}

function hasUsableCandidateText(row: RunRow): boolean {
  if (row.aiSuggestion?.trim()) return true;
  if (row.candidates.length > 0) return true;
  if (row.candidateScores.some((score) => score.text.trim().length > 0)) return true;
  return row.status !== 'approved' && row.vietnameseText.trim().length > 0;
}

function hasMissingOrWeakCandidate(row: RunRow, freshness: FreshnessContext): boolean {
  if (!hasUsableCandidateText(row)) return true;
  const best = bestFreshScored(row, freshness);
  if (!best) return false;
  const score = scorePercent(best) ?? 0;
  return score < 50 || hasHardBlocker(best);
}

function hasScoreCleanupNeed(row: RunRow, freshness: FreshnessContext): boolean {
  if (row.candidateScores.length === 0) return true;
  const freshScoredCandidates = row.candidateScores.filter((score) => scoreIsFresh(score, freshness));
  if (freshScoredCandidates.length > 0) return false;
  return row.candidateScores.some((score) => isNotScored(score) || Boolean(score.llmFallbackReason || score.qualityFallbackReason)) ||
    row.candidateScores.every((score) => !scoreIsFresh(score, freshness));
}

function shouldTranslateRow(row: RunRow, bucket: SelectionBucket, freshness: FreshnessContext): boolean {
  if (row.status === 'approved' || bucket === 'approved_warning_evidence') return false;
  if (!hasUsableCandidateText(row)) return true;
  const best = bestFreshScored(row, freshness);
  if (!best) return false;
  return (scorePercent(best) ?? 0) < 50 || hasHardBlocker(best);
}

function sourceLooksLikeProperName(value: string): boolean {
  const text = value.replace(/\s+/g, ' ').trim();
  if (!text || text.length > 96 || /[.!?;:]/.test(text)) return false;
  const words = text.match(/[\p{Script=Latin}][\p{Script=Latin}'\u2019.-]*/gu) ?? [];
  if (words.length === 0 || words.length > 7) return false;
  return words.every((word) => /^[A-Z0-9][A-Za-z0-9'\u2019.-]*$/.test(word) || /^(and|of|the|de|del)$/i.test(word));
}

function classifyRow(row: RunRow, freshness: FreshnessContext): { action: RowAction; reason: string; bestScore: number | null } {
  if (row.status === 'approved') return { action: 'already_approved', reason: 'row is already approved', bestScore: null };
  if (!hasUsableCandidateText(row)) return { action: 'needs_ai_translate', reason: 'no usable candidate text exists', bestScore: null };

  const best = bestFreshScored(row, freshness) ?? bestScored(row.candidateScores);
  if (!best) return { action: 'needs_deep_evaluate', reason: 'no scored candidate after quality evaluation', bestScore: null };

  const bestScore = scorePercent(best);
  const approvalRisk = classifyBadApprovalRisk(row, freshness);
  if (approvalRisk) return approvalRisk;
  if (best.autoApproveEligible === true && !hasHardBlocker(best)) {
    return { action: 'eligible_not_approved', reason: 'candidate is eligible but was not approved by guarded bulk approve', bestScore };
  }
  if (best.autoApproveEligible === true && hasHardBlocker(best)) {
    return { action: 'bad_candidate_score_risk', reason: 'eligible flag conflicts with hard blocker', bestScore };
  }
  if (hasHardBlocker(best)) {
    if (sourceLooksLikeProperName(row.englishText)) {
      return { action: 'proper_name_keep', reason: 'hard blocker likely came from preserved proper name or stylized title', bestScore };
    }
    return { action: 'blocked_hard_guard', reason: best.autoApproveBlockedReason ?? 'hard guard blocked the best candidate', bestScore };
  }
  if ((bestScore ?? 0) < 60) return { action: 'needs_ai_translate', reason: 'best scored candidate is too weak', bestScore };
  if ((bestScore ?? 0) < 75) return { action: 'needs_deep_evaluate', reason: 'best scored candidate is usable but below approval threshold', bestScore };
  if (/approved-memory|approved memory|rag|trust|reference-only/i.test(best.autoApproveBlockedReason ?? '')) {
    return { action: 'insufficient_rag_trust', reason: best.autoApproveBlockedReason ?? 'insufficient approved-memory/RAG trust', bestScore };
  }
  return { action: 'needs_manual_edit', reason: best.autoApproveBlockedReason ?? 'candidate needs manual review before approval', bestScore };
}

function classifyBadApprovalRisk(
  row: RunRow,
  freshness: FreshnessContext
): { action: RowAction; reason: string; bestScore: number | null } | null {
  const best = bestFreshScored(row, freshness) ?? bestScored(row.candidateScores);
  if (!best) return null;
  const bestScore = scorePercent(best);
  if (shouldDeferUnchangedPetBreedAutoApproval({
    sourceText: row.englishText,
    bestCandidate: best,
    candidateScores: row.candidateScores,
  })) {
    return { action: 'bad_candidate_score_risk', reason: UNCHANGED_PET_BREED_AUTO_APPROVAL_DEFERRAL, bestScore };
  }
  if (best.autoApproveEligible === true && hasHardBlocker(best)) {
    return { action: 'bad_candidate_score_risk', reason: 'eligible flag conflicts with hard blocker', bestScore };
  }
  return null;
}

async function getFreshnessContext(): Promise<FreshnessContext> {
  const prompts = await getActivePrompts();
  return {
    evaluationVersion: EVALUATION_VERSION,
    promptHash: buildEvaluationPromptHash(prompts.evaluationPrompt),
    modelName: getConfiguredEvaluationChatModelName(),
  };
}

async function loadRowsByIds(ids: number[]): Promise<RunRow[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select({
      id: translations.id,
      status: translations.status,
      englishText: translations.englishText,
      vietnameseText: translations.vietnameseText,
      aiSuggestion: translations.aiSuggestion,
      candidates: translations.candidates,
      candidateScores: translations.candidateScores,
    })
    .from(translations)
    .where(inArray(translations.id, ids));
  const byId = new Map(rows.map((row) => [row.id, {
    ...row,
    candidates: normalizeCandidates(row.candidates),
    candidateScores: normalizeCandidateScores(row.candidateScores),
  }]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row ? [row] : [];
  });
}

async function loadAutomationCandidates(limit: number, startAfterId: number | null): Promise<RunRow[]> {
  const rows = await db
    .select({
      id: translations.id,
      status: translations.status,
      englishText: translations.englishText,
      vietnameseText: translations.vietnameseText,
      aiSuggestion: translations.aiSuggestion,
      candidates: translations.candidates,
      candidateScores: translations.candidateScores,
    })
    .from(translations)
    .where(sql`${translations.status} <> 'approved' and ${translations.status} <> 'rejected' and (${startAfterId}::int is null or ${translations.id} > ${startAfterId})`)
    .orderBy(asc(translations.id))
    .limit(limit);
  return rows.map((row) => ({
    ...row,
    candidates: normalizeCandidates(row.candidates),
    candidateScores: normalizeCandidateScores(row.candidateScores),
  }));
}

async function listLiveQueuedTranslationIds(): Promise<Set<number>> {
  const batches = await Promise.all(LIVE_STATUSES.map((status) => listOpsJobs({ status, limit: 1000 })));
  return new Set(batches.flatMap((batch) => batch.jobs).flatMap((job) => job.translationIds ?? []));
}

async function loadLatestManualReviewIds(): Promise<number[]> {
  const files = await readdir(REPORT_DIR).catch(() => []);
  const candidates = await Promise.all(
    files
      .filter((file) => /^(quality-translate-eval-run|full-game-automation)-.+\.json$/.test(file))
      .map(async (file) => {
        const fullPath = path.join(REPORT_DIR, file);
        const info = await stat(fullPath);
        return { fullPath, mtimeMs: info.mtimeMs };
      })
  );
  candidates.sort((left, right) => right.mtimeMs - left.mtimeMs);

  const ids: number[] = [];
  for (const candidate of candidates.slice(0, 8)) {
    const parsed = JSON.parse(await readFile(candidate.fullPath, 'utf8')) as { manualReviewRows?: Array<{ id?: unknown }> };
    for (const row of parsed.manualReviewRows ?? []) {
      const id = Number(row.id);
      if (Number.isInteger(id) && id > 0) ids.push(id);
    }
    if (ids.length >= 200) break;
  }
  return [...new Set(ids)];
}

function addSelection(
  selected: SelectedRow[],
  seen: Set<number>,
  row: RunRow,
  bucket: SelectionBucket,
  reason: string,
  freshness: FreshnessContext
): void {
  if (seen.has(row.id)) return;
  selected.push({
    id: row.id,
    status: row.status,
    bucket,
    shouldTranslate: shouldTranslateRow(row, bucket, freshness),
    reason,
    sourcePreview: compactPreview(row.englishText),
  });
  seen.add(row.id);
}

async function selectRows(
  limit: number,
  includeApprovedWarnings: boolean,
  freshness: FreshnessContext,
  startAfterId: number | null
): Promise<SelectedRow[]> {
  const liveQueuedIds = await listLiveQueuedTranslationIds();
  const candidates = (await loadAutomationCandidates(Math.max(limit * 8, 3000), startAfterId)).filter((row) => !liveQueuedIds.has(row.id));
  const selected: SelectedRow[] = [];
  const seen = new Set<number>();

  for (const row of candidates.filter((row) => row.vietnameseText.trim().length === 0 || !hasUsableCandidateText(row))) {
    addSelection(selected, seen, row, 'not_translated', 'Row lacks Vietnamese text or any usable draft candidate.', freshness);
    if (selected.length >= limit) return selected;
  }

  for (const row of candidates.filter((row) => hasMissingOrWeakCandidate(row, freshness))) {
    addSelection(selected, seen, row, 'missing_or_weak_candidate', 'Current candidate is missing, weak, or hard-blocked.', freshness);
    if (selected.length >= limit) return selected;
  }

  for (const row of candidates.filter((row) => hasScoreCleanupNeed(row, freshness))) {
    addSelection(selected, seen, row, 'stale_or_not_scored', 'Row needs fresh scored evidence before approval trust.', freshness);
    if (selected.length >= limit) return selected;
  }

  const glossaryAudit = await getGlossaryImpactAudit({ sampleLimit: 100, includeEvidence: true });
  const glossaryRows = await loadRowsByIds(
    [...new Set(glossaryAudit.terms.flatMap((term) => term.samples.map((sample) => sample.id)))]
      .filter((id) => !liveQueuedIds.has(id))
  );
  for (const row of glossaryRows.filter((row) => row.status !== 'approved')) {
    addSelection(selected, seen, row, 'glossary_context_sensitive', 'Glossary impact row needs canonical-term evidence.', freshness);
    if (selected.length >= limit) return selected;
  }

  const manualRows = await loadRowsByIds((await loadLatestManualReviewIds()).filter((id) => !liveQueuedIds.has(id)));
  for (const row of manualRows.filter((row) => row.status !== 'approved')) {
    addSelection(selected, seen, row, 'manual_review_followup', 'Previous quality report marked this row for manual/evidence review.', freshness);
    if (selected.length >= limit) return selected;
  }

  if (includeApprovedWarnings) {
    const warningReport = await buildApprovedWarningReviewReport();
    const approvedRows = await loadRowsByIds(warningReport.rows.map((row) => row.translationId).filter((id) => !liveQueuedIds.has(id)));
    for (const row of approvedRows) {
      addSelection(selected, seen, row, 'approved_warning_evidence', 'Approved warning row is included for evidence refresh only.', freshness);
      if (selected.length >= limit) return selected;
    }
  }

  for (const row of candidates) {
    addSelection(selected, seen, row, 'needs_review_fill', 'Filler non-approved row ordered by translation id.', freshness);
    if (selected.length >= limit) return selected;
  }

  return selected;
}

async function saveState(state: RunState): Promise<void> {
  await mkdir(STATE_DIR, { recursive: true });
  state.updatedAt = new Date().toISOString();
  await writeFile(statePath(state.runId), `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

async function readStopRequest(runId: string): Promise<StopRequest | null> {
  try {
    const request = JSON.parse(await readFile(stopRequestPath(runId), 'utf8')) as StopRequest;
    return request?.runId === runId ? request : null;
  } catch {
    return null;
  }
}

async function clearStopRequest(runId: string): Promise<void> {
  await rm(stopRequestPath(runId), { force: true });
}

async function applyStopRequest(state: RunState, checkpoint: string): Promise<boolean> {
  if (state.stopReason) return false;
  const request = await readStopRequest(state.runId);
  if (!request) return false;
  state.stopReason =
    `Safe stop requested at ${request.requestedAt} by ${request.requestedBy}: ${request.reason} ` +
    `(checkpoint: ${checkpoint}).`;
  await saveState(state);
  console.log(`[full-game-automation] safe stop requested: ${state.stopReason}`);
  return true;
}

async function loadState(runId: string): Promise<RunState> {
  const state = JSON.parse(await readFile(statePath(runId), 'utf8')) as RunState;
  return {
    ...state,
    maxLlmOptions: state.maxLlmOptions ?? null,
  };
}

async function createState(args: RunArgs): Promise<RunState> {
  const runId = args.runId ?? `full-game-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
  const freshness = await getFreshnessContext();
  const now = new Date().toISOString();
  return {
    runId,
    createdAt: now,
    updatedAt: now,
    selectedRows: await selectRows(args.limit, args.includeApprovedWarnings, freshness, args.startAfterId),
    nextIndex: 0,
    windowSize: args.windowSize,
    translateChunkSize: args.translateChunkSize,
    evaluateChunkSize: args.evaluateChunkSize,
    maxLlmOptions: args.maxLlmOptions,
    rowTimeoutMs: args.rowTimeoutMs,
    evaluationMode: args.evaluationMode,
    includeApprovedWarnings: args.includeApprovedWarnings,
    deepReviewLimit: args.deepReviewLimit,
    inFlightWindow: null,
    queuedTranslateIds: [],
    queuedEvaluationIds: [],
    queuedDeepEvaluateIds: [],
    approvedIds: [],
    skippedApprovalIds: [],
    failedJobIds: [],
    windows: [],
    consecutiveHighNotScoredWindows: 0,
    stopReason: null,
    reportPath: args.reportPath ?? defaultReportPath(runId),
    jsonReportPath: args.jsonReportPath ?? defaultJsonReportPath(runId),
  };
}

function intersects(job: OpsJobRow, ids: Set<number>): boolean {
  return (job.translationIds ?? []).some((id) => ids.has(id));
}

function createdAfter(job: OpsJobRow, sinceMs: number | null): boolean {
  if (!sinceMs || !job.createdAt) return true;
  const createdMs = new Date(job.createdAt).getTime();
  return Number.isFinite(createdMs) && createdMs >= sinceMs - 60_000;
}

async function listMatchingJobs(input: {
  kind: OpsJobKind;
  ids: number[];
  statuses: OpsJobStatus[];
  sinceMs: number | null;
}): Promise<OpsJobRow[]> {
  if (input.ids.length === 0) return [];
  const idSet = new Set(input.ids);
  const batches = await Promise.all(input.statuses.map((status) => listOpsJobs({ kind: input.kind, status, limit: 1000 })));
  return batches.flatMap((batch) => batch.jobs).filter((job) => intersects(job, idSet) && createdAfter(job, input.sinceMs));
}

async function waitForRelevantJobs(args: RunArgs, kind: OpsJobKind, ids: number[], sinceMs: number | null): Promise<OpsJobRow[]> {
  if (ids.length === 0) return [];
  const startedAt = Date.now();
  while (true) {
    const live = await listMatchingJobs({ kind, ids, statuses: LIVE_STATUSES, sinceMs });
    if (live.length === 0) break;
    if (Date.now() - startedAt > args.timeoutMs) {
      throw new Error(`Timed out waiting for ${kind} jobs: ${live.map((job) => `${job.id}:${job.status}`).join(', ')}`);
    }
    console.log(`[full-game-automation] waiting for ${live.length} ${kind} job(s).`);
    await new Promise((resolve) => setTimeout(resolve, args.intervalMs));
  }
  return listMatchingJobs({ kind, ids, statuses: TERMINAL_STATUSES, sinceMs });
}

function countFailedJobs(jobs: OpsJobRow[]): number {
  return jobs.filter((job) => job.status === 'failed').length;
}

function incrementRecord<T extends string>(record: Record<T, number>, key: T): void {
  record[key] = (record[key] ?? 0) + 1;
}

async function approveBest(args: RunArgs, ids: number[]): Promise<BulkApproveBestResponse> {
  const uniqueIds = [...new Set(ids)].filter((id) => Number.isInteger(id) && id > 0);
  if (uniqueIds.length === 0) {
    return { requestedCount: 0, approvedCount: 0, skippedCount: 0, approvedIds: [] };
  }
  return apiPost<BulkApproveBestResponse>(args, '/api/workspace/strings/bulk-approve-best', { ids: uniqueIds });
}

async function queueWindow(args: RunArgs, state: RunState): Promise<void> {
  const rows = state.selectedRows.slice(state.nextIndex, state.nextIndex + state.windowSize);
  if (rows.length === 0) return;
  const index = Math.floor(state.nextIndex / state.windowSize) + 1;
  const ids = rows.map((row) => row.id);
  const translateIds = rows.filter((row) => row.shouldTranslate).map((row) => row.id);
  const runCircuitKey = `full-game:${state.runId}:window:${index}`;
  const startedAt = new Date().toISOString();
  let acceptedTranslateIds: number[] = [];
  let translateQueuedAtMs: number | null = null;

  if (translateIds.length > 0) {
    translateQueuedAtMs = Date.now();
    const response = await apiPost<BatchTranslateResponse>(args, '/api/workspace/batch-translate', {
      translationIds: translateIds,
      chunkSize: state.translateChunkSize,
    });
    acceptedTranslateIds = response.acceptedIds ?? [];
  }

  state.inFlightWindow = {
    index,
    ids,
    translateIds: acceptedTranslateIds,
    evaluateIds: ids,
    deepEvaluateIds: [],
    runCircuitKey,
    phase: acceptedTranslateIds.length > 0 ? 'translate' : 'evaluate',
    translateQueuedAtMs,
    evaluateQueuedAtMs: null,
    deepEvaluateQueuedAtMs: null,
  };
  state.nextIndex += rows.length;
  state.queuedTranslateIds = [...new Set([...state.queuedTranslateIds, ...acceptedTranslateIds])];
  state.windows.push({
    index,
    ids,
    translateIds: acceptedTranslateIds,
    evaluateIds: ids,
    deepEvaluateIds: [],
    approvedIds: [],
    skippedIds: [],
    actionCounts: {} as Record<RowAction, number>,
    notScoredCount: 0,
    hardBlockerCount: 0,
    failedJobCount: 0,
    startedAt,
    finishedAt: null,
  });
  await saveState(state);
  console.log(`[full-game-automation] queued window ${index}: ids=${ids.length}, translate=${acceptedTranslateIds.length}, runCircuitKey=${runCircuitKey}`);
}

async function queueEvaluation(args: RunArgs, state: RunState, window: InFlightWindow, mode: EvaluationMode): Promise<EvaluationQueueResponse> {
  const isDeepReviewPass = mode === 'deep' && window.deepEvaluateIds.length > 0;
  const ids = isDeepReviewPass ? window.deepEvaluateIds : window.evaluateIds;
  if (ids.length === 0) {
    throw new Error(`Cannot queue ${mode} evaluation for window ${window.index}: no translation ids selected`);
  }
  const queuedAt = Date.now();
  const response = await apiPost<EvaluationQueueResponse>(args, '/api/workspace/evaluate', {
    translationIds: ids,
    autoApprove: false,
    forceApprove: false,
    chunkSize: state.evaluateChunkSize,
    maxLlmOptions: mode === 'deep' ? undefined : state.maxLlmOptions ?? undefined,
    rowTimeoutMs: mode === 'deep' ? 600_000 : state.rowTimeoutMs,
    evaluationMode: mode,
    runCircuitKey: window.runCircuitKey,
  });
  if (isDeepReviewPass) {
    window.phase = 'deep_evaluate';
    window.deepEvaluateQueuedAtMs = queuedAt;
    state.queuedDeepEvaluateIds = [...new Set([...state.queuedDeepEvaluateIds, ...ids])];
  } else {
    window.phase = 'evaluate';
    window.evaluateQueuedAtMs = queuedAt;
    state.queuedEvaluationIds = [...new Set([...state.queuedEvaluationIds, ...ids])];
  }
  await saveState(state);
  console.log(`[full-game-automation] queued ${mode} evaluation window ${window.index}: requested=${response.requestedCount}, eligible=${response.eligibleCount}, queued=${response.queuedCount}, skipped=${response.skippedCount}`);
  return response;
}

async function finishWindow(args: RunArgs, state: RunState, window: InFlightWindow, failedJobCount: number): Promise<void> {
  const freshness = await getFreshnessContext();
  const rows = await loadRowsByIds(window.ids);
  const nonApprovedRows = rows.filter((row) => row.status !== 'approved');
  const controllerDeferredApprovalIds = new Set(
    nonApprovedRows
      .filter((row) => classifyBadApprovalRisk(row, freshness)?.action === 'bad_candidate_score_risk')
      .map((row) => row.id)
  );
  const approvalCandidateIds = nonApprovedRows
    .filter((row) => !controllerDeferredApprovalIds.has(row.id))
    .map((row) => row.id);
  const nonApprovedIds = nonApprovedRows.map((row) => row.id);
  const approval = await approveBest(args, approvalCandidateIds);
  state.approvedIds = [...new Set([...state.approvedIds, ...approval.approvedIds])];
  state.skippedApprovalIds = [...new Set([...state.skippedApprovalIds, ...nonApprovedIds.filter((id) => !approval.approvedIds.includes(id))])];

  const refreshedRows = await loadRowsByIds(window.ids);
  const actionCounts = {} as Record<RowAction, number>;
  let notScoredCount = 0;
  let hardBlockerCount = 0;
  let badCandidateScoreRisk = 0;

  for (const row of refreshedRows) {
    const classification = classificationForApprovedId(row, approval.approvedIds, freshness);
    incrementRecord(actionCounts, classification.action);
    if (classification.action === 'bad_candidate_score_risk') badCandidateScoreRisk += 1;
    const best = bestFreshScored(row, freshness) ?? bestScored(row.candidateScores);
    if (!best && row.candidateScores.some(isNotScored)) notScoredCount += 1;
    if (best && hasHardBlocker(best)) hardBlockerCount += 1;
  }

  const summary = state.windows.find((item) => item.index === window.index);
  if (summary) {
    summary.deepEvaluateIds = window.deepEvaluateIds;
    summary.approvedIds = approval.approvedIds;
    summary.skippedIds = nonApprovedIds.filter((id) => !approval.approvedIds.includes(id));
    summary.actionCounts = actionCounts;
    summary.notScoredCount = notScoredCount;
    summary.hardBlockerCount = hardBlockerCount;
    summary.failedJobCount = failedJobCount;
    summary.finishedAt = new Date().toISOString();
  }

  const failureRate = window.ids.length > 0 ? failedJobCount / window.ids.length : 0;
  const notScoredRate = window.ids.length > 0 ? notScoredCount / window.ids.length : 0;
  state.consecutiveHighNotScoredWindows = notScoredRate > QUALITY_STOP_NOT_SCORED_RATE
    ? state.consecutiveHighNotScoredWindows + 1
    : 0;
  if (failureRate > QUALITY_STOP_FAILURE_RATE) {
    state.stopReason = `Window ${window.index} failure rate ${(failureRate * 100).toFixed(1)}% exceeded ${(QUALITY_STOP_FAILURE_RATE * 100).toFixed(0)}%.`;
  } else if (state.consecutiveHighNotScoredWindows >= 2) {
    state.stopReason = `Two consecutive windows exceeded ${(QUALITY_STOP_NOT_SCORED_RATE * 100).toFixed(0)}% not-scored rows.`;
  } else if (badCandidateScoreRisk > 0) {
    state.stopReason = `Window ${window.index} found ${badCandidateScoreRisk} candidate(s) marked eligible despite a hard blocker.`;
  }
  state.inFlightWindow = null;
  await saveState(state);
}

function classificationForApprovedId(row: RunRow, approvedIds: number[], freshness: FreshnessContext): { action: RowAction; reason: string; bestScore: number | null } {
  const approvalRisk = classifyBadApprovalRisk(row, freshness);
  if (approvalRisk) return approvalRisk;
  if (approvedIds.includes(row.id)) return { action: 'approved', reason: 'guarded bulk approve accepted the best eligible option', bestScore: null };
  return classifyRow(row, freshness);
}

async function maybeQueueDeepReview(args: RunArgs, state: RunState, window: InFlightWindow): Promise<boolean> {
  if (state.deepReviewLimit <= 0) return false;
  const freshness = await getFreshnessContext();
  const rows = await loadRowsByIds(window.ids);
  const deepIds = rows
    .filter((row) => row.status !== 'approved')
    .map((row) => ({ row, classification: classifyRow(row, freshness) }))
    .filter(({ classification }) => classification.action === 'needs_deep_evaluate' || classification.action === 'insufficient_rag_trust')
    .slice(0, state.deepReviewLimit)
    .map(({ row }) => row.id);

  if (deepIds.length === 0) return false;
  window.deepEvaluateIds = deepIds;
  const summary = state.windows.find((item) => item.index === window.index);
  if (summary) summary.deepEvaluateIds = deepIds;
  await queueEvaluation(args, state, window, 'deep');
  return true;
}

async function pollInFlight(args: RunArgs, state: RunState): Promise<void> {
  const window = state.inFlightWindow;
  if (!window) return;
  let failedJobCount = 0;

  if (window.phase === 'translate') {
    const jobs = await waitForRelevantJobs(args, 'batch_translate', window.translateIds, window.translateQueuedAtMs);
    failedJobCount += countFailedJobs(jobs);
    await queueEvaluation(args, state, window, state.evaluationMode);
  }

  if (state.inFlightWindow?.phase === 'evaluate' && state.inFlightWindow.evaluateQueuedAtMs === null) {
    await queueEvaluation(args, state, state.inFlightWindow, state.evaluationMode);
  }

  if (state.inFlightWindow?.phase === 'evaluate') {
    const jobs = await waitForRelevantJobs(args, 'evaluation', state.inFlightWindow.evaluateIds, state.inFlightWindow.evaluateQueuedAtMs);
    failedJobCount += countFailedJobs(jobs);
    const queuedDeep = await maybeQueueDeepReview(args, state, state.inFlightWindow);
    if (!queuedDeep) {
      await finishWindow(args, state, state.inFlightWindow, failedJobCount);
      return;
    }
  }

  if (state.inFlightWindow?.phase === 'deep_evaluate') {
    const jobs = await waitForRelevantJobs(args, 'evaluation', state.inFlightWindow.deepEvaluateIds, state.inFlightWindow.deepEvaluateQueuedAtMs);
    failedJobCount += countFailedJobs(jobs);
    await finishWindow(args, state, state.inFlightWindow, failedJobCount);
  }
}

function countBy<T extends string>(items: T[]): Record<T, number> {
  return items.reduce<Record<T, number>>((acc, item) => {
    acc[item] = (acc[item] ?? 0) + 1;
    return acc;
  }, {} as Record<T, number>);
}

async function buildReportModel(state: RunState) {
  const freshness = await getFreshnessContext();
  const selectedRows = await loadRowsByIds(state.selectedRows.map((row) => row.id));
  const selectedById = new Map(selectedRows.map((row) => [row.id, row]));
  const processedIds = new Set<number>([
    ...state.windows.filter((window) => window.finishedAt).flatMap((window) => window.ids),
    ...state.approvedIds,
    ...state.skippedApprovalIds,
  ]);
  const classifiedRows = state.selectedRows.flatMap((selected) => {
    const row = selectedById.get(selected.id);
    if (!row) return [];
    const classification = classifyRow(row, freshness);
    return [{
      id: row.id,
      status: row.status,
      bucket: selected.bucket,
      action: state.approvedIds.includes(row.id) ? 'approved' as RowAction : classification.action,
      reason: state.approvedIds.includes(row.id) ? 'approved by guarded bulk approve' : classification.reason,
      bestScore: classification.bestScore,
      sourcePreview: selected.sourcePreview,
      workspaceHref: `/workspace?focusTranslationId=${row.id}&focusSource=full_game_automation`,
    }];
  });
  const processedRows = classifiedRows.filter((row) => processedIds.has(row.id));
  const manualReviewRows = processedRows.filter((row) =>
    row.action !== 'approved' &&
    row.action !== 'already_approved' &&
    row.action !== 'proper_name_keep'
  );
  const pendingFutureRows = state.selectedRows
    .filter((row) => !processedIds.has(row.id))
    .map((row) => ({
      id: row.id,
      bucket: row.bucket,
      sourcePreview: row.sourcePreview,
      workspaceHref: `/workspace?focusTranslationId=${row.id}&focusSource=full_game_automation`,
    }));
  const approvedWarningReport: ApprovedWarningReviewReport | null = await buildApprovedWarningReviewReport().catch(() => null);

  return {
    runId: state.runId,
    generatedAt: new Date().toISOString(),
    selectedCount: state.selectedRows.length,
    processedCount: processedRows.length,
    pendingFutureCount: pendingFutureRows.length,
    nextIndex: state.nextIndex,
    queuedTranslateCount: state.queuedTranslateIds.length,
    queuedEvaluationCount: state.queuedEvaluationIds.length,
    queuedDeepEvaluateCount: state.queuedDeepEvaluateIds.length,
    maxLlmOptions: state.maxLlmOptions,
    approvedCount: state.approvedIds.length,
    skippedApprovalCount: state.skippedApprovalIds.length,
    failedJobCount: state.failedJobIds.length + state.windows.reduce((sum, window) => sum + window.failedJobCount, 0),
    stopReason: state.stopReason,
    bucketCounts: countBy(state.selectedRows.map((row) => row.bucket)),
    actionCounts: countBy(processedRows.map((row) => row.action)),
    windows: state.windows,
    approvedIds: state.approvedIds.slice(0, 500),
    skippedIds: state.skippedApprovalIds.slice(0, 500),
    manualReviewRows: manualReviewRows.slice(0, 200),
    pendingFutureRows: pendingFutureRows.slice(0, 200),
    approvedWarningReview: approvedWarningReport
      ? {
          warningCount: approvedWarningReport.warningCount,
          severeCount: approvedWarningReport.severeCount,
          recommendedActionCounts: approvedWarningReport.recommendedActionCounts,
          markdownPath: approvedWarningReport.markdownPath,
          jsonPath: approvedWarningReport.jsonPath,
        }
      : null,
  };
}

function formatRecord(record: Record<string, number>): string[] {
  const entries = Object.entries(record).sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]));
  return entries.length ? entries.map(([key, value]) => `- ${key}: ${value}`) : ['- none'];
}

async function writeReports(state: RunState): Promise<void> {
  const report = await buildReportModel(state);
  await mkdir(path.dirname(state.reportPath), { recursive: true });
  await mkdir(path.dirname(state.jsonReportPath), { recursive: true });
  const lines = [
    '# Full Game Automation Run',
    '',
    `Run ID: ${report.runId}`,
    `Generated: ${report.generatedAt}`,
    `Selected rows: ${report.selectedCount}`,
    `Processed rows: ${report.processedCount}`,
    `Pending future rows: ${report.pendingFutureCount}`,
    `Next index: ${report.nextIndex}`,
    `Queued translate rows: ${report.queuedTranslateCount}`,
    `Queued evaluate rows: ${report.queuedEvaluationCount}`,
    `Queued Deep Evaluate rows: ${report.queuedDeepEvaluateCount}`,
    `Max LLM options per quality row: ${report.maxLlmOptions ?? 'default'}`,
    `Approved rows: ${report.approvedCount}`,
    `Skipped approval rows: ${report.skippedApprovalCount}`,
    `Failed jobs: ${report.failedJobCount}`,
    `Stop reason: ${report.stopReason ?? 'none'}`,
    '',
    '## Buckets',
    '',
    ...formatRecord(report.bucketCounts),
    '',
    '## Actions',
    '',
    ...formatRecord(report.actionCounts),
    '',
    '## Windows',
    '',
    ...(report.windows.length
      ? report.windows.map((window) =>
          `- Window ${window.index}: ids=${window.ids.length}, translated=${window.translateIds.length}, ` +
          `deep=${window.deepEvaluateIds.length}, approved=${window.approvedIds.length}, skipped=${window.skippedIds.length}, failedJobs=${window.failedJobCount}`
        )
      : ['- none']),
    '',
    '## Approved IDs',
    '',
    report.approvedIds.length ? `- ${report.approvedIds.join(', ')}` : '- none',
    '',
    '## Skipped IDs',
    '',
    report.skippedIds.length ? `- ${report.skippedIds.join(', ')}` : '- none',
    '',
    '## Rows Needing Review',
    '',
    ...(report.manualReviewRows.length
      ? report.manualReviewRows.map((row) => `- #${row.id} [${row.bucket}] ${row.action}${row.bestScore === null ? '' : ` score=${Math.round(row.bestScore)}`}: ${row.reason} | ${row.sourcePreview}`)
      : ['- none']),
    '',
    '## Pending Future Rows',
    '',
    ...(report.pendingFutureRows.length
      ? report.pendingFutureRows.map((row) => `- #${row.id} [${row.bucket}]: ${row.sourcePreview}`)
      : ['- none']),
    '',
    '## Approved Warning Review',
    '',
    ...(report.approvedWarningReview
      ? [
          `- warnings: ${report.approvedWarningReview.warningCount}`,
          `- severe: ${report.approvedWarningReview.severeCount}`,
          `- report: ${report.approvedWarningReview.markdownPath ?? 'not written'}`,
          ...report.approvedWarningReview.recommendedActionCounts.map((item) => `- ${item.action}: ${item.count}`),
        ]
      : ['- unavailable']),
    '',
  ];
  await writeFile(state.reportPath, `${lines.join('\n')}\n`, 'utf8');
  await writeFile(state.jsonReportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  await saveState(state);
}

async function main() {
  loadLocalEnvFile();
  const args = parseArgs();
  const state = args.resume ? await loadState(args.resume) : await createState(args);
  if (args.resume && args.maxLlmOptions !== null && state.maxLlmOptions !== args.maxLlmOptions) {
    console.log(`[full-game-automation] overriding max LLM options for resumed run: ${state.maxLlmOptions ?? 'default'} -> ${args.maxLlmOptions}`);
    state.maxLlmOptions = args.maxLlmOptions;
  }
  if (args.resume && args.clearStop && state.stopReason) {
    console.log(`[full-game-automation] clearing previous stop reason before resume: ${state.stopReason}`);
    state.stopReason = null;
  }
  if (args.resume && args.clearStop) {
    await clearStopRequest(state.runId);
  }
  await saveState(state);

  if (state.inFlightWindow && args.poll) {
    await pollInFlight(args, state);
    await applyStopRequest(state, `after in-flight window ${state.windows.at(-1)?.index ?? 'unknown'}`);
    await writeReports(state);
    console.log(`[full-game-automation] state=${statePath(state.runId)}`);
    console.log(`[full-game-automation] report=${state.reportPath}`);
    console.log(`[full-game-automation] json=${state.jsonReportPath}`);
    return;
  }

  while (!state.stopReason && state.nextIndex < state.selectedRows.length && !state.inFlightWindow) {
    if (await applyStopRequest(state, 'before next window')) break;
    await queueWindow(args, state);
    if (args.poll && state.inFlightWindow) {
      await pollInFlight(args, state);
      await applyStopRequest(state, `after window ${state.windows.at(-1)?.index ?? 'unknown'}`);
      await writeReports(state);
    }
    if (args.stopAfterWindow || !args.poll) break;
  }

  await writeReports(state);
  console.log(`[full-game-automation] state=${statePath(state.runId)}`);
  console.log(`[full-game-automation] report=${state.reportPath}`);
  console.log(`[full-game-automation] json=${state.jsonReportPath}`);
  if (state.stopReason) {
    console.log(`[full-game-automation] stopped: ${state.stopReason}`);
  }
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/ops/full-game-automation-run.ts')) {
  main().then(() => {
    process.exit(0);
  }).catch((error) => {
    console.error('[full-game-automation] failed', error);
    process.exit(1);
  });
}
