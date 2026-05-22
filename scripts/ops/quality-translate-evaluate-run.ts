import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { asc, eq, inArray, or, sql } from 'drizzle-orm';
import { db } from '../../db';
import { translations } from '../../db/schema';
import { loadLocalEnvFile } from '../../lib/load-local-env';
import { listOpsJobs, type OpsJobKind, type OpsJobRow, type OpsJobStatus } from '../../services/ops.service';
import { getGlossaryImpactAudit } from '../../services/glossary-impact-audit.service';
import { buildApprovedQualityAudit } from './approved-quality-sweep';
import type { CandidateScore } from '../../types';

type EvaluationMode = 'quality' | 'balanced' | 'latency' | 'deep';
type RunPhase = 'translate' | 'evaluate';
type SelectionBucket =
  | 'needs_review_missing_or_weak'
  | 'needs_review_score_cleanup'
  | 'approved_warning_evidence'
  | 'glossary_context_sensitive'
  | 'needs_review_fill';

type RunArgs = {
  baseUrl: string;
  runId: string | null;
  resume: string | null;
  limit: number;
  windowSize: number;
  translateChunkSize: number;
  evaluateChunkSize: number;
  rowTimeoutMs: number;
  evaluationMode: EvaluationMode;
  poll: boolean;
  stopAfterWindow: boolean;
  timeoutMs: number;
  intervalMs: number;
  reportPath: string | null;
  jsonReportPath: string | null;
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
  runCircuitKey: string;
  phase: RunPhase;
  translateQueuedAtMs: number | null;
  evaluateQueuedAtMs: number | null;
  expectedTranslateJobs: number;
  expectedEvaluationJobs: number;
};

type WindowSummary = {
  index: number;
  ids: number[];
  translateIds: number[];
  evaluateIds: number[];
  translatedCount: number;
  evaluationCompletedCount: number;
  evaluationFailedCount: number;
  scoredCount: number;
  notScoredCount: number;
  timeoutLeaders: Record<string, number>;
  hardBlockers: Record<string, number>;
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
  rowTimeoutMs: number;
  evaluationMode: EvaluationMode;
  queuedTranslateIds: number[];
  queuedEvaluationIds: number[];
  translatedIds: number[];
  evaluationCompletedIds: number[];
  evaluationFailedIds: number[];
  inFlightWindow: InFlightWindow | null;
  windows: WindowSummary[];
  consecutiveHighNotScoredWindows: number;
  stopReason: string | null;
  reportPath: string;
  jsonReportPath: string;
};

type RunRow = {
  id: number;
  status: string;
  englishText: string;
  vietnameseText: string;
  aiSuggestion: string | null;
  candidates: string[];
  candidateScores: CandidateScore[] | null;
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
  clearedEvaluationCount: number;
  chunkCount: number;
  runCircuitKey?: string | null;
};

const STATE_DIR = path.join('.omx', 'state', 'quality-translate-eval-runs');
const REPORT_DIR = path.join('.omx', 'reports');
const DEFAULT_LIMIT = 1000;
const DEFAULT_WINDOW_SIZE = 25;
const DEFAULT_TRANSLATE_CHUNK_SIZE = 5;
const DEFAULT_EVALUATE_CHUNK_SIZE = 1;
const DEFAULT_ROW_TIMEOUT_MS = 180_000;
const LIVE_STATUSES: OpsJobStatus[] = ['active', 'waiting', 'delayed', 'paused'];
const TERMINAL_STATUSES = new Set<OpsJobStatus>(['completed', 'failed']);
const QUALITY_STOP_FAILURE_RATE = 0.1;
const QUALITY_STOP_NOT_SCORED_RATE = 0.2;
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
  const value = readValue(args, name);
  if (!value) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.floor(parsed) : null;
}

function parseEvaluationMode(raw: string | null): EvaluationMode {
  if (raw === 'quality' || raw === 'balanced' || raw === 'latency' || raw === 'deep') return raw;
  return 'quality';
}

