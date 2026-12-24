import { NextRequest } from 'next/server';
import { env } from '@/lib/env';
import { listOpsJobs, type OpsJobRow } from '@/services/ops.service';
import {
  listRunStates,
  normalizeFullTranslateRunId,
  readReportSummary,
  readStopRequest,
  summarizeState,
} from '@/services/full-translate/run-state';

export * from '@/services/full-translate/run-state';

const LIVE_STATUSES = new Set(['active', 'waiting', 'delayed', 'paused']);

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

// The id as the worker normalizes it: that is the run's file name.
export function getFullTranslateJobRunId(job: OpsJobRow | null | undefined): string | null {
  const data = asRecord(job?.data);
  return typeof data?.runId === 'string' && data.runId.trim() ? normalizeFullTranslateRunId(data.runId) : null;
}

export function isFullTranslateJob(job: OpsJobRow): boolean {
  return job.kind === 'bulk_ai' && getJobOperation(job) === 'full_translate';
}

export function isLiveJob(job: OpsJobRow): boolean {
  return LIVE_STATUSES.has(job.status);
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
