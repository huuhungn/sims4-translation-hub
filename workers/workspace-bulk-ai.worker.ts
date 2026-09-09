import { Job, Worker } from 'bullmq';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  WORKSPACE_BULK_AI_QUEUE_NAME,
  WorkspaceBulkAiJobData,
  getEvaluationQueue,
  getRedisConnection,
  getWorkspaceAiGenerationQueue,
  getWorkspaceBatchTranslateQueue,
} from '@/lib/queue';
import {
  collectTranslationIdsFromJob,
  getBatchTranslateJobId,
  getEvaluationChunkJobId,
} from '@/lib/workspace-queue-utils';
import {
  assertJobNotCancelled,
  clearJobCancellation,
  isJobCancellationError,
} from '@/lib/job-cancellation';
import { env } from '@/lib/env';
import {
  listWorkspaceTranslationIdsForBulkScope,
  type WorkspaceBulkFilterInput,
} from '@/services/workspace.service';

const BULK_RESOLVE_PAGE_SIZE = 1000;
const FULL_TRANSLATE_STATE_DIR = path.join('.omx', 'state', 'full-game-automation-runs');
const FULL_TRANSLATE_REPORT_DIR = path.join('.omx', 'reports');

type WorkspaceBulkAiProgress = {
  stage: 'resolving_scope' | 'enqueueing_chunks' | 'running_full_translate' | 'completed' | 'failed' | 'stopped';
  operation: WorkspaceBulkAiJobData['operation'];
  matched: number;
  scanned: number;
  queued: number;
  skipped: number;
  chunkCount: number;
  failedCount: number;
  message?: string;
  runId?: string;
  statePath?: string;
  reportPath?: string;
  jsonReportPath?: string;
  elapsedMs: number;
  startedAt: string;
};

type QueueWithJobs = {
  getJobs: (types?: string[], start?: number, end?: number, asc?: boolean) => Promise<Array<{ data?: unknown; id?: string | number | null }>>;
  add: (name: string, data: unknown, options: { jobId: string }) => Promise<unknown>;
};

function chunkArray<T>(items: T[], chunkSize: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += chunkSize) {
    chunks.push(items.slice(index, index + chunkSize));
  }
  return chunks;
}

function getOperationChunkSize(data: WorkspaceBulkAiJobData): number {
  if (data.operation === 'full_translate') {
    return 1;
  }
  if (data.operation === 'batch_translate') {
    return Math.max(1, Math.min(50, Math.floor(data.chunkSize || env.BATCH_TRANSLATE_CHUNK_SIZE)));
  }
  return Math.max(1, Math.min(100, Math.floor(data.chunkSize || env.EVALUATION_BATCH_SIZE)));
}

