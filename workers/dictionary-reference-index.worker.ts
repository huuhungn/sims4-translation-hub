import { Job, Worker } from 'bullmq';
import {
  DICTIONARY_REFERENCE_INDEX_QUEUE_NAME,
  getDictionaryReferenceReindexRunCancellationJobId,
  getDictionaryReferenceReindexRunId,
  getDictionaryReferenceIndexQueue,
  getRedisConnection,
  type DictionaryReferenceIndexJobData,
} from '@/lib/queue';
import {
  assertJobNotCancelled,
  clearJobCancellation,
  isJobCancellationError,
} from '@/lib/job-cancellation';
import {
  applyDictionaryReferenceIndexBatchResult,
  reindexDictionaryReferenceBatch,
  markDictionaryReferenceIndexRunRunning,
  markDictionaryReferenceIndexRunStopped,
  removeDictionaryReferenceBySourceId,
  syncDictionaryReferenceForSource,
  updateDictionaryReferenceIndexRunProgress,
} from '@/services/dictionary-reference-memory.service';
import {
  startDictionaryReferenceWorkerHeartbeat,
  writeDictionaryReferenceWorkerHeartbeat,
} from '@/services/rag-health.service';
import { env } from '@/lib/env';

const CANCELLATION_POLL_INTERVAL_MS = 1_000;

