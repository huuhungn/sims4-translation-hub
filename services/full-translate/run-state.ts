import { readdir, readFile, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { RUNTIME_REPORT_DIR, RUNTIME_STATE_DIR } from '@/lib/runtime-paths';

// The full-translate run-state contract (paths, JSON shape, `runId` normalization), shared by the
// /api/workspace/full-translate routes, workers/workspace-bulk-ai.worker.ts and scripts/ops/full-game-automation-run.ts.
export const STATE_DIR = path.join(RUNTIME_STATE_DIR, 'full-game-automation-runs');
export const REPORT_DIR = RUNTIME_REPORT_DIR;

export type FullTranslateRunState = {
  runId: string;
  createdAt?: string;
  updatedAt?: string;
  selectedRows?: unknown[];
  nextIndex?: number;
  windowSize?: number;
  inFlightWindow?: unknown | null;
  approvedIds?: number[];
  skippedApprovalIds?: number[];
  failedJobIds?: string[];
  stopReason?: string | null;
  reportPath?: string;
  jsonReportPath?: string;
  windows?: Array<{
    ids?: number[];
    finishedAt?: string | null;
    approvedIds?: number[];
    skippedIds?: number[];
    failedJobCount?: number;
  }>;
};

export type FullTranslateReportSummary = {
  runId?: string;
  generatedAt?: string;
  selectedCount?: number;
  processedCount?: number;
  pendingFutureCount?: number;
  approvedCount?: number;
  skippedApprovalCount?: number;
  failedJobCount?: number;
  stopReason?: string | null;
  actionCounts?: Record<string, number>;
  manualReviewRows?: unknown[];
};

export type FullTranslateStopRequest = {
  runId: string;
  mode: 'after_current_window';
  reason: string;
  requestedAt: string;
  requestedBy: string;
};

// What normalizeFullTranslateRunId leaves. A run id becomes a file name, so nothing else may reach a path, and a CLI
// argument, so it never starts like a flag.
export const RUN_ID_PATTERN = /^(?!-)[a-zA-Z0-9:_-]{1,120}$/;

function runFile(dir: string, runId: string, prefix: string, suffix: string): string {
  if (!RUN_ID_PATTERN.test(runId)) throw new Error('Invalid full-translate run id.');
  return path.join(dir, `${prefix}${runId}${suffix}`);
}

export function statePath(runId: string): string {
  return runFile(STATE_DIR, runId, '', '.json');
}

export function stopRequestPath(runId: string): string {
  return runFile(STATE_DIR, runId, '', '.stop.json');
}

export function defaultReportPath(runId: string): string {
  return runFile(REPORT_DIR, runId, 'full-game-automation-', '.md');
}

export function defaultJsonReportPath(runId: string): string {
  return runFile(REPORT_DIR, runId, 'full-game-automation-', '.json');
}

function normalizeStoredPath(value: string | null | undefined, fallback: string): string {
  const trimmed = value?.trim();
  if (!trimmed) return fallback;
  if (/^[a-zA-Z]:[\\/]/.test(trimmed)) return fallback;
  if (path.isAbsolute(trimmed)) return trimmed;
  return trimmed.replace(/[\\/]+/g, path.sep);
}

export async function readJsonFile<T>(filePath: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(filePath, 'utf8')) as T;
  } catch {
    return null;
  }
}

export async function readState(runId: string): Promise<FullTranslateRunState | null> {
  return readJsonFile<FullTranslateRunState>(statePath(runId));
}

export async function readStopRequest(runId: string | null | undefined): Promise<FullTranslateStopRequest | null> {
  if (!runId || !RUN_ID_PATTERN.test(runId)) return null;
  const request = await readJsonFile<FullTranslateStopRequest>(stopRequestPath(runId));
  return request?.runId === runId ? request : null;
}