function normalizeFullTranslateRunId(value: string | null | undefined): string {
  const trimmed = value?.trim();
  const fallback = `ui-full-game-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  return (trimmed || fallback).replace(/[^a-zA-Z0-9:_-]/g, '_').slice(0, 120);
}

function getFullTranslateStatePath(runId: string): string {
  return path.join(FULL_TRANSLATE_STATE_DIR, `${runId}.json`);
}

function getFullTranslateReportPath(runId: string): string {
  return path.join(FULL_TRANSLATE_REPORT_DIR, `full-game-automation-${runId}.md`);
}

function getFullTranslateJsonReportPath(runId: string): string {
  return path.join(FULL_TRANSLATE_REPORT_DIR, `full-game-automation-${runId}.json`);
}

function getFullTranslateBaseUrl(data: WorkspaceBulkAiJobData): string {
  const configured = data.baseUrl?.trim() || process.env.SIMS4_HUB_URL?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  return process.env.RUNNING_IN_DOCKER === '1' ? 'http://web:3000' : 'http://localhost:3000';
}

function addNumberArg(args: string[], name: string, value: number | null | undefined): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) return;
  args.push(name, String(Math.floor(value)));
}

function buildFullTranslateScriptArgs(data: WorkspaceBulkAiJobData, runId: string, shouldResume: boolean): string[] {
  const args = [
    'run',
    'ops:full-game-automation-run',
    '--',
    shouldResume ? '--resume' : '--run-id',
    runId,
    '--base-url',
    getFullTranslateBaseUrl(data),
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

async function updateBulkProgress(
  job: Job<WorkspaceBulkAiJobData>,
  startedAtMs: number,
  progress: Omit<WorkspaceBulkAiProgress, 'elapsedMs' | 'startedAt'>
) {
  try {
    await job.updateProgress({
      ...progress,
      elapsedMs: Date.now() - startedAtMs,
      startedAt: new Date(startedAtMs).toISOString(),
    });
  } catch (error) {
    console.warn(`[Workspace Bulk AI] Job ${job.id}: failed to update progress.`, error);
  }
}

async function collectLiveTranslationIds(): Promise<Set<number>> {
  const evaluationQueue = getEvaluationQueue() as unknown as QueueWithJobs;
  const batchQueue = getWorkspaceBatchTranslateQueue() as unknown as QueueWithJobs;
  const aiQueue = getWorkspaceAiGenerationQueue() as unknown as QueueWithJobs;
  const jobs = await Promise.all([
    evaluationQueue.getJobs(['waiting', 'active', 'delayed', 'paused'], 0, 999, false),
    batchQueue.getJobs(['waiting', 'active', 'delayed', 'paused'], 0, 999, false),
    aiQueue.getJobs(['waiting', 'active', 'delayed', 'paused'], 0, 999, false),
  ]);

  const ids = new Set<number>();
  for (const job of jobs.flat()) {
    for (const translationId of collectTranslationIdsFromJob(job)) {
      ids.add(translationId);
    }
  }
  return ids;
}

async function enqueueChildChunk(
  operation: WorkspaceBulkAiJobData['operation'],
  chunk: number[],
  chunkIndex: number,
  data: WorkspaceBulkAiJobData
) {
  if (operation === 'batch_translate') {
    const batchQueue = getWorkspaceBatchTranslateQueue() as unknown as QueueWithJobs;
    await batchQueue.add(
      'batch-translate',
      { translationIds: chunk, taskKind: 'batch_translate', draftModelName: data.draftModelName },
      { jobId: getBatchTranslateJobId(chunkIndex, chunk) }
    );
    return;
  }

  const evaluationQueue = getEvaluationQueue() as unknown as QueueWithJobs;
  const autoApprove = operation === 'evaluate_approve' ? true : data.autoApprove === true;
  const forceApprove = operation === 'evaluate_approve' ? true : data.forceApprove === true;
  await evaluationQueue.add(
    'evaluate-chunk',
    {
      translationIds: chunk,
      taskKind: 'evaluation',
      autoApprove,
      forceApprove,
      forceReevaluateApproved: forceApprove,
      rowTimeoutMs: data.rowTimeoutMs,
      evaluationMode: data.evaluationMode,
      maxLlmOptions: data.maxLlmOptions,
      runCircuitKey: data.runCircuitKey,
    },
    { jobId: getEvaluationChunkJobId(chunkIndex, chunk) }
  );
}

async function runFullTranslateAutomationJob(
  job: Job<WorkspaceBulkAiJobData>,
  startedAtMs: number
): Promise<{
  operation: 'full_translate';
  runId: string;
  resumed: boolean;
  statePath: string;
  reportPath: string;
  jsonReportPath: string;
  lastLine: string | null;
}> {
  const jobId = String(job.id ?? '');
  const runId = normalizeFullTranslateRunId(job.data.runId);
  const statePath = getFullTranslateStatePath(runId);
  const reportPath = getFullTranslateReportPath(runId);
  const jsonReportPath = getFullTranslateJsonReportPath(runId);
  const shouldResume = job.data.resume === true || existsSync(statePath);
  const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const args = buildFullTranslateScriptArgs(job.data, runId, shouldResume);
  let lastLine: string | null = null;

  await updateBulkProgress(job, startedAtMs, {
    stage: 'running_full_translate',
    operation: 'full_translate',
    matched: 0,
    scanned: 0,
    queued: 0,
    skipped: 0,
    chunkCount: 0,
    failedCount: 0,
    runId,
    statePath,
    reportPath,
    jsonReportPath,
    message: shouldResume ? `Resuming Full Translate run ${runId}` : `Starting Full Translate run ${runId}`,
  });

  return await new Promise((resolve, reject) => {
    const child = spawn(npmCommand, args, {
      cwd: process.cwd(),
      env: {
        ...process.env,
        SIMS4_HUB_URL: getFullTranslateBaseUrl(job.data),
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let settled = false;
    let stdoutBuffer = '';
    let stderrBuffer = '';

    const updateFromLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      lastLine = trimmed;
      void updateBulkProgress(job, startedAtMs, {
        stage: 'running_full_translate',
        operation: 'full_translate',
        matched: 0,
        scanned: 0,
        queued: 0,
        skipped: 0,
        chunkCount: 0,
        failedCount: 0,
        runId,
        statePath,
        reportPath,
        jsonReportPath,
        message: trimmed,
      });
    };

    const cancellationTimer = setInterval(() => {
      void assertJobNotCancelled(WORKSPACE_BULK_AI_QUEUE_NAME, jobId).catch((error) => {
        if (settled) return;
        child.kill('SIGTERM');
        settled = true;
        clearInterval(cancellationTimer);
        reject(error);
      });
    }, 3000);

    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBuffer += chunk.toString('utf8');
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop() ?? '';
      for (const line of lines) {
        updateFromLine(line);
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      stderrBuffer += chunk.toString('utf8');
      const lines = stderrBuffer.split(/\r?\n/);
      stderrBuffer = lines.pop() ?? '';
      for (const line of lines) {
        updateFromLine(line);
      }
    });

    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearInterval(cancellationTimer);
      reject(error);
    });

    child.on('exit', (code, signal) => {
      if (settled) return;
      settled = true;
      clearInterval(cancellationTimer);
      if (stdoutBuffer.trim()) updateFromLine(stdoutBuffer);
      if (stderrBuffer.trim()) updateFromLine(stderrBuffer);

      if (code === 0) {
        resolve({
          operation: 'full_translate',
          runId,
          resumed: shouldResume,
          statePath,
          reportPath,
          jsonReportPath,
          lastLine,
        });
        return;
      }

      reject(new Error(`Full Translate automation exited with ${signal ? `signal ${signal}` : `code ${code ?? 'unknown'}`}. Last output: ${lastLine ?? 'none'}`));
    });
  });
}

export const workspaceBulkAiWorker = new Worker<WorkspaceBulkAiJobData>(
  WORKSPACE_BULK_AI_QUEUE_NAME,
  async (job) => {
    const jobId = String(job.id ?? '');
    const startedAtMs = Date.now();
    const chunkSize = getOperationChunkSize(job.data);
    let matched = 0;
    let scanned = 0;
    let queued = 0;
    let skipped = 0;
    let chunkCount = 0;
    let failedCount = 0;
    let offset = 0;

    try {
      if (job.data.operation === 'full_translate') {
        const result = await runFullTranslateAutomationJob(job, startedAtMs);
        await updateBulkProgress(job, startedAtMs, {
          stage: 'completed',
          operation: 'full_translate',
          matched,
          scanned,
          queued,
          skipped,
          chunkCount,
          failedCount,
          runId: result.runId,
          statePath: result.statePath,
          reportPath: result.reportPath,
          jsonReportPath: result.jsonReportPath,
          message: result.lastLine ?? `Full Translate run ${result.runId} finished`,
        });
        await clearJobCancellation(WORKSPACE_BULK_AI_QUEUE_NAME, jobId);
        return result;
      }

      await updateBulkProgress(job, startedAtMs, {
        stage: 'resolving_scope',
        operation: job.data.operation,
        matched,
        scanned,
        queued,
        skipped,
        chunkCount,
        failedCount,
        message: 'Resolving workspace filter scope',
      });

      while (true) {
        await assertJobNotCancelled(WORKSPACE_BULK_AI_QUEUE_NAME, jobId);
        const page = await listWorkspaceTranslationIdsForBulkScope(
          job.data.filters as WorkspaceBulkFilterInput,
          { offset, limit: BULK_RESOLVE_PAGE_SIZE }
        );
        matched = page.total;
        scanned += page.ids.length;

        if (page.ids.length === 0) {
          break;
        }

        const liveIds = await collectLiveTranslationIds();
        const queueableIds = page.ids.filter((id) => !liveIds.has(id));
        skipped += page.ids.length - queueableIds.length;

        for (const chunk of chunkArray(queueableIds, chunkSize)) {
          if (chunk.length === 0) continue;
          await assertJobNotCancelled(WORKSPACE_BULK_AI_QUEUE_NAME, jobId);
          try {
            await enqueueChildChunk(job.data.operation, chunk, chunkCount, job.data);
            chunkCount += 1;
            queued += chunk.length;
            for (const id of chunk) {
              liveIds.add(id);
            }
          } catch (error) {
            failedCount += chunk.length;
            console.error('[Workspace Bulk AI] Failed to enqueue child chunk.', {
              jobId,
              operation: job.data.operation,
              chunk,
              error,
            });
          }

          await updateBulkProgress(job, startedAtMs, {
            stage: 'enqueueing_chunks',
            operation: job.data.operation,
            matched,
            scanned,
            queued,
            skipped,
            chunkCount,
            failedCount,
            message: `Queued ${queued} of ${matched} matching rows`,
          });
        }

        if (page.nextOffset === null) {
          break;
        }
        offset = page.nextOffset;
      }

      await updateBulkProgress(job, startedAtMs, {
        stage: 'completed',
        operation: job.data.operation,
        matched,
        scanned,
        queued,
        skipped,
        chunkCount,
        failedCount,
        message: `Queued ${queued} rows across ${chunkCount} chunk${chunkCount === 1 ? '' : 's'}`,
      });
      await clearJobCancellation(WORKSPACE_BULK_AI_QUEUE_NAME, jobId);

      return {
        operation: job.data.operation,
        matched,
        scanned,
        queued,
        skipped,
        chunkCount,
        failedCount,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown bulk queue failure';
      if (isJobCancellationError(error)) {
        await updateBulkProgress(job, startedAtMs, {
          stage: 'stopped',
          operation: job.data.operation,
          matched,
          scanned,
          queued,
          skipped,
          chunkCount,
          failedCount,
          message,
        });
        job.discard();
        await clearJobCancellation(WORKSPACE_BULK_AI_QUEUE_NAME, jobId);
        throw error;
      }

      await updateBulkProgress(job, startedAtMs, {
        stage: 'failed',
        operation: job.data.operation,
        matched,
        scanned,
        queued,
        skipped,
        chunkCount,
        failedCount,
        message,
      });
      throw error;
    }
  },
  {
    connection: getRedisConnection(),
    concurrency: 1,
  }
);

workspaceBulkAiWorker.on('completed', (job) => {
  console.log(`[Workspace Bulk AI] Job ${job.id} completed.`);
});

workspaceBulkAiWorker.on('failed', (job, error) => {
  console.error(`[Workspace Bulk AI] Job ${job?.id ?? 'unknown'} failed.`, error.message);
});

console.log(`[Workspace Bulk AI] Registered worker on queue: ${WORKSPACE_BULK_AI_QUEUE_NAME}`);