async function updateDictionaryReferenceProgress(
  job: Job<DictionaryReferenceIndexJobData>,
  progress: Record<string, unknown>
) {
  try {
    await job.updateProgress(progress);
  } catch (error) {
    console.warn(`[DictionaryReferenceWorker] Job ${job.id}: failed to update progress.`, error);
  }
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

function isBullMqStallFailure(error: unknown): boolean {
  return /job stalled more than allowable limit/i.test(getErrorMessage(error));
}

async function reconcileStalledReindexJob(
  job: Job<DictionaryReferenceIndexJobData> | undefined,
  error: unknown
) {
  if (!job || job.data?.action !== 'reindex_all') {
    return;
  }

  const jobId = String(job.id ?? '');
  const reindexRunId = getDictionaryReferenceReindexRunId({ data: job.data, jobId });
  if (!reindexRunId) {
    return;
  }

  const reason = getErrorMessage(error);
  const previousProgress = typeof job.progress === 'object' && job.progress !== null ? job.progress : {};

  await updateDictionaryReferenceProgress(job, {
    ...previousProgress,
    stage: 'failed',
    action: job.data.action,
    sourceId: job.data.sourceId ?? (previousProgress as Record<string, unknown>).sourceId ?? null,
    error: reason,
  });

  await markDictionaryReferenceIndexRunStopped({
    runId: reindexRunId,
    status: 'failed',
    reason,
  });
}

function createCancellationMonitor(input: {
  jobId: string;
  reindexRunId: string | null;
}): {
  signal: AbortSignal;
  assertNotCancelled: () => Promise<void>;
  stop: () => void;
} {
  const controller = new AbortController();
  const reindexCancellationJobId = input.reindexRunId
    ? getDictionaryReferenceReindexRunCancellationJobId(input.reindexRunId)
    : null;

  const assertNotCancelled = async () => {
    await assertJobNotCancelled(DICTIONARY_REFERENCE_INDEX_QUEUE_NAME, input.jobId);
    if (reindexCancellationJobId) {
      await assertJobNotCancelled(DICTIONARY_REFERENCE_INDEX_QUEUE_NAME, reindexCancellationJobId);
    }
  };

  const poll = async () => {
    try {
      await assertNotCancelled();
    } catch (error) {
      if (!controller.signal.aborted) {
        controller.abort(error);
      }
    }
  };

  const interval = setInterval(() => {
    void poll();
  }, CANCELLATION_POLL_INTERVAL_MS);

  if (typeof interval.unref === 'function') {
    interval.unref();
  }

  return {
    signal: controller.signal,
    assertNotCancelled,
    stop: () => clearInterval(interval),
  };
}

export const dictionaryReferenceIndexWorker = new Worker<DictionaryReferenceIndexJobData>(
  DICTIONARY_REFERENCE_INDEX_QUEUE_NAME,
  async (job: Job<DictionaryReferenceIndexJobData>) => {
    const { action, sourceId } = job.data;
    const jobId = String(job.id ?? '');
    const reindexRunId =
      action === 'reindex_all'
        ? getDictionaryReferenceReindexRunId({ data: job.data, jobId })
        : null;
    const cancellationMonitor = createCancellationMonitor({ jobId, reindexRunId });

    console.log(`[DictionaryReferenceWorker] Processing ${action} job ${job.id}...`);

    try {
      await writeDictionaryReferenceWorkerHeartbeat();
      await cancellationMonitor.assertNotCancelled();
      await updateDictionaryReferenceProgress(job, { stage: 'running', action, sourceId: sourceId ?? null });

      if (action === 'remove') {
        await cancellationMonitor.assertNotCancelled();
        if (!sourceId) throw new Error('sourceId is required for dictionary reference removal.');
        await removeDictionaryReferenceBySourceId(sourceId);
        await clearJobCancellation(DICTIONARY_REFERENCE_INDEX_QUEUE_NAME, jobId);
        return { action: 'removed', sourceId };
      }

      if (action === 'sync') {
        await cancellationMonitor.assertNotCancelled();
        if (!sourceId) throw new Error('sourceId is required for dictionary reference sync.');
        const result = await syncDictionaryReferenceForSource(sourceId, {
          signal: cancellationMonitor.signal,
          assertNotCancelled: cancellationMonitor.assertNotCancelled,
        });
        await clearJobCancellation(DICTIONARY_REFERENCE_INDEX_QUEUE_NAME, jobId);
        return { action: result.action, sourceId };
      }

      if (reindexRunId) {
        await markDictionaryReferenceIndexRunRunning({
          runId: reindexRunId,
          cursor: job.data.cursor ?? null,
          limit: job.data.limit,
        });
      }
      const result = await reindexDictionaryReferenceBatch({
        runId: reindexRunId ?? undefined,
        cursor: job.data.cursor,
        limit: job.data.limit,
        mode: job.data.mode,
        signal: cancellationMonitor.signal,
        assertNotCancelled: cancellationMonitor.assertNotCancelled,
        onProgress: async (progress) => {
          await writeDictionaryReferenceWorkerHeartbeat();
          if (reindexRunId) {
            await updateDictionaryReferenceIndexRunProgress({
              runId: reindexRunId,
              cursor: progress.cursor,
              currentSourceId: progress.currentSourceId,
            });
          }
          await updateDictionaryReferenceProgress(job, {
            action,
            sourceId: progress.currentSourceId,
            ...progress,
          });
        },
      });
      await updateDictionaryReferenceProgress(job, { stage: 'batch-complete', ...result });

      if (reindexRunId) {
        await applyDictionaryReferenceIndexBatchResult({
          runId: reindexRunId,
          cursor: job.data.cursor ?? null,
          result,
        });
      }

      if (result.nextCursor && !result.stoppedEarly) {
        await cancellationMonitor.assertNotCancelled();
        const queue = getDictionaryReferenceIndexQueue();
        await queue.add(
          'dictionary-reference-index',
          {
            action: 'reindex_all',
            cursor: result.nextCursor,
            limit: job.data.limit,
            runId: reindexRunId ?? undefined,
            mode: job.data.mode,
          },
          {
            jobId: `${DICTIONARY_REFERENCE_INDEX_QUEUE_NAME}-reindex-${reindexRunId ?? 'manual'}-${result.nextCursor}`,
          }
        );
      }

      await clearJobCancellation(DICTIONARY_REFERENCE_INDEX_QUEUE_NAME, jobId);
      return result;
    } catch (error) {
      const previousProgress = typeof job.progress === 'object' && job.progress !== null ? job.progress : {};
      await updateDictionaryReferenceProgress(job, {
        ...previousProgress,
        stage: 'failed',
        action,
        sourceId: sourceId ?? (previousProgress as Record<string, unknown>).sourceId ?? null,
        error: getErrorMessage(error),
      });

      if (isJobCancellationError(error)) {
        if (reindexRunId) {
          await markDictionaryReferenceIndexRunStopped({
            runId: reindexRunId,
            status: 'stopped',
            reason: getErrorMessage(error),
          }).catch(() => undefined);
        }
        job.discard();
        await clearJobCancellation(DICTIONARY_REFERENCE_INDEX_QUEUE_NAME, jobId);
      } else if (reindexRunId) {
        await markDictionaryReferenceIndexRunStopped({
          runId: reindexRunId,
          status: 'failed',
          reason: getErrorMessage(error),
        }).catch(() => undefined);
      }

      throw error;
    } finally {
      cancellationMonitor.stop();
    }
  },
  {
    connection: getRedisConnection(),
    concurrency: env.DICTIONARY_REFERENCE_WORKER_CONCURRENCY,
    lockDuration: env.DICTIONARY_REFERENCE_JOB_LOCK_DURATION_MS,
    stalledInterval: env.DICTIONARY_REFERENCE_STALLED_INTERVAL_MS,
    maxStalledCount: 0,
  }
);

startDictionaryReferenceWorkerHeartbeat();

dictionaryReferenceIndexWorker.on('completed', (job) => {
  console.log(`[DictionaryReferenceWorker] Job ${job.id} completed successfully.`);
});

dictionaryReferenceIndexWorker.on('failed', (job, err) => {
  console.error(`[DictionaryReferenceWorker] Job ${job?.id} failed. Reason:`, err.message);

  if (isBullMqStallFailure(err)) {
    void reconcileStalledReindexJob(job, err).catch((error) => {
      console.warn(
        `[DictionaryReferenceWorker] Failed to reconcile stalled reindex job ${job?.id}.`,
        error
      );
    });
  }
});

console.log(
  `[DictionaryReferenceWorker] Registered worker on queue: ${DICTIONARY_REFERENCE_INDEX_QUEUE_NAME} ` +
    `(Concurrency: ${env.DICTIONARY_REFERENCE_WORKER_CONCURRENCY}, ` +
    `lockDuration: ${env.DICTIONARY_REFERENCE_JOB_LOCK_DURATION_MS}ms).`
);
