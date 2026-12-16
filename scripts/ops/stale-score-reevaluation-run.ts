import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../../db';
import { translations } from '../../db/schema';
import { buildEvaluationPromptHash, EVALUATION_VERSION, isCandidateScoreStale, type EvaluationFreshnessContext } from '../../lib/evaluation-metadata';
import { loadLocalEnvFile } from '../../lib/load-local-env';
import { getConfiguredEvaluationChatModelName } from '../../services/ollama.service';
import { getActivePrompts } from '../../services/prompt.service';
import { listOpsJobs, type OpsJobRow, type OpsJobStatus } from '../../services/ops.service';
import type { CandidateScore, TranslationStatus } from '../../types';

type EvaluationMode = 'quality' | 'balanced' | 'latency' | 'deep';
type StatusFilter = 'approved' | 'needs_review' | 'all';
type ManualReviewCategory =
  | 'proper_name_ok'
  | 'acceptable_stylized_text'
  | 'needs_ai_translate'
  | 'needs_deep_evaluate'
  | 'format_or_glossary_fix'
  | 'bad_candidate_score_risk';

type RunArgs = {
  baseUrl: string;
  runId: string | null;
  resume: string | null;
  limit: number | null;
  status: StatusFilter;
  windowSize: number;
  chunkSize: number;
  rowTimeoutMs: number;
  evaluationMode: EvaluationMode;
  poll: boolean;
  stopAfterWindow: boolean;
  timeoutMs: number;
  intervalMs: number;
  reportPath: string | null;
  jsonReportPath: string | null;
  legacyGemmaLatestOnly: boolean;
};

type SelectedRow = {
  id: number;
  status: string;
  staleScoreCount: number;
  notScoredCount: number;
  legacyGemmaLatestEvidence: boolean;
  sourcePreview: string;
};

type RunState = {
  runId: string;
  createdAt: string;
  updatedAt: string;
  selectedRows: SelectedRow[];
  nextIndex: number;
  queuedIds: number[];
  completedIds: number[];
  failedIds: number[];
  inFlightIds: number[];
  inFlightRunCircuitKey: string | null;
  windowSize: number;
  chunkSize: number;
  rowTimeoutMs: number;
  evaluationMode: EvaluationMode;
  status: StatusFilter;
  legacyGemmaLatestOnly: boolean;
  reportPath: string;
  jsonReportPath: string;
};

