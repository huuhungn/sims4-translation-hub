import { env } from '@/lib/env';
import type { WorkspaceBulkAiJobData } from '@/lib/queue';
import { resolveFullTranslateBaseUrl } from '@/lib/workspace-queue-utils';

function addNumberArg(args: string[], name: string, value: number | null | undefined): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) return;
  args.push(name, String(Math.floor(value)));
}

export function buildFullTranslateScriptArgs(data: WorkspaceBulkAiJobData, runId: string, shouldResume: boolean): string[] {
  const args = [
    'run',
    'ops:full-game-automation-run',
    '--',
    shouldResume ? '--resume' : '--run-id',
    runId,
    '--base-url',
    resolveFullTranslateBaseUrl(),
    '--poll',
    '--limit',
    String(Math.max(1, Math.min(10000, Math.floor(data.limit ?? 10000)))),
    '--window-size',
    String(Math.max(1, Math.min(50, Math.floor(data.windowSize ?? 25)))),
    '--translate-chunk-size',
    String(Math.max(1, Math.min(50, Math.floor(data.translateChunkSize ?? env.BATCH_TRANSLATE_CHUNK_SIZE)))),
    '--evaluate-chunk-size',
    String(Math.max(1, Math.min(50, Math.floor(data.evaluateChunkSize ?? env.EVALUATION_BATCH_SIZE)))),
    '--row-timeout-ms',
    String(Math.max(10_000, Math.min(10 * 60_000, Math.floor(data.rowTimeoutMs ?? env.EVALUATION_QUALITY_ROW_TIMEOUT_MS)))),
    '--evaluation-mode',
    data.evaluationMode ?? env.EVALUATION_DEFAULT_MODE,
    '--timeout-ms',
    String(Math.max(60_000, Math.floor(data.timeoutMs ?? env.AI_JOB_LLM_TIMEOUT_MS))),
    '--interval-ms',
    String(Math.max(1000, Math.floor(data.intervalMs ?? 5000))),
  ];

  addNumberArg(args, '--start-after-id', shouldResume ? null : data.startAfterId);
  addNumberArg(args, '--max-llm-options', data.maxLlmOptions ?? env.EVALUATION_QUALITY_MAX_LLM_OPTIONS);
  addNumberArg(args, '--deep-review-limit', data.deepReviewLimit ?? 5);

  if (data.includeApprovedWarnings) args.push('--include-approved-warnings');
  if (data.clearStop) args.push('--clear-stop');
  if (data.stopAfterWindow) args.push('--stop-after-window');

  return args;
}

// The child run sends Basic credentials to SIMS4_HUB_URL, so it is set from the worker's env, never from job data.
export function buildFullTranslateChildEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return { ...source, SIMS4_HUB_URL: resolveFullTranslateBaseUrl(source) };
}
