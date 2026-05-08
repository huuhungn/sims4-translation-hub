import { Job, Worker } from 'bullmq';
import { getRedisConnection, SEMANTIC_INDEX_QUEUE_NAME, type SemanticIndexJobData } from '@/lib/queue';
import {
  assertJobNotCancelled,
  clearJobCancellation,
  isJobCancellationError,
} from '@/lib/job-cancellation';
import {
  removeSemanticMemoryByTranslationId,
  syncSemanticMemoryForTranslation,
} from '@/services/semantic-memory.service';

export const semanticIndexWorker = new Worker<SemanticIndexJobData>(
  SEMANTIC_INDEX_QUEUE_NAME,
  async (job: Job<SemanticIndexJobData>) => {
    const { translationId, action } = job.data;
    const jobId = String(job.id ?? '');

    console.log(`[SemanticWorker] Processing ${action} job ${job.id} for translation ${translationId}...`);

    try {
      await assertJobNotCancelled(SEMANTIC_INDEX_QUEUE_NAME, jobId);
      await job.updateProgress({ stage: 'running', translationId, action });

      if (action === 'remove') {
        await removeSemanticMemoryByTranslationId(translationId);
        await clearJobCancellation(SEMANTIC_INDEX_QUEUE_NAME, jobId);
        return { translationId, action: 'removed' };
      }

      const result = await syncSemanticMemoryForTranslation(translationId);
      await clearJobCancellation(SEMANTIC_INDEX_QUEUE_NAME, jobId);
      return { translationId, action: result.action };
    } catch (error) {
      if (isJobCancellationError(error)) {
        job.discard();
        await clearJobCancellation(SEMANTIC_INDEX_QUEUE_NAME, jobId);
      }

      throw error;
    }
  },
  {
    connection: getRedisConnection(),
    concurrency: Math.max(1, Math.floor((Number(process.env.WORKER_CONCURRENCY) || 5) / 2)),
  }
);

semanticIndexWorker.on('completed', (job) => {
  console.log(`[SemanticWorker] Job ${job.id} completed successfully.`);
});

semanticIndexWorker.on('failed', (job, err) => {
  console.error(`[SemanticWorker] Job ${job?.id} failed. Reason:`, err.message);
});

console.log(`[SemanticWorker] Registered worker on queue: ${SEMANTIC_INDEX_QUEUE_NAME}`);
