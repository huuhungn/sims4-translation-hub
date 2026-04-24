import { Job, Worker } from 'bullmq';
import { getRedisConnection, SEMANTIC_INDEX_QUEUE_NAME, type SemanticIndexJobData } from '@/lib/queue';
import {
  removeSemanticMemoryByTranslationId,
  syncSemanticMemoryForTranslation,
} from '@/services/semantic-memory.service';

export const semanticIndexWorker = new Worker<SemanticIndexJobData>(
  SEMANTIC_INDEX_QUEUE_NAME,
  async (job: Job<SemanticIndexJobData>) => {
    const { translationId, action } = job.data;

    console.log(`[SemanticWorker] Processing ${action} job ${job.id} for translation ${translationId}...`);

    if (action === 'remove') {
      await removeSemanticMemoryByTranslationId(translationId);
      return { translationId, action: 'removed' };
    }

    const result = await syncSemanticMemoryForTranslation(translationId);
    return { translationId, action: result.action };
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