export async function writeStopRequest(input: {
  runId: string;
  reason: string;
  requestedBy: string;
}): Promise<FullTranslateStopRequest> {
  const request: FullTranslateStopRequest = {
    runId: input.runId,
    mode: 'after_current_window',
    reason: input.reason.trim() || 'Safe stop requested from AI Tasks.',
    requestedAt: new Date().toISOString(),
    requestedBy: input.requestedBy,
  };
  await mkdir(STATE_DIR, { recursive: true });
  await writeFile(stopRequestPath(input.runId), `${JSON.stringify(request, null, 2)}\n`, 'utf8');
  return request;
}

export async function clearStopRequest(runId: string): Promise<void> {
  await rm(stopRequestPath(runId), { force: true });
}

// The CLI's only state writer: pretty JSON plus a trailing newline, the format every reader parses.
export async function writeRunState(state: FullTranslateRunState): Promise<void> {
  await mkdir(STATE_DIR, { recursive: true });
  await writeFile(statePath(state.runId), `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

export async function listRunStates(): Promise<Array<{ state: FullTranslateRunState; filePath: string; mtimeMs: number }>> {
  const files = await readdir(STATE_DIR).catch(() => []);
  const states = await Promise.all(
    files
      .filter((file) => file.endsWith('.json') && !file.endsWith('.stop.json'))
      .map(async (file) => {
        const filePath = path.join(STATE_DIR, file);
        const [fileStat, state] = await Promise.all([
          stat(filePath).catch(() => null),
          readJsonFile<FullTranslateRunState>(filePath),
        ]);
        return fileStat && state?.runId && RUN_ID_PATTERN.test(state.runId) ? { state, filePath, mtimeMs: fileStat.mtimeMs } : null;
      })
  );
  return states
    .filter((entry): entry is { state: FullTranslateRunState; filePath: string; mtimeMs: number } => Boolean(entry))
    .sort((left, right) => right.mtimeMs - left.mtimeMs);
}

export function summarizeState(state: FullTranslateRunState | null, filePath?: string | null) {
  if (!state) return null;
  const selectedCount = state.selectedRows?.length ?? 0;
  const finishedWindows = (state.windows ?? []).filter((window) => window.finishedAt);
  const processedCount = finishedWindows.reduce((sum, window) => sum + (window.ids?.length ?? 0), 0);
  const pendingCount = Math.max(0, selectedCount - processedCount);
  const done = selectedCount > 0 && pendingCount === 0 && !state.inFlightWindow;
  return {
    runId: state.runId,
    createdAt: state.createdAt ?? null,
    updatedAt: state.updatedAt ?? null,
    selectedCount,
    processedCount,
    pendingCount,
    nextIndex: state.nextIndex ?? 0,
    windowSize: state.windowSize ?? null,
    hasInFlightWindow: Boolean(state.inFlightWindow),
    approvedCount: state.approvedIds?.length ?? 0,
    skippedApprovalCount: state.skippedApprovalIds?.length ?? 0,
    failedJobCount:
      (state.failedJobIds?.length ?? 0) +
      (state.windows ?? []).reduce((sum, window) => sum + (window.failedJobCount ?? 0), 0),
    stopReason: state.stopReason ?? null,
    done,
    canResume: !done,
    statePath: filePath ?? statePath(state.runId),
    reportPath: normalizeStoredPath(state.reportPath, defaultReportPath(state.runId)),
    jsonReportPath: normalizeStoredPath(state.jsonReportPath, defaultJsonReportPath(state.runId)),
  };
}

export async function readReportSummary(state: FullTranslateRunState | null): Promise<FullTranslateReportSummary | null> {
  if (!state) return null;
  const reportPath = normalizeStoredPath(state.jsonReportPath, defaultJsonReportPath(state.runId));
  return readJsonFile<FullTranslateReportSummary>(reportPath);
}

// The default id of a run started from the AI Tasks page (route and worker); the CLI has its own `full-game-...` default.
export function createUiFullTranslateRunId(): string {
  return `ui-full-game-${new Date().toISOString().replace(/[:.]/g, '-')}`;
}

export function normalizeFullTranslateRunId(value: string | null | undefined): string {
  const trimmed = value?.trim();
  const fallback = createUiFullTranslateRunId();
  return (trimmed || fallback).replace(/[^a-zA-Z0-9:_-]/g, '_').replace(/^-/, '_').slice(0, 120);
}