function parseArgs(argv = process.argv.slice(2)): RunArgs {
  return {
    baseUrl: (readValue(argv, '--base-url') ?? process.env.SIMS4_HUB_URL ?? 'http://localhost:3000').replace(/\/+$/, ''),
    runId: readValue(argv, '--run-id'),
    resume: readValue(argv, '--resume'),
    limit: Math.max(1, Math.min(5000, readNumber(argv, '--limit') ?? DEFAULT_LIMIT)),
    windowSize: Math.max(1, Math.min(50, readNumber(argv, '--window-size') ?? DEFAULT_WINDOW_SIZE)),
    translateChunkSize: Math.max(1, Math.min(50, readNumber(argv, '--translate-chunk-size') ?? DEFAULT_TRANSLATE_CHUNK_SIZE)),
    evaluateChunkSize: Math.max(1, Math.min(50, readNumber(argv, '--evaluate-chunk-size') ?? DEFAULT_EVALUATE_CHUNK_SIZE)),
    rowTimeoutMs: Math.max(10_000, Math.min(10 * 60_000, readNumber(argv, '--row-timeout-ms') ?? DEFAULT_ROW_TIMEOUT_MS)),
    evaluationMode: parseEvaluationMode(readValue(argv, '--evaluation-mode')),
    poll: argv.includes('--poll'),
    stopAfterWindow: argv.includes('--stop-after-window'),
    timeoutMs: Math.max(10_000, Math.min(24 * 60 * 60_000, readNumber(argv, '--timeout-ms') ?? 12 * 60 * 60_000)),
    intervalMs: Math.max(1000, Math.min(60_000, readNumber(argv, '--interval-ms') ?? 5000)),
    reportPath: readValue(argv, '--report'),
    jsonReportPath: readValue(argv, '--json-report'),
  };
}

function statePath(runId: string): string {
  return path.join(STATE_DIR, `${runId}.json`);
}

function defaultReportPath(runId: string): string {
  return path.join(REPORT_DIR, `quality-translate-eval-run-${runId}.md`);
}

