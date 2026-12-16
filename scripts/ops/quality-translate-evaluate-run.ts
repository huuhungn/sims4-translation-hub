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
import {
  getDictionaryReferenceIndexOperationalStatus,
  getDictionaryReferenceIndexStatus,
} from '../../services/dictionary-reference-memory.service';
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
  clearStop: boolean;
  retryFailed: boolean;
  draftModelName: string | null;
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
  rawTimeoutCounts: Record<string, number>;
  circuitOpenCounts: Record<string, number>;
  hardBlockers: Record<string, number>;
  startedAt: string;
  finishedAt: string | null;
};

type ModelAvailabilitySnapshot = {
  checkedAt: string;
  ok: boolean;
  baseUrl: string | null;
  requiredModels: string[];
  availableModels: string[];
  missingModels: string[];
  error: string | null;
};

type DictionaryVectorHealth = {
  indexedSources: number | null;
  dictionaryRows: number | null;
  coveragePercent: number | null;
  embeddingModel: string | null;
  currentRunStatus: string | null;
  currentRunDisplay: string;
  staleQueuedRunRecord: boolean;
  activeJobs: number | null;
  queuedJobs: number | null;
  rawTimeouts: number;
  circuitOpens: number;
  circuitOpenShare: number | null;
  interpretation: string;
  error: string | null;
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
  lastModelAvailability: ModelAvailabilitySnapshot | null;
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
const DEFAULT_OLLAMA_BASE_URL = 'http://localhost:11434';
const OLLAMA_MODEL_PREFLIGHT_TIMEOUT_MS = 5_000;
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

export function parseArgs(argv = process.argv.slice(2)): RunArgs {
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
    clearStop: argv.includes('--clear-stop'),
    retryFailed: argv.includes('--retry-failed'),
    draftModelName: readValue(argv, '--draft-model'),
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

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function uniqueValues(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.map((value) => value?.trim()).filter((value): value is string => Boolean(value)))];
}

function getRequiredOllamaModels(rows: SelectedRow[], args: RunArgs): string[] {
  const chatModel = process.env.OLLAMA_CHAT_MODEL?.trim();
  const evaluationModel = process.env.EVALUATION_CHAT_MODEL?.trim() || chatModel;
  const draftModel = args.draftModelName?.trim() || process.env.TRANSLATION_DRAFT_MODEL?.trim() || chatModel;
  const needsTranslation = rows.some((row) => row.shouldTranslate);
  if (!evaluationModel || (needsTranslation && !draftModel)) {
    throw new Error('No local AI model is configured for this run. Set EVALUATION_CHAT_MODEL / TRANSLATION_DRAFT_MODEL or OLLAMA_CHAT_MODEL.');
  }
  return uniqueValues([
    needsTranslation ? draftModel : null,
    evaluationModel,
  ]);
}

