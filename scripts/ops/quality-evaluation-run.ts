import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { and, asc, eq, gt, inArray, like } from 'drizzle-orm';
import { db } from '../../db';
import { translations } from '../../db/schema';
import { loadLocalEnvFile } from '../../lib/load-local-env';
import { listOpsJobs, type OpsJobRow, type OpsJobStatus } from '../../services/ops.service';
import type { CandidateScore } from '../../types';

type EvaluationMode = 'quality' | 'balanced' | 'latency' | 'deep';
type SelectionMode = 'approved' | 'needs-review' | 'ids' | 'filter-json';

type QualityRunArgs = {
  baseUrl: string;
  runId: string | null;
  resume: string | null;
  selection: SelectionMode;
  ids: number[];
  filterJson: string | null;
  limit: number | null;
  startAfterId: number | null;
  windowSize: number;
  chunkSize: number;
  rowTimeoutMs: number;
  evaluationMode: EvaluationMode;
  poll: boolean;
  stopAfterWindow: boolean;
  timeoutMs: number;
  intervalMs: number;
  reportPath: string | null;
};

type QualityRunState = {
  runId: string;
  selection: SelectionMode;
  filterJson: string | null;
  startAfterId: number | null;
  selectedIds: number[];
  queuedIds: number[];
  completedIds: number[];
  failedIds: number[];
  inFlightIds: number[];
  nextIndex: number;
  windowSize: number;
  chunkSize: number;
  rowTimeoutMs: number;
  evaluationMode: EvaluationMode;
  createdAt: string;
  updatedAt: string;
  lastWindowStartedAt: string | null;
  lastWindowFinishedAt: string | null;
  inFlightRunCircuitKey: string | null;
  reportPath: string | null;
};

type EvaluationQueueResponse = {
  requestedCount: number;
  eligibleCount: number;
  queuedCount: number;
  skippedCount: number;
  chunkCount: number;
  runCircuitKey?: string | null;
};

type QualityRunRow = {
  id: number;
  status: string;
  englishText: string;
  vietnameseText: string;
  candidateScores: CandidateScore[] | null;
};

const STATE_DIR = path.join('.omx', 'state', 'quality-eval-runs');
const REPORT_DIR = path.join('.omx', 'reports');
const DEFAULT_WINDOW_SIZE = 50;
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

function readIds(args: string[]): number[] {
  const raw = readValue(args, '--ids');
  if (!raw) return [];
  return raw
    .split(',')
    .map((value) => Number(value.trim()))
    .filter((value) => Number.isInteger(value) && value > 0);
}

function parseSelection(value: string | null, ids: number[]): SelectionMode {
  if (ids.length > 0) return 'ids';
  if (value === 'approved' || value === 'needs-review' || value === 'filter-json' || value === 'ids') return value;
  return 'needs-review';
}

function parseEvaluationMode(args: string[]): EvaluationMode {
  const raw = readValue(args, '--evaluation-mode');
  if (raw === 'balanced' || raw === 'latency' || raw === 'deep' || raw === 'quality') return raw;
  return 'quality';
}

export function parseArgs(argv = process.argv.slice(2)): QualityRunArgs {
  const ids = readIds(argv);
  const selection = parseSelection(readValue(argv, '--selection'), ids);
  return {
    baseUrl: (readValue(argv, '--base-url') ?? process.env.SIMS4_HUB_URL ?? 'http://localhost:3000').replace(/\/+$/, ''),
    runId: readValue(argv, '--run-id'),
    resume: readValue(argv, '--resume'),
    selection,
    ids,
    filterJson: readValue(argv, '--filter-json'),
    limit: readNumber(argv, '--limit'),
    startAfterId: readNumber(argv, '--start-after-id'),
    windowSize: Math.max(1, Math.min(100, readNumber(argv, '--window-size') ?? DEFAULT_WINDOW_SIZE)),
    chunkSize: Math.max(1, Math.min(100, readNumber(argv, '--chunk-size') ?? DEFAULT_CHUNK_SIZE)),
    rowTimeoutMs: Math.max(10_000, Math.min(10 * 60_000, readNumber(argv, '--row-timeout-ms') ?? DEFAULT_ROW_TIMEOUT_MS)),
    evaluationMode: parseEvaluationMode(argv),
    poll: argv.includes('--poll'),
    stopAfterWindow: argv.includes('--stop-after-window'),
    timeoutMs: Math.max(10_000, Math.min(24 * 60 * 60_000, readNumber(argv, '--timeout-ms') ?? 12 * 60 * 60_000)),
    intervalMs: Math.max(1000, Math.min(60_000, readNumber(argv, '--interval-ms') ?? 5000)),
    reportPath: readValue(argv, '--report'),
  };
}