function defaultJsonReportPath(runId: string): string {
  return path.join(REPORT_DIR, `quality-translate-eval-run-${runId}.json`);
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

function normalizeCandidateScores(value: unknown): CandidateScore[] {
  if (!Array.isArray(value)) return [];
  return value.filter((score): score is CandidateScore => {
    if (!score || typeof score !== 'object') return false;
    const record = score as Partial<CandidateScore>;
    return typeof record.id === 'string' && typeof record.text === 'string' && typeof record.score === 'number';
  });
}

function normalizeCandidates(value: unknown): string[] {
  return Array.isArray(value)
    ? value.map((item) => String(item).trim()).filter(Boolean)
    : [];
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

function bestScored(scores: CandidateScore[]): CandidateScore | null {
  return [...scores]
    .filter((score) => !isNotScored(score))
    .sort((left, right) => (scorePercent(right) ?? -1) - (scorePercent(left) ?? -1))[0] ?? null;
}

function hasGoodScoredCandidate(row: RunRow): boolean {
  const best = bestScored(normalizeCandidateScores(row.candidateScores));
  return Boolean(best && (scorePercent(best) ?? 0) >= 75 && !hasHardBlocker(best));
}

function hasUsableCandidateText(row: RunRow): boolean {
  if (row.aiSuggestion?.trim()) return true;
  if (normalizeCandidates(row.candidates).length > 0) return true;
  if (normalizeCandidateScores(row.candidateScores).some((score) => score.text.trim().length > 0)) return true;
  return row.status !== 'approved' && row.vietnameseText.trim().length > 0;
}

function hasMissingOrWeakCandidate(row: RunRow): boolean {
  return !hasUsableCandidateText(row) || !hasGoodScoredCandidate(row);
}

function hasScoreCleanupNeed(row: RunRow): boolean {
  const scores = normalizeCandidateScores(row.candidateScores);
  if (scores.length === 0) return true;
  return scores.some((score) => isNotScored(score) || Boolean(score.llmFallbackReason || score.qualityFallbackReason));
}

function shouldTranslateRow(row: RunRow, bucket: SelectionBucket): boolean {
  if (row.status === 'approved' || bucket === 'approved_warning_evidence') return false;
  return hasMissingOrWeakCandidate(row);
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

async function loadNeedsReviewCandidates(limit: number): Promise<RunRow[]> {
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
    .where(or(
      eq(translations.status, 'needs_review'),
      eq(translations.status, 'pending'),
      sql`${translations.vietnameseText} = ''`
    ))
    .orderBy(asc(translations.id))
    .limit(limit);

  return rows.map((row) => ({
    ...row,
    candidates: normalizeCandidates(row.candidates),
    candidateScores: normalizeCandidateScores(row.candidateScores),
  }));
}

function addSelection(
  selected: SelectedRow[],
  seen: Set<number>,
  row: RunRow,
  bucket: SelectionBucket,
  reason: string
): void {
  if (seen.has(row.id)) return;
  selected.push({
    id: row.id,
    status: row.status,
    bucket,
    shouldTranslate: shouldTranslateRow(row, bucket),
    reason,
    sourcePreview: compactPreview(row.englishText),
  });
  seen.add(row.id);
}

async function listLiveQueuedTranslationIds(): Promise<Set<number>> {
  const batches = await Promise.all(
    LIVE_STATUSES.map((status) => listOpsJobs({ status, limit: 1000 }))
  );
  return new Set(batches.flatMap((batch) => batch.jobs).flatMap((job) => job.translationIds ?? []));
}

async function selectMixedRows(limit: number): Promise<SelectedRow[]> {
  const liveQueuedIds = await listLiveQueuedTranslationIds();
  const candidates = (await loadNeedsReviewCandidates(Math.max(limit * 5, 2500)))
    .filter((row) => !liveQueuedIds.has(row.id));
  const selected: SelectedRow[] = [];
  const seen = new Set<number>();

  for (const row of candidates.filter(hasMissingOrWeakCandidate).slice(0, 550)) {
    addSelection(selected, seen, row, 'needs_review_missing_or_weak', 'Needs review/not translated row has missing or weak usable candidates.');
  }

  for (const row of candidates.filter(hasScoreCleanupNeed).slice(0, 250)) {
    addSelection(selected, seen, row, 'needs_review_score_cleanup', 'Needs review row has missing/not-scored/fallback evaluation evidence.');
  }

  const approvedAudit = await buildApprovedQualityAudit({ includePasses: false, maxFindings: 150 });
  const approvedRows = await loadRowsByIds(
    approvedAudit.findings
      .map((finding) => finding.translationId)
      .filter((id) => !liveQueuedIds.has(id))
  );
  for (const row of approvedRows.slice(0, 150)) {
    addSelection(selected, seen, row, 'approved_warning_evidence', 'Approved row was flagged by approved quality audit; evaluate-only evidence refresh.');
  }

  const glossaryAudit = await getGlossaryImpactAudit({ sampleLimit: 50, includeEvidence: true });
  const glossaryIds = [...new Set(glossaryAudit.terms.flatMap((term) => term.samples.map((sample) => sample.id)))]
    .filter((id) => !liveQueuedIds.has(id));
  const glossaryRows = await loadRowsByIds(glossaryIds);
  for (const row of glossaryRows.slice(0, 50)) {
    addSelection(selected, seen, row, 'glossary_context_sensitive', 'Glossary/long/context-sensitive row from current review samples.');
  }

  for (const row of candidates) {
    if (selected.length >= limit) break;
    addSelection(selected, seen, row, 'needs_review_fill', 'Filler needs-review row ordered by translation id.');
  }

  return selected.slice(0, limit);
}

async function loadState(runId: string): Promise<RunState> {
  return JSON.parse(await readFile(statePath(runId), 'utf8')) as RunState;
}

async function saveState(state: RunState): Promise<void> {
  await mkdir(STATE_DIR, { recursive: true });
  state.updatedAt = new Date().toISOString();
  await writeFile(statePath(state.runId), `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

async function createState(args: RunArgs): Promise<RunState> {
  const runId = args.runId ?? `quality-te-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  return {
    runId,
    createdAt: now,
    updatedAt: now,
    selectedRows: await selectMixedRows(args.limit),
    nextIndex: 0,
    windowSize: args.windowSize,
    translateChunkSize: args.translateChunkSize,
    evaluateChunkSize: args.evaluateChunkSize,
    rowTimeoutMs: args.rowTimeoutMs,
    evaluationMode: args.evaluationMode,
    queuedTranslateIds: [],
    queuedEvaluationIds: [],
    translatedIds: [],
    evaluationCompletedIds: [],
    evaluationFailedIds: [],
    inFlightWindow: null,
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

function getJobRunCircuitKey(job: OpsJobRow): string | null {
  if (!job.data || typeof job.data !== 'object' || Array.isArray(job.data)) return null;
  const value = (job.data as { runCircuitKey?: unknown }).runCircuitKey;
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

async function listMatchingJobs(input: {
  kind: OpsJobKind;
  ids: number[];
  statuses: OpsJobStatus[];
  sinceMs: number | null;
  runCircuitKey?: string | null;
}): Promise<OpsJobRow[]> {
  if (input.ids.length === 0) return [];
  const idSet = new Set(input.ids);
  const batches = await Promise.all(
    input.statuses.map((status) => listOpsJobs({ kind: input.kind, status, limit: 1000 }))
  );
  return batches.flatMap((batch) => batch.jobs).filter((job) => {
    if (!intersects(job, idSet)) return false;
    if (!createdAfter(job, input.sinceMs)) return false;
    return !input.runCircuitKey || getJobRunCircuitKey(job) === input.runCircuitKey;
  });
}

async function waitForQueueIdle(args: RunArgs): Promise<void> {
  const startedAt = Date.now();
  while (true) {
    const batches = await Promise.all(
      LIVE_STATUSES.map((status) => listOpsJobs({ status, limit: 200 }))
    );
    const liveJobs = batches.flatMap((batch) => batch.jobs).filter((job) =>
      job.kind === 'evaluation' ||
      job.kind === 'batch_translate' ||
      job.kind === 'bulk_ai' ||
      job.kind === 'single_ai_generation'
    );
    if (liveJobs.length === 0) return;
    if (Date.now() - startedAt > args.timeoutMs) {
      throw new Error(`Timed out waiting for queues to become idle. Live jobs: ${liveJobs.map((job) => `${job.kind}:${job.id}:${job.status}`).join(', ')}`);
    }
    console.log(`[quality-translate-eval] waiting for ${liveJobs.length} live AI job(s) before queueing next window.`);
    await new Promise((resolve) => setTimeout(resolve, args.intervalMs));
  }
}

function terminalCoverage(jobs: OpsJobRow[], targetIds: number[]): {
  completedIds: number[];
  failedIds: number[];
  terminalCount: number;
} {
  const targetSet = new Set(targetIds);
  const completed = new Set<number>();
  const failed = new Set<number>();
  for (const job of jobs) {
    if (!TERMINAL_STATUSES.has(job.status as OpsJobStatus)) continue;
    for (const id of job.translationIds ?? []) {
      if (!targetSet.has(id)) continue;
      if (job.status === 'failed') failed.add(id);
      else completed.add(id);
    }
  }
  return {
    completedIds: [...completed],
    failedIds: [...failed],
    terminalCount: new Set([...completed, ...failed]).size,
  };
}

async function waitForPhase(args: RunArgs, window: InFlightWindow, phase: RunPhase): Promise<OpsJobRow[]> {
  const targetIds = phase === 'translate' ? window.translateIds : window.evaluateIds;
  const expectedJobs = phase === 'translate' ? window.expectedTranslateJobs : window.expectedEvaluationJobs;
  const sinceMs = phase === 'translate' ? window.translateQueuedAtMs : window.evaluateQueuedAtMs;
  const kind: OpsJobKind = phase === 'translate' ? 'batch_translate' : 'evaluation';
  const runCircuitKey = phase === 'evaluate' ? window.runCircuitKey : null;
  const startedAt = Date.now();
  let lastLoggedAt = 0;
  let lastTerminalCount = -1;

  if (targetIds.length === 0 || expectedJobs === 0) return [];

  while (true) {
    const jobs = await listMatchingJobs({
      kind,
      ids: targetIds,
      statuses: ['active', 'waiting', 'delayed', 'completed', 'failed'],
      sinceMs,
      runCircuitKey,
    });
    const coverage = terminalCoverage(jobs, targetIds);
    const terminalJobs = jobs.filter((job) => TERMINAL_STATUSES.has(job.status as OpsJobStatus));
    const enoughJobs = terminalJobs.length >= expectedJobs;
    const allTerminal = enoughJobs && terminalJobs.every((job) => TERMINAL_STATUSES.has(job.status as OpsJobStatus));
    const now = Date.now();
    if (coverage.terminalCount !== lastTerminalCount || now - lastLoggedAt > 60_000) {
      console.log(
        `[quality-translate-eval] window ${window.index} ${phase}: ` +
          `${coverage.terminalCount}/${targetIds.length} ids terminal, terminalJobs=${terminalJobs.length}/${expectedJobs}`
      );
      lastTerminalCount = coverage.terminalCount;
      lastLoggedAt = now;
    }
    if (allTerminal) return terminalJobs;
    if (Date.now() - startedAt > args.timeoutMs) {
      throw new Error(`Timed out waiting for window ${window.index} ${phase} phase.`);
    }
    await new Promise((resolve) => setTimeout(resolve, args.intervalMs));
  }
}

async function queueNextWindow(args: RunArgs, state: RunState): Promise<void> {
  if (state.inFlightWindow || state.stopReason) return;
  await waitForQueueIdle(args);
  const rows = state.selectedRows.slice(state.nextIndex, state.nextIndex + state.windowSize);
  if (rows.length === 0) return;
  const windowIndex = Math.floor(state.nextIndex / state.windowSize) + 1;
  const ids = rows.map((row) => row.id);
  const translateIds = rows.filter((row) => row.shouldTranslate).map((row) => row.id);
  const runCircuitKey = `${state.runId}:window-${windowIndex}`;
  const startedAt = new Date().toISOString();

  let translateResponse: BatchTranslateResponse = {
    acceptedCount: 0,
    acceptedIds: [],
    skippedCount: 0,
    chunkCount: 0,
  };
  let translateQueuedAtMs: number | null = null;
  if (translateIds.length > 0) {
    translateQueuedAtMs = Date.now();
    translateResponse = await apiPost<BatchTranslateResponse>(args, '/api/workspace/batch-translate', {
      translationIds: translateIds,
      chunkSize: state.translateChunkSize,
    });
  }

  state.inFlightWindow = {
    index: windowIndex,
    ids,
    translateIds: translateResponse.acceptedIds,
    evaluateIds: ids,
    runCircuitKey,
    phase: translateResponse.acceptedIds.length > 0 ? 'translate' : 'evaluate',
    translateQueuedAtMs,
    evaluateQueuedAtMs: null,
    expectedTranslateJobs: translateResponse.chunkCount,
    expectedEvaluationJobs: 0,
  };
  state.nextIndex += rows.length;
  state.queuedTranslateIds = [...new Set([...state.queuedTranslateIds, ...translateResponse.acceptedIds])];
  state.windows.push({
    index: windowIndex,
    ids,
    translateIds: translateResponse.acceptedIds,
    evaluateIds: ids,
    translatedCount: 0,
    evaluationCompletedCount: 0,
    evaluationFailedCount: 0,
    scoredCount: 0,
    notScoredCount: 0,
    timeoutLeaders: {},
    hardBlockers: {},
    startedAt,
    finishedAt: null,
  });
  await saveState(state);
  console.log(
    `[quality-translate-eval] queued window ${windowIndex}: ids=${ids.length}, ` +
      `translateAccepted=${translateResponse.acceptedCount}, translateSkipped=${translateResponse.skippedCount}, ` +
      `runCircuitKey=${runCircuitKey}`
  );
}

async function queueWindowEvaluation(args: RunArgs, state: RunState, window: InFlightWindow): Promise<void> {
  const evaluateQueuedAtMs = Date.now();
  const evaluationResponse = await apiPost<EvaluationQueueResponse>(args, '/api/workspace/evaluate', {
    translationIds: window.evaluateIds,
    autoApprove: false,
    forceApprove: false,
    chunkSize: state.evaluateChunkSize,
    rowTimeoutMs: state.rowTimeoutMs,
    evaluationMode: state.evaluationMode,
    runCircuitKey: window.runCircuitKey,
  });
  window.phase = 'evaluate';
  window.evaluateQueuedAtMs = evaluateQueuedAtMs;
  window.expectedEvaluationJobs = evaluationResponse.chunkCount;
  state.queuedEvaluationIds = [...new Set([...state.queuedEvaluationIds, ...window.evaluateIds])];
  await saveState(state);
  console.log(
    `[quality-translate-eval] queued evaluation window ${window.index}: requested=${evaluationResponse.requestedCount}, ` +
      `eligible=${evaluationResponse.eligibleCount}, queued=${evaluationResponse.queuedCount}, skipped=${evaluationResponse.skippedCount}`
  );
}

function incrementRecord(record: Record<string, number>, key: string): void {
  record[key] = (record[key] ?? 0) + 1;
}

function collectWindowQuality(rows: RunRow[]): {
  scoredCount: number;
  notScoredCount: number;
  timeoutLeaders: Record<string, number>;
  hardBlockers: Record<string, number>;
} {
  const result = {
    scoredCount: 0,
    notScoredCount: 0,
    timeoutLeaders: {} as Record<string, number>,
    hardBlockers: {} as Record<string, number>,
  };
  for (const row of rows) {
    const scores = normalizeCandidateScores(row.candidateScores);
    const best = bestScored(scores);
    if (best) result.scoredCount += 1;
    if (!best && scores.some(isNotScored)) result.notScoredCount += 1;
    for (const score of scores) {
      if (isNotScored(score)) {
        incrementRecord(result.hardBlockers, score.notScoredReasonCategory ?? score.qualityFallbackReason ?? score.llmFallbackReason ?? 'not_scored_unknown');
      }
      for (const warning of [...(score.operationalWarnings ?? []), ...(score.evidenceWarnings ?? [])]) {
        if (warning.startsWith('source_timeout:')) incrementRecord(result.timeoutLeaders, warning.split(':')[1] ?? warning);
        if (warning.startsWith('source_circuit_open:')) incrementRecord(result.timeoutLeaders, `${warning.split(':')[1] ?? warning}:circuit_open`);
      }
      for (const flag of score.riskFlags ?? []) {
        if (HARD_BLOCKERS.has(String(flag))) incrementRecord(result.hardBlockers, String(flag));
      }
      if (score.formatStatus === 'mismatch') incrementRecord(result.hardBlockers, 'format_mismatch');
      if (score.languageStatus === 'english' || score.languageStatus === 'source_copy') {
        incrementRecord(result.hardBlockers, score.languageStatus);
      }
    }
  }
  return result;
}

async function finishWindow(state: RunState, window: InFlightWindow, evaluationJobs: OpsJobRow[]): Promise<void> {
  const coverage = terminalCoverage(evaluationJobs, window.evaluateIds);
  state.evaluationCompletedIds = [...new Set([...state.evaluationCompletedIds, ...coverage.completedIds])];
  state.evaluationFailedIds = [...new Set([...state.evaluationFailedIds, ...coverage.failedIds])];
  const rows = await loadRowsByIds(window.evaluateIds);
  const quality = collectWindowQuality(rows);
  const summary = state.windows.find((item) => item.index === window.index);
  if (summary) {
    summary.translatedCount = window.translateIds.length;
    summary.evaluationCompletedCount = coverage.completedIds.length;
    summary.evaluationFailedCount = coverage.failedIds.length;
    summary.scoredCount = quality.scoredCount;
    summary.notScoredCount = quality.notScoredCount;
    summary.timeoutLeaders = quality.timeoutLeaders;
    summary.hardBlockers = quality.hardBlockers;
    summary.finishedAt = new Date().toISOString();
  }

  const failureRate = window.evaluateIds.length > 0 ? coverage.failedIds.length / window.evaluateIds.length : 0;
  const notScoredRate = window.evaluateIds.length > 0 ? quality.notScoredCount / window.evaluateIds.length : 0;
  state.consecutiveHighNotScoredWindows = notScoredRate > QUALITY_STOP_NOT_SCORED_RATE
    ? state.consecutiveHighNotScoredWindows + 1
    : 0;
  if (failureRate > QUALITY_STOP_FAILURE_RATE) {
    state.stopReason = `Window ${window.index} failed rate ${(failureRate * 100).toFixed(1)}% exceeded ${(QUALITY_STOP_FAILURE_RATE * 100).toFixed(0)}%.`;
  } else if (state.consecutiveHighNotScoredWindows >= 2) {
    state.stopReason = `Two consecutive windows exceeded ${(QUALITY_STOP_NOT_SCORED_RATE * 100).toFixed(0)}% not-scored rows.`;
  }
  state.inFlightWindow = null;
  await saveState(state);
}

async function pollInFlight(args: RunArgs, state: RunState): Promise<void> {
  const window = state.inFlightWindow;
  if (!window) return;

  if (window.phase === 'translate') {
    const jobs = await waitForPhase(args, window, 'translate');
    const coverage = terminalCoverage(jobs, window.translateIds);
    state.translatedIds = [...new Set([...state.translatedIds, ...coverage.completedIds])];
    await queueWindowEvaluation(args, state, window);
  }

  if (state.inFlightWindow?.phase === 'evaluate' && state.inFlightWindow.evaluateQueuedAtMs === null) {
    await queueWindowEvaluation(args, state, state.inFlightWindow);
  }

  if (state.inFlightWindow?.phase === 'evaluate') {
    const evaluationJobs = await waitForPhase(args, state.inFlightWindow, 'evaluate');
    await finishWindow(state, state.inFlightWindow, evaluationJobs);
  }
}

function sumRecord(target: Record<string, number>, source: Record<string, number>): void {
  for (const [key, value] of Object.entries(source)) {
    target[key] = (target[key] ?? 0) + value;
  }
}

function topLines(record: Record<string, number>, limit = 12): string[] {
  const entries = Object.entries(record).sort((left, right) => right[1] - left[1]).slice(0, limit);
  return entries.length ? entries.map(([key, value]) => `- ${key}: ${value}`) : ['- none'];
}

async function buildReportModel(state: RunState) {
  const rows = await loadRowsByIds(state.queuedEvaluationIds);
  const quality = collectWindowQuality(rows);
  const timeoutLeaders: Record<string, number> = {};
  const hardBlockers: Record<string, number> = {};
  for (const window of state.windows) {
    sumRecord(timeoutLeaders, window.timeoutLeaders);
    sumRecord(hardBlockers, window.hardBlockers);
  }
  sumRecord(timeoutLeaders, quality.timeoutLeaders);
  sumRecord(hardBlockers, quality.hardBlockers);

  const manualReviewRows = rows.flatMap((row) => {
    const scores = normalizeCandidateScores(row.candidateScores);
    const best = bestScored(scores);
    const bestScore = best ? scorePercent(best) : null;
    const needsReview = !best || (bestScore ?? 0) < 75 || hasHardBlocker(best);
    return needsReview
      ? [{
          id: row.id,
          status: row.status,
          reason: !best ? 'not_scored_or_no_score' : hasHardBlocker(best) ? 'hard_blocker' : `score_${Math.round(bestScore ?? 0)}`,
          preview: compactPreview(row.englishText),
        }]
      : [];
  });

  return {
    runId: state.runId,
    generatedAt: new Date().toISOString(),
    createdAt: state.createdAt,
    updatedAt: state.updatedAt,
    selectedCount: state.selectedRows.length,
    nextIndex: state.nextIndex,
    translatedCount: state.translatedIds.length,
    evaluationQueuedCount: state.queuedEvaluationIds.length,
    evaluationCompletedCount: state.evaluationCompletedIds.length,
    evaluationFailedCount: state.evaluationFailedIds.length,
    scoredCount: quality.scoredCount,
    notScoredCount: quality.notScoredCount,
    stopReason: state.stopReason,
    buckets: state.selectedRows.reduce<Record<string, number>>((acc, row) => {
      acc[row.bucket] = (acc[row.bucket] ?? 0) + 1;
      return acc;
    }, {}),
    timeoutLeaders,
    hardBlockers,
    windows: state.windows,
    manualReviewRows: manualReviewRows.slice(0, 100),
  };
}

async function writeReports(state: RunState): Promise<void> {
  const report = await buildReportModel(state);
  await mkdir(path.dirname(state.reportPath), { recursive: true });
  await mkdir(path.dirname(state.jsonReportPath), { recursive: true });
  const lines = [
    '# Quality Translate + Evaluate Run',
    '',
    `Run ID: ${report.runId}`,
    `Generated: ${report.generatedAt}`,
    `Selected rows: ${report.selectedCount}`,
    `Next index: ${report.nextIndex}`,
    `Translated rows: ${report.translatedCount}`,
    `Evaluation queued rows: ${report.evaluationQueuedCount}`,
    `Evaluation completed rows: ${report.evaluationCompletedCount}`,
    `Evaluation failed rows: ${report.evaluationFailedCount}`,
    `Scored rows: ${report.scoredCount}`,
    `Not scored rows: ${report.notScoredCount}`,
    `Stop reason: ${report.stopReason ?? 'none'}`,
    '',
    '## Buckets',
    '',
    ...topLines(report.buckets),
    '',
    '## Timeout Leaders',
    '',
    ...topLines(report.timeoutLeaders),
    '',
    '## Hard Blockers / Not Scored Reasons',
    '',
    ...topLines(report.hardBlockers),
    '',
    '## Windows',
    '',
    ...(report.windows.length
      ? report.windows.map((window) =>
          `- Window ${window.index}: ids=${window.ids.length}, translated=${window.translatedCount}, ` +
          `evalCompleted=${window.evaluationCompletedCount}, failed=${window.evaluationFailedCount}, ` +
          `scored=${window.scoredCount}, notScored=${window.notScoredCount}`
        )
      : ['- none']),
    '',
    '## Rows Needing Manual Review',
    '',
    ...(report.manualReviewRows.length
      ? report.manualReviewRows.map((row) => `- #${row.id} (${row.status}) ${row.reason}: ${row.preview}`)
      : ['- none']),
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
  await saveState(state);

  if (state.inFlightWindow && args.poll) {
    await pollInFlight(args, state);
    await writeReports(state);
    if (args.stopAfterWindow) {
      console.log(`[quality-translate-eval] state=${statePath(state.runId)}`);
      console.log(`[quality-translate-eval] report=${state.reportPath}`);
      console.log(`[quality-translate-eval] json=${state.jsonReportPath}`);
      return;
    }
  }

  while (!state.stopReason && state.nextIndex < state.selectedRows.length && !state.inFlightWindow) {
    await queueNextWindow(args, state);
    if (args.poll && state.inFlightWindow) {
      await pollInFlight(args, state);
      await writeReports(state);
    }
    if (args.stopAfterWindow || !args.poll) break;
  }

  await writeReports(state);
  console.log(`[quality-translate-eval] state=${statePath(state.runId)}`);
  console.log(`[quality-translate-eval] report=${state.reportPath}`);
  console.log(`[quality-translate-eval] json=${state.jsonReportPath}`);
  if (state.stopReason) {
    console.log(`[quality-translate-eval] stopped: ${state.stopReason}`);
  }
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/ops/quality-translate-evaluate-run.ts')) {
  main().then(() => {
    process.exit(0);
  }).catch((error) => {
    console.error('[quality-translate-eval] failed', error);
    process.exit(1);
  });
}