function getOllamaBaseUrls(): string[] {
  const configured = process.env.OLLAMA_BASE_URL?.trim() || DEFAULT_OLLAMA_BASE_URL;
  const fallback = (process.env.OLLAMA_FALLBACK_BASE_URLS ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  return uniqueValues([configured, ...fallback]);
}

async function fetchOllamaTagsFromBaseUrl(baseUrl: string): Promise<{ baseUrl: string; models: string[] }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), OLLAMA_MODEL_PREFLIGHT_TIMEOUT_MS);
  try {
    const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/api/tags`, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
    }
    const payload = await response.json() as { models?: Array<{ name?: unknown; model?: unknown }> };
    const models = Array.isArray(payload.models)
      ? payload.models
        .map((model) => String(model.name ?? model.model ?? '').trim())
        .filter(Boolean)
      : [];
    return { baseUrl, models };
  } finally {
    clearTimeout(timeout);
  }
}

async function readOllamaModelAvailability(requiredModels: string[]): Promise<ModelAvailabilitySnapshot> {
  const checkedAt = new Date().toISOString();
  let lastError: unknown = null;

  for (const baseUrl of getOllamaBaseUrls()) {
    try {
      const result = await fetchOllamaTagsFromBaseUrl(baseUrl);
      const available = new Set(result.models);
      const missingModels = requiredModels.filter((model) => !available.has(model));
      return {
        checkedAt,
        ok: missingModels.length === 0,
        baseUrl: result.baseUrl,
        requiredModels,
        availableModels: result.models,
        missingModels,
        error: null,
      };
    } catch (error) {
      lastError = error;
    }
  }

  return {
    checkedAt,
    ok: false,
    baseUrl: null,
    requiredModels,
    availableModels: [],
    missingModels: requiredModels,
    error: getErrorMessage(lastError),
  };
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
    lastModelAvailability: null,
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

async function verifyModelsBeforeWindow(args: RunArgs, state: RunState, windowIndex: number, rows: SelectedRow[]): Promise<boolean> {
  const requiredModels = getRequiredOllamaModels(rows, args);
  const snapshot = await readOllamaModelAvailability(requiredModels);
  state.lastModelAvailability = snapshot;
  if (snapshot.ok) return true;

  const available = snapshot.availableModels.length > 0 ? snapshot.availableModels.join(', ') : 'none';
  const missing = snapshot.missingModels.length > 0 ? snapshot.missingModels.join(', ') : requiredModels.join(', ');
  state.stopReason =
    `Ollama model preflight failed before window ${windowIndex}: missing ${missing}. ` +
    `Available models: ${available}.${snapshot.error ? ` Last error: ${snapshot.error}` : ''}`;
  await saveState(state);
  console.log(`[quality-translate-eval] stopped before queueing window ${windowIndex}: ${state.stopReason}`);
  return false;
}

function nextWindowIndex(state: RunState): number {
  return Math.max(0, ...state.windows.map((window) => window.index)) + 1;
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
  const windowIndex = Math.max(Math.floor(state.nextIndex / state.windowSize) + 1, nextWindowIndex(state));
  await queueRowsAsWindow(args, state, rows, windowIndex, true);
}

async function queueFailedRetryWindow(args: RunArgs, state: RunState): Promise<void> {
  if (state.inFlightWindow || state.stopReason) return;
  const failedIds = new Set(state.evaluationFailedIds);
  const rows = state.selectedRows
    .filter((row) => failedIds.has(row.id))
    .slice(0, state.windowSize);
  if (rows.length === 0) {
    console.log('[quality-translate-eval] no failed translation ids remain to retry.');
    return;
  }
  await waitForQueueIdle(args);
  await queueRowsAsWindow(args, state, rows, nextWindowIndex(state), false);
}

async function queueRowsAsWindow(
  args: RunArgs,
  state: RunState,
  rows: SelectedRow[],
  windowIndex: number,
  advanceNextIndex: boolean
): Promise<void> {
  if (!await verifyModelsBeforeWindow(args, state, windowIndex, rows)) return;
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
      draftModelName: args.draftModelName,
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
  if (advanceNextIndex) {
    state.nextIndex += rows.length;
  }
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
    rawTimeoutCounts: {},
    circuitOpenCounts: {},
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
  rawTimeoutCounts: Record<string, number>;
  circuitOpenCounts: Record<string, number>;
  hardBlockers: Record<string, number>;
} {
  const result = {
    scoredCount: 0,
    notScoredCount: 0,
    timeoutLeaders: {} as Record<string, number>,
    rawTimeoutCounts: {} as Record<string, number>,
    circuitOpenCounts: {} as Record<string, number>,
    hardBlockers: {} as Record<string, number>,
  };
  for (const row of rows) {
    const scores = normalizeCandidateScores(row.candidateScores);
    const best = bestScored(scores);
    if (best) result.scoredCount += 1;
    if (!best && scores.some(isNotScored)) result.notScoredCount += 1;
    for (const score of scores) {
      if (!best && isNotScored(score)) {
        incrementRecord(result.hardBlockers, score.notScoredReasonCategory ?? score.qualityFallbackReason ?? score.llmFallbackReason ?? 'not_scored_unknown');
      }
      for (const warning of [...(score.operationalWarnings ?? []), ...(score.evidenceWarnings ?? [])]) {
        if (warning.startsWith('source_timeout:')) {
          const source = warning.split(':')[1] ?? warning;
          incrementRecord(result.rawTimeoutCounts, source);
          incrementRecord(result.timeoutLeaders, source);
        }
        if (warning.startsWith('source_circuit_open:')) {
          const source = warning.split(':')[1] ?? warning;
          incrementRecord(result.circuitOpenCounts, source);
          incrementRecord(result.timeoutLeaders, `${source}:circuit_open`);
        }
      }
    }
    if (best) {
      for (const flag of best.riskFlags ?? []) {
        if (HARD_BLOCKERS.has(String(flag))) incrementRecord(result.hardBlockers, String(flag));
      }
      if (best.formatStatus === 'mismatch') incrementRecord(result.hardBlockers, 'format_mismatch');
      if (best.languageStatus === 'english' || best.languageStatus === 'source_copy') {
        incrementRecord(result.hardBlockers, best.languageStatus);
      }
    }
  }
  return result;
}

function countMatchingIds(ids: number[], source: Set<number>): number {
  return ids.filter((id) => source.has(id)).length;
}

function reconcileWindowSummaries(state: RunState, rowsById: Map<number, RunRow>): WindowSummary[] {
  const completedIds = new Set(state.evaluationCompletedIds);
  const failedIds = new Set(state.evaluationFailedIds.filter((id) => !completedIds.has(id)));

  return state.windows.map((window) => {
    const windowRows = window.evaluateIds.flatMap((id) => {
      const row = rowsById.get(id);
      return row ? [row] : [];
    });
    const quality = collectWindowQuality(windowRows);
    return {
      ...window,
      evaluationCompletedCount: countMatchingIds(window.evaluateIds, completedIds),
      evaluationFailedCount: countMatchingIds(window.evaluateIds, failedIds),
      scoredCount: quality.scoredCount,
      notScoredCount: quality.notScoredCount,
      timeoutLeaders: quality.timeoutLeaders,
      rawTimeoutCounts: quality.rawTimeoutCounts,
      circuitOpenCounts: quality.circuitOpenCounts,
      hardBlockers: quality.hardBlockers,
    };
  });
}

async function finishWindow(state: RunState, window: InFlightWindow, evaluationJobs: OpsJobRow[]): Promise<void> {
  const coverage = terminalCoverage(evaluationJobs, window.evaluateIds);
  state.evaluationCompletedIds = [...new Set([...state.evaluationCompletedIds, ...coverage.completedIds])];
  const newlyCompleted = new Set(coverage.completedIds);
  state.evaluationFailedIds = [
    ...new Set([
      ...state.evaluationFailedIds.filter((id) => !newlyCompleted.has(id)),
      ...coverage.failedIds,
    ]),
  ];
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
    summary.rawTimeoutCounts = quality.rawTimeoutCounts;
    summary.circuitOpenCounts = quality.circuitOpenCounts;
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

function topLines(record: Record<string, number>, limit = 12): string[] {
  const entries = Object.entries(record).sort((left, right) => right[1] - left[1]).slice(0, limit);
  return entries.length ? entries.map(([key, value]) => `- ${key}: ${value}`) : ['- none'];
}

async function buildDictionaryVectorHealth(
  rawTimeoutCounts: Record<string, number>,
  circuitOpenCounts: Record<string, number>
): Promise<DictionaryVectorHealth> {
  const rawTimeouts = rawTimeoutCounts.dictionary_vector_lexical ?? 0;
  const circuitOpens = circuitOpenCounts.dictionary_vector_lexical ?? 0;
  const totalEvents = rawTimeouts + circuitOpens;
  const circuitOpenShare = totalEvents > 0 ? Math.round((circuitOpens / totalEvents) * 1000) / 10 : null;

  try {
    const [indexStatus, operationalStatus] = await Promise.all([
      getDictionaryReferenceIndexStatus(),
      getDictionaryReferenceIndexOperationalStatus(),
    ]);
    const currentRunStatus = operationalStatus.currentRun?.status ?? null;
    const activeJobs = operationalStatus.resetAvailability.activeJobs;
    const queuedJobs = operationalStatus.resetAvailability.queuedJobs;
    const staleQueuedRunRecord = Boolean(
      currentRunStatus &&
      ['queued', 'running', 'stopping'].includes(currentRunStatus) &&
      activeJobs === 0 &&
      queuedJobs === 0
    );
    return {
      indexedSources: indexStatus.indexedSources,
      dictionaryRows: indexStatus.dictionaryRows,
      coveragePercent: indexStatus.coveragePercent,
      embeddingModel: indexStatus.embeddingModel,
      currentRunStatus,
      currentRunDisplay: staleQueuedRunRecord ? `${currentRunStatus} (stale record; no active queue job)` : currentRunStatus ?? 'none',
      staleQueuedRunRecord,
      activeJobs,
      queuedJobs,
      rawTimeouts,
      circuitOpens,
      circuitOpenShare,
      interpretation: rawTimeouts > 0
        ? 'Dictionary vector had fresh timeout failures in this run; inspect Ollama/embed load before expanding batch size.'
        : circuitOpens > 0
          ? 'Dictionary vector circuit skipped repeated optional waits after earlier timeouts; this is circuit protection, not fresh failure.'
          : 'No dictionary vector timeout events were observed in queued evaluation evidence.',
      error: null,
    };
  } catch (error) {
    return {
      indexedSources: null,
      dictionaryRows: null,
      coveragePercent: null,
      embeddingModel: null,
      currentRunStatus: null,
      currentRunDisplay: 'unknown',
      staleQueuedRunRecord: false,
      activeJobs: null,
      queuedJobs: null,
      rawTimeouts,
      circuitOpens,
      circuitOpenShare,
      interpretation: 'Dictionary vector health could not be read; use Prompt Settings reindex diagnostics.',
      error: getErrorMessage(error),
    };
  }
}

async function buildReportModel(state: RunState) {
  const rows = await loadRowsByIds(state.queuedEvaluationIds);
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  const quality = collectWindowQuality(rows);
  const rawTimeoutCounts = { ...quality.rawTimeoutCounts };
  const circuitOpenCounts = { ...quality.circuitOpenCounts };
  const timeoutLeaders = { ...rawTimeoutCounts };
  const hardBlockers = { ...quality.hardBlockers };
  const dictionaryVectorHealth = await buildDictionaryVectorHealth(rawTimeoutCounts, circuitOpenCounts);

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
    rawTimeoutCounts,
    circuitOpenCounts,
    dictionaryVectorHealth,
    modelAvailability: state.lastModelAvailability,
    hardBlockers,
    windows: reconcileWindowSummaries(state, rowsById),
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
    `Model preflight: ${report.modelAvailability?.ok ? 'ok' : report.modelAvailability ? 'failed' : 'not checked'}`,
    '',
    '## Buckets',
    '',
    ...topLines(report.buckets),
    '',
    '## Raw Timeout Counts',
    '',
    ...topLines(report.rawTimeoutCounts),
    '',
    '## Circuit Open Counts',
    '',
    ...topLines(report.circuitOpenCounts),
    '',
    '## Dictionary Vector Health',
    '',
    `- indexed sources: ${report.dictionaryVectorHealth.indexedSources?.toLocaleString() ?? 'unknown'} / ${report.dictionaryVectorHealth.dictionaryRows?.toLocaleString() ?? 'unknown'}`,
    `- coverage: ${report.dictionaryVectorHealth.coveragePercent !== null ? `${report.dictionaryVectorHealth.coveragePercent.toFixed(2)}%` : 'unknown'}`,
    `- embedding model: ${report.dictionaryVectorHealth.embeddingModel ?? 'unknown'}`,
    `- current reindex run: ${report.dictionaryVectorHealth.currentRunDisplay}`,
    `- stale queued run record: ${report.dictionaryVectorHealth.staleQueuedRunRecord ? 'yes' : 'no'}`,
    `- queue: active ${report.dictionaryVectorHealth.activeJobs ?? 'unknown'}, queued ${report.dictionaryVectorHealth.queuedJobs ?? 'unknown'}`,
    `- dictionary_vector_lexical raw timeouts: ${report.dictionaryVectorHealth.rawTimeouts}`,
    `- dictionary_vector_lexical circuit opens: ${report.dictionaryVectorHealth.circuitOpens}`,
    `- circuit-open share: ${report.dictionaryVectorHealth.circuitOpenShare !== null ? `${report.dictionaryVectorHealth.circuitOpenShare.toFixed(1)}%` : 'n/a'}`,
    `- interpretation: ${report.dictionaryVectorHealth.interpretation}`,
    ...(report.dictionaryVectorHealth.error ? [`- health read error: ${report.dictionaryVectorHealth.error}`] : []),
    '',
    '## Model Availability',
    '',
    ...(report.modelAvailability
      ? [
          `- checked: ${report.modelAvailability.checkedAt}`,
          `- base URL: ${report.modelAvailability.baseUrl ?? 'unavailable'}`,
          `- required: ${report.modelAvailability.requiredModels.join(', ') || 'none'}`,
          `- missing: ${report.modelAvailability.missingModels.join(', ') || 'none'}`,
          `- available: ${report.modelAvailability.availableModels.join(', ') || 'none'}`,
          ...(report.modelAvailability.error ? [`- error: ${report.modelAvailability.error}`] : []),
        ]
      : ['- not checked']),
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
  if (args.clearStop && state.stopReason) {
    console.log(`[quality-translate-eval] clearing previous stop reason before resume: ${state.stopReason}`);
    state.stopReason = null;
  }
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

  if (args.retryFailed && !state.stopReason && !state.inFlightWindow) {
    await queueFailedRetryWindow(args, state);
    if (args.poll && state.inFlightWindow) {
      await pollInFlight(args, state);
      await writeReports(state);
    }
    await writeReports(state);
    console.log(`[quality-translate-eval] state=${statePath(state.runId)}`);
    console.log(`[quality-translate-eval] report=${state.reportPath}`);
    console.log(`[quality-translate-eval] json=${state.jsonReportPath}`);
    if (state.stopReason) {
      console.log(`[quality-translate-eval] stopped: ${state.stopReason}`);
    }
    return;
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
