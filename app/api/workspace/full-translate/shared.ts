import { readdir, readFile, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { NextRequest } from 'next/server';
import { env } from '@/lib/env';
import { listOpsJobs, type OpsJobRow } from '@/services/ops.service';

export const STATE_DIR = path.join('.omx', 'state', 'full-game-automation-runs');
export const REPORT_DIR = path.join('.omx', 'reports');
const LIVE_STATUSES = new Set(['active', 'waiting', 'delayed', 'paused']);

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

export function getEditorId(request: NextRequest): string {
  return request.headers.get('x-editor-id')?.trim() || 'admin@sims4.local';
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function getJobOperation(job: OpsJobRow): string | null {
  const data = asRecord(job.data);
  return typeof data?.operation === 'string' ? data.operation : null;
}

export function getFullTranslateJobRunId(job: OpsJobRow | null | undefined): string | null {
  const data = asRecord(job?.data);
  return typeof data?.runId === 'string' && data.runId.trim() ? data.runId.trim() : null;
}

export function isFullTranslateJob(job: OpsJobRow): boolean {
  return job.kind === 'bulk_ai' && getJobOperation(job) === 'full_translate';
}

export function isLiveJob(job: OpsJobRow): boolean {
  return LIVE_STATUSES.has(job.status);
}

export function statePath(runId: string): string {
  return path.join(STATE_DIR, `${runId}.json`);
}

export function stopRequestPath(runId: string): string {
  return path.join(STATE_DIR, `${runId}.stop.json`);
}

export function defaultReportPath(runId: string): string {
  return path.join(REPORT_DIR, `full-game-automation-${runId}.md`);
}

export function defaultJsonReportPath(runId: string): string {
  return path.join(REPORT_DIR, `full-game-automation-${runId}.json`);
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
  if (!runId) return null;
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
        return fileStat && state?.runId ? { state, filePath, mtimeMs: fileStat.mtimeMs } : null;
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

export async function getFullTranslateSnapshot() {
  const [jobSnapshot, states] = await Promise.all([
    listOpsJobs({ kind: 'bulk_ai', limit: 100 }),
    listRunStates(),
  ]);
  const fullTranslateJobs = jobSnapshot.jobs.filter(isFullTranslateJob);
  const liveJob = fullTranslateJobs.find(isLiveJob) ?? null;
  const latestJob = fullTranslateJobs[0] ?? null;
  const latestStateEntry = states[0] ?? null;
  const latestState = latestStateEntry?.state ?? null;
  const latestReport = await readReportSummary(latestState);
  const stopRunId = getFullTranslateJobRunId(liveJob) ?? latestState?.runId ?? getFullTranslateJobRunId(latestJob);

  return {
    liveJob,
    latestJob,
    latestState: summarizeState(latestState, latestStateEntry?.filePath ?? null),
    latestReport,
    latestStopRequest: await readStopRequest(stopRunId),
    defaults: {
      limit: 10000,
      windowSize: 25,
      translateChunkSize: env.BATCH_TRANSLATE_CHUNK_SIZE,
      evaluateChunkSize: env.EVALUATION_BATCH_SIZE,
      rowTimeoutMs: env.EVALUATION_QUALITY_ROW_TIMEOUT_MS,
      evaluationMode: env.EVALUATION_DEFAULT_MODE,
      maxLlmOptions: env.EVALUATION_QUALITY_MAX_LLM_OPTIONS,
      deepReviewLimit: 5,
    },
  };
}
