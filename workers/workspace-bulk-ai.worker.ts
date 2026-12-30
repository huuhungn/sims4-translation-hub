import { Job, Worker } from 'bullmq';
import { DrizzleQueryError } from 'drizzle-orm';
import { existsSync } from 'node:fs';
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
import { buildFullTranslateRunArgs } from '@/services/full-translate/run-args';
import {
  defaultJsonReportPath,
  defaultReportPath,
  normalizeFullTranslateRunId,
  statePath as getFullTranslateStatePath,
} from '@/services/full-translate/run-state';
import { runFullGameAutomation } from '@/services/ops/full-game-automation';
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
  const reportPath = defaultReportPath(runId);
  const jsonReportPath = defaultJsonReportPath(runId);
  const shouldResume = job.data.resume === true || existsSync(statePath);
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

  const log = (line: string) => {
    lastLine = line;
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
      message: line,
    });
  };

  const cancellation = new AbortController();
  const cancellationTimer = setInterval(() => {
    void assertJobNotCancelled(WORKSPACE_BULK_AI_QUEUE_NAME, jobId).catch((error) => cancellation.abort(error));
  }, 3000);
  try {
    await runFullGameAutomation(buildFullTranslateRunArgs(job.data, runId, shouldResume), {
      log,
      signal: cancellation.signal,
    });
  } catch (error) {
    // A cancel wins over whatever call failed while the run was stopping; otherwise BullMQ would retry the job.
    cancellation.signal.throwIfAborted();
    if (error instanceof DrizzleQueryError) {
      // Its own message is the whole SQL with every parameter; the reason is only in the cause.
      const cause = error.cause as NodeJS.ErrnoException | undefined;
      throw new Error(`Database query failed: ${cause?.message || cause?.code || 'unknown cause'}`, { cause: error });
    }
    throw error;
  } finally {
    clearInterval(cancellationTimer);
  }
  // A cancel that arrived while the last report was written still ends the job as stopped.
  cancellation.signal.throwIfAborted();

  return { operation: 'full_translate', runId, resumed: shouldResume, statePath, reportPath, jsonReportPath, lastLine };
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
