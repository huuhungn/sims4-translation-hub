import { env } from '@/lib/env';
import type { WorkspaceBulkAiJobData } from '@/lib/queue';
import { resolveFullTranslateBaseUrl } from '@/lib/workspace-queue-utils';
import type { RunArgs } from '@/services/ops/full-game-automation';

function clamp(value: number, min: number, max = Infinity): number {
  return Math.max(min, Math.min(max, Math.floor(value)));
}

// The run options of a `full_translate` job, with the limits of the CLI's `parseArgs`. The base URL comes from the
// worker's env, never from job data: the run sends Basic credentials to it.
export function buildFullTranslateRunArgs(data: WorkspaceBulkAiJobData, runId: string, shouldResume: boolean): RunArgs {
  return {
    baseUrl: resolveFullTranslateBaseUrl(),
    runId: shouldResume ? null : runId,
    resume: shouldResume ? runId : null,
    limit: clamp(data.limit ?? 10000, 1, 10000),
    startAfterId: shouldResume || data.startAfterId == null ? null : Math.floor(data.startAfterId),
    windowSize: clamp(data.windowSize ?? 25, 1, 50),
    translateChunkSize: clamp(data.translateChunkSize ?? env.BATCH_TRANSLATE_CHUNK_SIZE, 1, 50),
    evaluateChunkSize: clamp(data.evaluateChunkSize ?? env.EVALUATION_BATCH_SIZE, 1, 50),
    maxLlmOptions: clamp(data.maxLlmOptions ?? env.EVALUATION_QUALITY_MAX_LLM_OPTIONS, 1, 12),
    rowTimeoutMs: clamp(data.rowTimeoutMs ?? env.EVALUATION_QUALITY_ROW_TIMEOUT_MS, 10_000, 10 * 60_000),
    evaluationMode: data.evaluationMode ?? env.EVALUATION_DEFAULT_MODE,
    poll: true,
    clearStop: Boolean(data.clearStop),
    stopAfterWindow: Boolean(data.stopAfterWindow),
    timeoutMs: clamp(data.timeoutMs ?? env.AI_JOB_LLM_TIMEOUT_MS, 60_000),
    intervalMs: clamp(data.intervalMs ?? 5000, 1000),
    includeApprovedWarnings: Boolean(data.includeApprovedWarnings),
    deepReviewLimit: clamp(data.deepReviewLimit ?? 5, 0, 50),
    reportPath: null,
    jsonReportPath: null,
  };
}