function statePath(runId: string): string {
  return path.join(STATE_DIR, `${runId}.json`);
}

function defaultReportPath(runId: string): string {
  return path.join(REPORT_DIR, `quality-eval-run-${runId}.md`);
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

async function apiPost<T>(args: QualityRunArgs, pathname: string, body: unknown): Promise<T> {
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

function bestScored(scores: CandidateScore[]): CandidateScore | null {
  return [...scores]
    .filter((score) => !isNotScored(score))
    .sort((left, right) => (scorePercent(right) ?? -1) - (scorePercent(left) ?? -1))[0] ?? null;
}

function hasHardBlocker(score: CandidateScore): boolean {
  if ((score.riskFlags ?? []).some((flag) => HARD_BLOCKERS.has(flag))) return true;
  if (score.formatStatus === 'mismatch') return true;
  return score.languageStatus === 'english' || score.languageStatus === 'source_copy';
}

function increment(map: Map<string, number>, key: string) {
  map.set(key, (map.get(key) ?? 0) + 1);
}

function compactPreview(value: string, max = 120): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized.length <= max ? normalized : `${normalized.slice(0, max - 1)}...`;
}

function parseFilterJson(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

async function selectTranslationIds(args: QualityRunArgs): Promise<number[]> {
  if (args.ids.length > 0) return [...new Set(args.ids)];
  const filter = parseFilterJson(args.filterJson);
  const clauses = [];
  if (args.startAfterId !== null && args.startAfterId > 0) {
    clauses.push(gt(translations.id, args.startAfterId));
  }

  if (args.selection === 'approved') {
    clauses.push(eq(translations.status, 'approved'));
  } else if (args.selection === 'needs-review') {
    clauses.push(eq(translations.status, 'needs_review'));
  } else if (typeof filter.status === 'string') {
    clauses.push(eq(translations.status, filter.status as (typeof translations.$inferSelect)['status']));
  }

  if (typeof filter.sourceScopeKey === 'string') {
    clauses.push(eq(translations.sourceScopeKey, filter.sourceScopeKey));
  }
  if (typeof filter.search === 'string' && filter.search.trim()) {
    clauses.push(like(translations.englishText, `%${filter.search.trim()}%`));
  }

  const rows = await db
    .select({ id: translations.id })
    .from(translations)
    .where(clauses.length > 0 ? and(...clauses) : undefined)
    .orderBy(asc(translations.id))
    .limit(args.limit ?? 500);

  return rows.map((row) => row.id);
}

async function loadRunRows(ids: number[]): Promise<QualityRunRow[]> {
  if (ids.length === 0) return [];
  return db
    .select({
      id: translations.id,
      status: translations.status,
      englishText: translations.englishText,
      vietnameseText: translations.vietnameseText,
      candidateScores: translations.candidateScores,
    })
    .from(translations)
    .where(inArray(translations.id, ids));
}

async function loadState(runId: string): Promise<QualityRunState> {
  return JSON.parse(await readFile(statePath(runId), 'utf8')) as QualityRunState;
}

async function saveState(state: QualityRunState): Promise<void> {
  await mkdir(STATE_DIR, { recursive: true });
  state.updatedAt = new Date().toISOString();
  await writeFile(statePath(state.runId), `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

async function createState(args: QualityRunArgs): Promise<QualityRunState> {
  const runId = args.runId ?? `quality-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
  const selectedIds = await selectTranslationIds(args);
  const now = new Date().toISOString();
  return {
    runId,
    selection: args.selection,
    filterJson: args.filterJson,
    startAfterId: args.startAfterId,
    selectedIds,
    queuedIds: [],
    completedIds: [],
    failedIds: [],
    inFlightIds: [],
    nextIndex: 0,
    windowSize: args.windowSize,
    chunkSize: args.chunkSize,
    rowTimeoutMs: args.rowTimeoutMs,
    evaluationMode: args.evaluationMode,
    createdAt: now,
    updatedAt: now,
    lastWindowStartedAt: null,
    lastWindowFinishedAt: null,
    inFlightRunCircuitKey: null,
    reportPath: args.reportPath ?? defaultReportPath(runId),
  };
}

function intersects(job: OpsJobRow, ids: Set<number>): boolean {
  return (job.translationIds ?? []).some((id) => ids.has(id));
}

function getJobRunCircuitKey(job: OpsJobRow): string | null {
  if (!job.data || typeof job.data !== 'object' || Array.isArray(job.data)) return null;
  const value = (job.data as { runCircuitKey?: unknown }).runCircuitKey;
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

async function listWindowJobs(ids: number[], runCircuitKey: string | null): Promise<OpsJobRow[]> {
  const idSet = new Set(ids);
  const statuses: OpsJobStatus[] = ['active', 'waiting', 'delayed', 'completed', 'failed'];
  const batches = await Promise.all(
    statuses.map((status) => listOpsJobs({ kind: 'evaluation', status, limit: 500 }))
  );
  return batches.flatMap((batch) => batch.jobs).filter((job) => {
    if (!intersects(job, idSet)) return false;
    return !runCircuitKey || getJobRunCircuitKey(job) === runCircuitKey;
  });
}

async function pollWindow(args: QualityRunArgs, state: QualityRunState): Promise<void> {
  if (state.inFlightIds.length === 0) return;
  const targetIds = new Set(state.inFlightIds);
  const startedAt = Date.now();
  const runCircuitKey = state.inFlightRunCircuitKey;
  let lastLoggedTerminalCount = -1;
  let lastLoggedAt = 0;

  while (true) {
    const jobs = await listWindowJobs(state.inFlightIds, runCircuitKey);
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
        `[quality-eval-run] window ${terminalCount}/${targetIds.size} terminal; ` +
          `queue jobs matched=${jobs.length}${runCircuitKey ? ` runCircuitKey=${runCircuitKey}` : ''}`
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
      state.lastWindowFinishedAt = new Date().toISOString();
      await saveState(state);
      return;
    }

    if (Date.now() - startedAt > args.timeoutMs) {
      throw new Error(`Timed out waiting for quality evaluation window after ${args.timeoutMs}ms.`);
    }
    await new Promise((resolve) => setTimeout(resolve, args.intervalMs));
  }
}

async function queueNextWindow(args: QualityRunArgs, state: QualityRunState): Promise<void> {
  if (state.inFlightIds.length > 0) {
    console.log(`[quality-eval-run] Existing in-flight window has ${state.inFlightIds.length} row(s); poll/resume before queueing another window.`);
    return;
  }
  const windowIds = state.selectedIds.slice(state.nextIndex, state.nextIndex + state.windowSize);
  if (windowIds.length === 0) {
    console.log('[quality-eval-run] No remaining rows to queue.');
    return;
  }

  const runCircuitKey = `${state.runId}:window-${Math.floor(state.nextIndex / state.windowSize) + 1}`;
  const queued = await apiPost<EvaluationQueueResponse>(args, '/api/workspace/evaluate', {
    translationIds: windowIds,
    autoApprove: false,
    forceApprove: false,
    chunkSize: state.chunkSize,
    rowTimeoutMs: state.rowTimeoutMs,
    evaluationMode: state.evaluationMode,
    runCircuitKey,
  });

  state.queuedIds = [...new Set([...state.queuedIds, ...windowIds])];
  state.inFlightIds = windowIds;
  state.inFlightRunCircuitKey = runCircuitKey;
  state.nextIndex += windowIds.length;
  state.lastWindowStartedAt = new Date().toISOString();
  await saveState(state);
  console.log(
    `[quality-eval-run] queued window ids=${windowIds.join(',')} requested=${queued.requestedCount} ` +
      `eligible=${queued.eligibleCount} queued=${queued.queuedCount} skipped=${queued.skippedCount} runCircuitKey=${runCircuitKey}`
  );
}

function collectReportStats(rows: QualityRunRow[]) {
  const timeoutCounts = new Map<string, number>();
  const hardBlockers = new Map<string, number>();
  const notScoredReasons = new Map<string, number>();
  let scored = 0;
  let notScored = 0;
  const manualReviewRows: Array<{ id: number; reason: string; preview: string }> = [];

  for (const row of rows) {
    const scores = normalizeCandidateScores(row.candidateScores);
    const best = bestScored(scores);
    if (best) scored += 1;
    if (!best && scores.some(isNotScored)) notScored += 1;

    for (const score of scores) {
      if (isNotScored(score)) {
        increment(notScoredReasons, score.notScoredReasonCategory ?? score.qualityFallbackReason ?? score.llmFallbackReason ?? 'unknown');
      }
      for (const warning of [...(score.operationalWarnings ?? []), ...(score.evidenceWarnings ?? [])]) {
        if (warning.startsWith('source_timeout:')) increment(timeoutCounts, warning.split(':')[1] ?? warning);
        if (warning.startsWith('source_circuit_open:')) increment(timeoutCounts, `${warning.split(':')[1] ?? warning}:circuit_open`);
      }
      for (const flag of score.riskFlags ?? []) {
        if (HARD_BLOCKERS.has(flag)) increment(hardBlockers, flag);
      }
      if (score.formatStatus === 'mismatch') increment(hardBlockers, 'format_mismatch');
      if (score.languageStatus === 'english' || score.languageStatus === 'source_copy') increment(hardBlockers, score.languageStatus);
    }

    const bestScorePercent = best ? scorePercent(best) : null;
    const rowHasIssue = !best || (bestScorePercent ?? 0) < 75 || (best ? hasHardBlocker(best) : false);
    if (rowHasIssue) {
      manualReviewRows.push({
        id: row.id,
        reason: !best
          ? 'not_scored'
          : hasHardBlocker(best)
            ? 'best_candidate_hard_blocker'
            : `best_score_${Math.round(bestScorePercent ?? 0)}`,
        preview: compactPreview(row.englishText),
      });
    }
  }

  return { scored, notScored, timeoutCounts, hardBlockers, notScoredReasons, manualReviewRows };
}

function topEntries(map: Map<string, number>, limit = 10): string[] {
  const entries = [...map.entries()].sort((left, right) => right[1] - left[1]).slice(0, limit);
  return entries.length ? entries.map(([key, value]) => `- ${key}: ${value}`) : ['- none'];
}

async function writeReport(state: QualityRunState): Promise<void> {
  const rows = await loadRunRows(state.queuedIds);
  const stats = collectReportStats(rows);
  const reportPath = state.reportPath ?? defaultReportPath(state.runId);
  await mkdir(path.dirname(reportPath), { recursive: true });
  const lines = [
    '# Quality Evaluation Run',
    '',
    `Run ID: ${state.runId}`,
    `Generated: ${new Date().toISOString()}`,
    `Selection: ${state.selection}`,
    `Start after ID: ${state.startAfterId ?? 'none'}`,
    `Selected rows: ${state.selectedIds.length}`,
    `Queued rows: ${state.queuedIds.length}`,
    `Completed rows: ${state.completedIds.length}`,
    `Failed rows: ${state.failedIds.length}`,
    `In-flight rows: ${state.inFlightIds.length}`,
    `Next index: ${state.nextIndex}`,
    `Mode: ${state.evaluationMode}`,
    `Window size: ${state.windowSize}`,
    `Chunk size: ${state.chunkSize}`,
    '',
    '## Score State',
    '',
    `- Scored rows: ${stats.scored}`,
    `- Not scored rows: ${stats.notScored}`,
    '',
    '## Timeout Leaders',
    '',
    ...topEntries(stats.timeoutCounts),
    '',
    '## Not Scored Reasons',
    '',
    ...topEntries(stats.notScoredReasons),
    '',
    '## Hard Blockers',
    '',
    ...topEntries(stats.hardBlockers),
    '',
    '## Rows Needing Manual Review',
    '',
    ...(stats.manualReviewRows.length
      ? stats.manualReviewRows.slice(0, 50).map((row) => `- #${row.id}: ${row.reason} | ${row.preview}`)
      : ['- none']),
    '',
  ];
  await writeFile(reportPath, `${lines.join('\n')}\n`, 'utf8');
  state.reportPath = reportPath;
  await saveState(state);
}

async function main() {
  loadLocalEnvFile();
  const args = parseArgs();
  const state = args.resume ? await loadState(args.resume) : await createState(args);
  await saveState(state);

  if (state.inFlightIds.length > 0 && args.poll) {
    await pollWindow(args, state);
  }

  while (state.nextIndex < state.selectedIds.length && state.inFlightIds.length === 0) {
    await queueNextWindow(args, state);
    if (args.poll) {
      await pollWindow(args, state);
    }
    if (args.stopAfterWindow || !args.poll) break;
  }

  await writeReport(state);
  console.log(`[quality-eval-run] state=${statePath(state.runId)}`);
  console.log(`[quality-eval-run] report=${state.reportPath}`);
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('scripts/ops/quality-evaluation-run.ts')) {
  main().then(() => {
    process.exit(0);
  }).catch((error) => {
    console.error('[quality-eval-run] failed', error);
    process.exit(1);
  });
}