type TranslationScoreRow = {
  id: number;
  status: TranslationStatus;
  englishText: string;
  vietnameseText: string;
  candidateScores: CandidateScore[] | null;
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

const STATE_DIR = path.join('.omx', 'state', 'stale-score-runs');
const REPORT_DIR = path.join('.omx', 'reports');
const DEFAULT_WINDOW_SIZE = 25;
const DEFAULT_CHUNK_SIZE = 1;
const DEFAULT_ROW_TIMEOUT_MS = 180_000;
const TERMINAL_STATUSES = new Set<OpsJobStatus>(['completed', 'failed']);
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

function parseStatus(value: string | null): StatusFilter {
  if (value === 'approved' || value === 'needs_review' || value === 'all') return value;
  return 'all';
}

function parseEvaluationMode(value: string | null): EvaluationMode {
  if (value === 'quality' || value === 'balanced' || value === 'latency' || value === 'deep') return value;
  return 'quality';
}

export function parseArgs(argv = process.argv.slice(2)): RunArgs {
  return {
    baseUrl: (readValue(argv, '--base-url') ?? process.env.SIMS4_HUB_URL ?? 'http://localhost:3000').replace(/\/+$/, ''),
    runId: readValue(argv, '--run-id'),
    resume: readValue(argv, '--resume'),
    limit: readNumber(argv, '--limit'),
    status: parseStatus(readValue(argv, '--status')),
    windowSize: Math.max(1, Math.min(100, readNumber(argv, '--window-size') ?? DEFAULT_WINDOW_SIZE)),
    chunkSize: Math.max(1, Math.min(100, readNumber(argv, '--chunk-size') ?? DEFAULT_CHUNK_SIZE)),
    rowTimeoutMs: Math.max(10_000, Math.min(10 * 60_000, readNumber(argv, '--row-timeout-ms') ?? DEFAULT_ROW_TIMEOUT_MS)),
    evaluationMode: parseEvaluationMode(readValue(argv, '--evaluation-mode')),
    poll: argv.includes('--poll'),
    stopAfterWindow: argv.includes('--stop-after-window'),
    timeoutMs: Math.max(10_000, Math.min(24 * 60 * 60_000, readNumber(argv, '--timeout-ms') ?? 12 * 60 * 60_000)),
    intervalMs: Math.max(1000, Math.min(60_000, readNumber(argv, '--interval-ms') ?? 5000)),
    reportPath: readValue(argv, '--report'),
    jsonReportPath: readValue(argv, '--json-report'),
    legacyGemmaLatestOnly: argv.includes('--legacy-gemma-latest-only'),
  };
}

function statePath(runId: string): string {
  return path.join(STATE_DIR, `${runId}.json`);
}

function defaultReportPath(runId: string): string {
  return path.join(REPORT_DIR, `stale-score-run-${runId}.md`);
}

function defaultJsonReportPath(runId: string): string {
  return path.join(REPORT_DIR, `stale-score-run-${runId}.json`);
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

async function buildFreshnessContext(): Promise<EvaluationFreshnessContext> {
  const prompts = await getActivePrompts();
  return {
    evaluationVersion: EVALUATION_VERSION,
    promptHash: buildEvaluationPromptHash(prompts.evaluationPrompt),
    modelName: getConfiguredEvaluationChatModelName(),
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
  if (typeof score.score === 'number' && Number.isFinite(score.score)) return score.score <= 10 ? score.score * 10 : score.score;
  return null;
}

function isNotScored(score: CandidateScore): boolean {
  const rawScore = scorePercent({ ...score, scoreStatus: 'scored' });
  return score.scoreStatus === 'not_scored' ||
    (Boolean(score.llmFallbackReason || score.qualityFallbackReason) && rawScore !== null && rawScore <= 1);
}

function isFreshScoredCandidate(score: CandidateScore, freshness: EvaluationFreshnessContext): boolean {
  return !isNotScored(score) && !isCandidateScoreStale(score, freshness);
}

function hasLegacyGemmaLatestEvidence(scores: CandidateScore[]): boolean {
  return scores.some((score) => {
    if (score.modelName === 'gemma4:latest') return true;
    const text = [
      score.reasoning,
      score.llmFallbackReason,
      score.qualityFallbackReason,
      score.autoApproveBlockedReason,
      ...(score.operationalWarnings ?? []),
      ...(score.evidenceWarnings ?? []),
      ...(score.qualityWarnings ?? []),
    ].filter(Boolean).join('\n');
    return /gemma4:latest/i.test(text);
  });
}

function compactPreview(value: string, max = 140): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized.length <= max ? normalized : `${normalized.slice(0, max - 1)}...`;
}

function bestScored(scores: CandidateScore[]): CandidateScore | null {
  return [...scores]
    .filter((score) => !isNotScored(score))
    .sort((left, right) => (scorePercent(right) ?? -1) - (scorePercent(left) ?? -1))[0] ?? null;
}

function normalizedText(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi');
}

function selectReviewScore(row: TranslationScoreRow, scores: CandidateScore[]): CandidateScore | null {
  if (row.status === 'approved') {
    const approvedText = normalizedText(row.vietnameseText);
    const approvedScore = scores.find((score) => normalizedText(score.text) === approvedText);
    if (approvedScore) return isNotScored(approvedScore) ? null : approvedScore;
  }
  return bestScored(scores);
}

function hasHardBlocker(score: CandidateScore): boolean {
  if ((score.riskFlags ?? []).some((flag) => HARD_BLOCKERS.has(flag))) return true;
  if (score.formatStatus === 'mismatch') return true;
  return score.languageStatus === 'english' || score.languageStatus === 'source_copy';
}

function hasVietnameseSignal(text: string): boolean {
  return /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i.test(text);
}

function isLocalizedSimsFamilyName(source: string, target: string): boolean {
  const sourceMatch = /^the\s+(.+?)\s+family$/i.exec(source.trim());
  if (!sourceMatch) return false;
  const familyName = sourceMatch[1]?.trim();
  if (!familyName) return false;
  return target.trim().toLocaleLowerCase('vi').startsWith('gia đình ') &&
    target.toLocaleLowerCase('vi').includes(familyName.toLocaleLowerCase('vi'));
}

function isPreservedUiGlyph(source: string, target: string): boolean {
  const normalizedSource = source.trim();
  const normalizedTarget = target.trim();
  if (!normalizedSource || normalizedSource !== normalizedTarget || normalizedSource.length > 12) return false;
  if (/[A-Za-z0-9]/.test(normalizedSource)) return false;
  return /^[\p{P}\p{S}\s]+$/u.test(normalizedSource);
}

function classifyManualReview(row: TranslationScoreRow, score: CandidateScore | null): ManualReviewCategory {
  const source = row.englishText.trim();
  const target = score?.text.trim() || row.vietnameseText.trim();
  if (isPreservedUiGlyph(source, target)) return 'acceptable_stylized_text';
  if (isLocalizedSimsFamilyName(source, target)) return 'proper_name_ok';
  if (!score) return target ? 'needs_deep_evaluate' : 'needs_ai_translate';
  // @ts-expect-error refactor-baseline(W0-03): legacy risk flag not in EvaluationRiskFlag; stored rows may still carry it, so dropping the check would change the category.
  if (score.formatStatus === 'mismatch' || (score.riskFlags ?? []).includes('glossary_locked_missing')) {
    return 'format_or_glossary_fix';
  }
  if ((score.riskFlags ?? []).includes('grounding_hallucination')) {
    return 'needs_deep_evaluate';
  }
  if ((score.riskFlags ?? []).some((flag) => flag === 'source_copy' || flag === 'english_dominant' || flag === 'mixed_language')) {
    const shortOrNameLike = source.length <= 80 && /^[\p{L}\p{N}\s™&'".:#[\]\-~!]+$/u.test(source);
    if (shortOrNameLike && target && !hasVietnameseSignal(target)) return 'proper_name_ok';
    if (!hasVietnameseSignal(target) && source.length > 80) return 'needs_ai_translate';
  }
  const percent = scorePercent(score) ?? 0;
  if (percent >= 75 && hasHardBlocker(score)) return 'bad_candidate_score_risk';
  return percent < 75 ? 'needs_ai_translate' : 'needs_deep_evaluate';
}

async function selectRows(args: RunArgs, freshness: EvaluationFreshnessContext): Promise<SelectedRow[]> {
  const clauses = [
    sql`${translations.candidateScores} is not null`,
    sql`jsonb_typeof(${translations.candidateScores}) = 'array'`,
    sql`jsonb_array_length(${translations.candidateScores}) > 0`,
  ];
  if (args.status !== 'all') {
    clauses.push(eq(translations.status, args.status));
  }
  if (args.legacyGemmaLatestOnly) {
    clauses.push(sql`${translations.candidateScores}::text ilike '%gemma4:latest%'`);
  }

  const rows = await db
    .select({
      id: translations.id,
      status: translations.status,
      englishText: translations.englishText,
      candidateScores: translations.candidateScores,
    })
    .from(translations)
    .where(and(...clauses))
    .orderBy(asc(translations.id));

  const selected: SelectedRow[] = [];
  for (const row of rows) {
    const scores = normalizeCandidateScores(row.candidateScores);
    const staleScores = scores.filter((score) => isCandidateScoreStale(score, freshness));
    const hasFreshScoredCandidate = scores.some((score) => isFreshScoredCandidate(score, freshness));
    const legacyGemmaLatestEvidence = hasLegacyGemmaLatestEvidence(scores);
    if (hasFreshScoredCandidate) continue;
    if (staleScores.length === 0) continue;
    if (args.legacyGemmaLatestOnly && !legacyGemmaLatestEvidence) continue;
    selected.push({
      id: row.id,
      status: row.status,
      staleScoreCount: staleScores.length,
      notScoredCount: scores.filter(isNotScored).length,
      legacyGemmaLatestEvidence,
      sourcePreview: compactPreview(row.englishText),
    });
    if (args.limit !== null && selected.length >= args.limit) break;
  }
  return selected;
}

async function loadRows(ids: number[]): Promise<TranslationScoreRow[]> {
  if (ids.length === 0) return [];
  const rows = await db
    .select({
      id: translations.id,
      status: translations.status,
      englishText: translations.englishText,
      vietnameseText: translations.vietnameseText,
      candidateScores: translations.candidateScores,
    })
    .from(translations)
    .where(inArray(translations.id, ids));
  const byId = new Map(rows.map((row) => [row.id, { ...row, candidateScores: normalizeCandidateScores(row.candidateScores) }]));
  return ids.flatMap((id) => {
    const row = byId.get(id);
    return row ? [row] : [];
  });
}

async function createState(args: RunArgs, freshness: EvaluationFreshnessContext): Promise<RunState> {
  const runId = args.runId ?? `stale-score-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  return {
    runId,
    createdAt: now,
    updatedAt: now,
    selectedRows: await selectRows(args, freshness),
    nextIndex: 0,
    queuedIds: [],
    completedIds: [],
    failedIds: [],
    inFlightIds: [],
    inFlightRunCircuitKey: null,
    windowSize: args.windowSize,
    chunkSize: args.chunkSize,
    rowTimeoutMs: args.rowTimeoutMs,
    evaluationMode: args.evaluationMode,
    status: args.status,
    legacyGemmaLatestOnly: args.legacyGemmaLatestOnly,
    reportPath: args.reportPath ?? defaultReportPath(runId),
    jsonReportPath: args.jsonReportPath ?? defaultJsonReportPath(runId),
  };
}

async function loadState(runId: string): Promise<RunState> {
  return JSON.parse(await readFile(statePath(runId), 'utf8')) as RunState;
}

async function saveState(state: RunState): Promise<void> {
  await mkdir(STATE_DIR, { recursive: true });
  state.updatedAt = new Date().toISOString();
  await writeFile(statePath(state.runId), `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

function getJobRunCircuitKey(job: OpsJobRow): string | null {
  if (!job.data || typeof job.data !== 'object' || Array.isArray(job.data)) return null;
  const value = (job.data as { runCircuitKey?: unknown }).runCircuitKey;
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

function intersects(job: OpsJobRow, ids: Set<number>): boolean {
  return (job.translationIds ?? []).some((id) => ids.has(id));
}

async function listWindowJobs(ids: number[], runCircuitKey: string | null): Promise<OpsJobRow[]> {
  const idSet = new Set(ids);
  const statuses: OpsJobStatus[] = ['active', 'waiting', 'delayed', 'completed', 'failed'];
  const batches = await Promise.all(
    statuses.map((status) => listOpsJobs({ kind: 'evaluation', status, limit: 1000 }))
  );
  return batches.flatMap((batch) => batch.jobs).filter((job) => {
    if (!intersects(job, idSet)) return false;
    return !runCircuitKey || getJobRunCircuitKey(job) === runCircuitKey;
  });
}

async function queueNextWindow(args: RunArgs, state: RunState): Promise<void> {
  if (state.inFlightIds.length > 0) {
    console.log(`[stale-score-run] Existing in-flight window has ${state.inFlightIds.length} row(s); poll/resume before queueing another.`);
    return;
  }
  const ids = state.selectedRows.slice(state.nextIndex, state.nextIndex + state.windowSize).map((row) => row.id);
  if (ids.length === 0) {
    console.log('[stale-score-run] No remaining stale-score rows to queue.');
    return;
  }
  const runCircuitKey = `${state.runId}:window-${Math.floor(state.nextIndex / state.windowSize) + 1}`;
  const response = await apiPost<EvaluationQueueResponse>(args, '/api/workspace/evaluate', {
    translationIds: ids,
    autoApprove: false,
    forceApprove: false,
    chunkSize: state.chunkSize,
    rowTimeoutMs: state.rowTimeoutMs,
    evaluationMode: state.evaluationMode,
    runCircuitKey,
  });
  state.queuedIds = [...new Set([...state.queuedIds, ...ids])];
  state.inFlightIds = ids;
  state.inFlightRunCircuitKey = runCircuitKey;
  state.nextIndex += ids.length;
  await saveState(state);
  console.log(
    `[stale-score-run] queued window ids=${ids.join(',')} requested=${response.requestedCount} ` +
      `eligible=${response.eligibleCount} queued=${response.queuedCount} skipped=${response.skippedCount} ` +
      `cleared=${response.clearedEvaluationCount} runCircuitKey=${runCircuitKey}`
  );
}

async function pollWindow(args: RunArgs, state: RunState): Promise<void> {
  if (state.inFlightIds.length === 0) return;
  const targetIds = new Set(state.inFlightIds);
  const startedAt = Date.now();
  let lastLoggedTerminalCount = -1;
  let lastLoggedAt = 0;
  while (true) {
    const jobs = await listWindowJobs(state.inFlightIds, state.inFlightRunCircuitKey);
    const terminalById = new Map<number, OpsJobStatus>();
    for (const job of jobs) {
      if (!TERMINAL_STATUSES.has(job.status as OpsJobStatus)) continue;
      for (const id of job.translationIds ?? []) {
        if (targetIds.has(id)) terminalById.set(id, job.status as OpsJobStatus);
      }
    }
    const terminalCount = [...targetIds].filter((id) => terminalById.has(id)).length;
    const now = Date.now();
    if (terminalCount !== lastLoggedTerminalCount || now - lastLoggedAt > 60_000) {
      console.log(
        `[stale-score-run] window ${terminalCount}/${targetIds.size} terminal; ` +
          `queue jobs matched=${jobs.length}${state.inFlightRunCircuitKey ? ` runCircuitKey=${state.inFlightRunCircuitKey}` : ''}`
      );
      lastLoggedTerminalCount = terminalCount;
      lastLoggedAt = now;
    }
    if (terminalCount >= targetIds.size) {
      const completed = [...targetIds].filter((id) => terminalById.get(id) === 'completed');
      const failed = [...targetIds].filter((id) => terminalById.get(id) === 'failed');
      state.completedIds = [...new Set([...state.completedIds, ...completed])];
      state.failedIds = [...new Set([...state.failedIds, ...failed])];
      state.inFlightIds = [];
      state.inFlightRunCircuitKey = null;
      await saveState(state);
      return;
    }
    if (Date.now() - startedAt > args.timeoutMs) {
      throw new Error(`Timed out waiting for stale-score window after ${args.timeoutMs}ms.`);
    }
    await new Promise((resolve) => setTimeout(resolve, args.intervalMs));
  }
}

async function reconcileInterruptedInFlightWindow(state: RunState): Promise<boolean> {
  if (state.inFlightIds.length === 0) return false;

  const targetIds = new Set(state.inFlightIds);
  const jobs = await listWindowJobs(state.inFlightIds, state.inFlightRunCircuitKey);
  const nonTerminalJobs = jobs.filter((job) => !TERMINAL_STATUSES.has(job.status as OpsJobStatus));
  if (nonTerminalJobs.length > 0) {
    return false;
  }

  const failedIds = new Set<number>();
  const terminalIds = new Set<number>();
  for (const job of jobs) {
    if (!TERMINAL_STATUSES.has(job.status as OpsJobStatus)) continue;
    for (const id of job.translationIds ?? []) {
      if (!targetIds.has(id)) continue;
      terminalIds.add(id);
      if (job.status === 'failed') failedIds.add(id);
    }
  }

  const completed = [...targetIds].filter((id) => !failedIds.has(id));
  const failed = [...failedIds];
  state.completedIds = [...new Set([...state.completedIds, ...completed])];
  state.failedIds = [...new Set([...state.failedIds, ...failed])];
  state.inFlightIds = [];
  state.inFlightRunCircuitKey = null;
  await saveState(state);
  const missingTerminalCount = [...targetIds].filter((id) => !terminalIds.has(id)).length;
  console.log(
    `[stale-score-run] finalized stale in-flight rows after interrupted run; ` +
      `completed=${completed.length} failed=${failed.length} missingTerminalJobs=${missingTerminalCount}`
  );
  return true;
}

function countRecord(values: string[]): Record<string, number> {
  return values.reduce<Record<string, number>>((acc, value) => {
    acc[value] = (acc[value] ?? 0) + 1;
    return acc;
  }, {});
}

function topLines(record: Record<string, number>, limit = 12): string[] {
  const entries = Object.entries(record).sort((left, right) => right[1] - left[1]).slice(0, limit);
  return entries.length ? entries.map(([key, value]) => `- ${key}: ${value}`) : ['- none'];
}

async function buildReport(state: RunState, freshness: EvaluationFreshnessContext) {
  const rows = await loadRows(state.queuedIds);
  const selectedById = new Map(state.selectedRows.map((row) => [row.id, row]));
  const staleRowsAfter: number[] = [];
  const notScoredRows: number[] = [];
  const legacyGemmaLatestRows: number[] = [];
  const timeoutWarnings: string[] = [];
  const hardBlockers: string[] = [];
  const manualReviewRows: Array<{
    id: number;
    status: string;
    category: ManualReviewCategory;
    reason: string;
    scorePercent: number | null;
    sourcePreview: string;
  }> = [];

  for (const row of rows) {
    const scores = normalizeCandidateScores(row.candidateScores);
    const hasFreshScoredCandidate = scores.some((score) => isFreshScoredCandidate(score, freshness));
    if (!hasFreshScoredCandidate) staleRowsAfter.push(row.id);
    if (scores.some(isNotScored)) notScoredRows.push(row.id);
    if (hasLegacyGemmaLatestEvidence(scores)) legacyGemmaLatestRows.push(row.id);
    for (const score of scores) {
      timeoutWarnings.push(
        ...(score.operationalWarnings ?? []).filter((warning) => warning.startsWith('source_timeout:') || warning.startsWith('source_circuit_open:')),
        ...(score.evidenceWarnings ?? []).filter((warning) => warning.startsWith('source_timeout:') || warning.startsWith('source_circuit_open:'))
      );
      if (score.formatStatus === 'mismatch') hardBlockers.push('format_mismatch');
      if (score.languageStatus === 'english' || score.languageStatus === 'source_copy') hardBlockers.push(score.languageStatus);
      for (const flag of score.riskFlags ?? []) {
        if (HARD_BLOCKERS.has(flag)) hardBlockers.push(flag);
      }
    }
    const best = selectReviewScore(row, scores);
    const bestScore = best ? scorePercent(best) : null;
    if (!best || (bestScore ?? 0) < 75 || hasHardBlocker(best)) {
      manualReviewRows.push({
        id: row.id,
        status: row.status,
        category: classifyManualReview(row, best),
        reason: !best ? 'not_scored_or_no_score' : hasHardBlocker(best) ? 'hard_blocker' : `score_${Math.round(bestScore ?? 0)}`,
        scorePercent: bestScore,
        sourcePreview: compactPreview(row.englishText),
      });
    }
  }

  return {
    runId: state.runId,
    generatedAt: new Date().toISOString(),
    createdAt: state.createdAt,
    updatedAt: state.updatedAt,
    status: state.status,
    legacyGemmaLatestOnly: state.legacyGemmaLatestOnly,
    selectedCount: state.selectedRows.length,
    queuedCount: state.queuedIds.length,
    completedCount: state.completedIds.length,
    failedCount: state.failedIds.length,
    inFlightCount: state.inFlightIds.length,
    nextIndex: state.nextIndex,
    evaluationMode: state.evaluationMode,
    staleRowsAfterCount: staleRowsAfter.length,
    notScoredRowsCount: new Set(notScoredRows).size,
    legacyGemmaLatestRowsAfterCount: new Set(legacyGemmaLatestRows).size,
    selectedStaleScoreCount: state.selectedRows.reduce((sum, row) => sum + row.staleScoreCount, 0),
    selectedLegacyGemmaLatestRows: state.selectedRows.filter((row) => row.legacyGemmaLatestEvidence).length,
    timeoutLeaders: countRecord(timeoutWarnings.map((warning) => warning.split(':').slice(0, 2).join(':'))),
    hardBlockers: countRecord(hardBlockers),
    manualReviewCategoryCounts: countRecord(manualReviewRows.map((row) => row.category)),
    manualReviewRows: manualReviewRows.slice(0, 100),
    staleRowsAfter: staleRowsAfter.slice(0, 200),
    notScoredRows: [...new Set(notScoredRows)].slice(0, 200),
    legacyGemmaLatestRowsAfter: [...new Set(legacyGemmaLatestRows)].slice(0, 200),
    selectedRows: state.selectedRows.slice(0, 200).map((row) => ({
      ...row,
      queued: state.queuedIds.includes(row.id),
      completed: state.completedIds.includes(row.id),
      failed: state.failedIds.includes(row.id),
      currentStaleAfterRun: staleRowsAfter.includes(row.id),
      currentNotScoredAfterRun: notScoredRows.includes(row.id),
      previouslySelected: selectedById.has(row.id),
    })),
  };
}

async function writeReports(state: RunState, freshness: EvaluationFreshnessContext): Promise<void> {
  const report = await buildReport(state, freshness);
  await mkdir(path.dirname(state.reportPath), { recursive: true });
  await mkdir(path.dirname(state.jsonReportPath), { recursive: true });
  const lines = [
    '# Stale Score Re-Evaluation Run',
    '',
    `Run ID: ${report.runId}`,
    `Generated: ${report.generatedAt}`,
    `Status filter: ${report.status}`,
    `Legacy gemma4:latest only: ${report.legacyGemmaLatestOnly ? 'yes' : 'no'}`,
    `Selected rows: ${report.selectedCount}`,
    `Selected stale scores: ${report.selectedStaleScoreCount}`,
    `Queued rows: ${report.queuedCount}`,
    `Completed rows: ${report.completedCount}`,
    `Failed rows: ${report.failedCount}`,
    `In-flight rows: ${report.inFlightCount}`,
    `Next index: ${report.nextIndex}`,
    `Mode: ${report.evaluationMode}`,
    '',
    '## Current Score State For Queued Rows',
    '',
    `- rows still lacking fresh scored candidate: ${report.staleRowsAfterCount}`,
    `- not-scored rows: ${report.notScoredRowsCount}`,
    `- legacy gemma4:latest rows: ${report.legacyGemmaLatestRowsAfterCount}`,
    '',
    '## Timeout Leaders',
    '',
    ...topLines(report.timeoutLeaders),
    '',
    '## Hard Blockers',
    '',
    ...topLines(report.hardBlockers),
    '',
    '## Manual Review Categories',
    '',
    ...topLines(report.manualReviewCategoryCounts),
    '',
    '## Rows Needing Manual Review',
    '',
    ...(report.manualReviewRows.length
      ? report.manualReviewRows.map((row) => `- #${row.id} [${row.status}] ${row.category} ${row.reason}${row.scorePercent === null ? '' : ` score=${Math.round(row.scorePercent)}`}: ${row.sourcePreview}`)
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
  const freshness = await buildFreshnessContext();
  const state = args.resume ? await loadState(args.resume) : await createState(args, freshness);
  await saveState(state);

  if (state.inFlightIds.length > 0) {
    await reconcileInterruptedInFlightWindow(state);
  }

  if (state.inFlightIds.length > 0 && args.poll) {
    await pollWindow(args, state);
  }

  while (state.nextIndex < state.selectedRows.length && state.inFlightIds.length === 0) {
    await queueNextWindow(args, state);
    if (args.poll) {
      await pollWindow(args, state);
    }
    if (args.stopAfterWindow || !args.poll) break;
  }

  await writeReports(state, freshness);
  console.log(`[stale-score-run] state=${statePath(state.runId)}`);
  console.log(`[stale-score-run] report=${state.reportPath}`);
  console.log(`[stale-score-run] json=${state.jsonReportPath}`);
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/ops/stale-score-reevaluation-run.ts')) {
  main().then(() => {
    process.exit(0);
  }).catch((error) => {
    console.error('[stale-score-run] failed', error);
    process.exit(1);
  });
}
