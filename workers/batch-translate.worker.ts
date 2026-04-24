import { Job, Worker } from 'bullmq';
import {
  getRedisConnection,
  WORKSPACE_BATCH_TRANSLATE_QUEUE_NAME,
  type WorkspaceBatchTranslateJobData,
} from '@/lib/queue';
import { generateBatchTranslationsWithFallback } from '@/services/batch-translation.service';
import {
  applyBatchGeneratedSuggestion,
  listTranslationsForBatchTranslation,
  markBatchTranslationFailure,
} from '@/services/translation.service';

export const batchTranslateWorker = new Worker<WorkspaceBatchTranslateJobData>(
  WORKSPACE_BATCH_TRANSLATE_QUEUE_NAME,
  async (job: Job<WorkspaceBatchTranslateJobData>) => {
    const { translationIds } = job.data;
    console.log(
      `[BatchTranslateWorker] Processing job ${job.id} for translations: ${translationIds.join(', ')}`
    );

    const translations = await listTranslationsForBatchTranslation(translationIds);
    if (translations.length === 0) {
      return {
        skipped: true,
        reason: 'No eligible translations found for this chunk.',
      };
    }

    try {
      const results = await generateBatchTranslationsWithFallback(translations);

      for (const result of results) {
        await applyBatchGeneratedSuggestion(result.translationId, {
          aiSuggestion: result.text,
          evaluationReason: result.reasoning,
        });
      }

      return {
        processed: results.length,
      };
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : 'Unknown batch translation failure.';
      console.error(
        `[BatchTranslateWorker] Job ${job.id} failed for translations ${translationIds.join(', ')}.`,
        error
      );

      await Promise.all(
        translations.map((translation) =>
          markBatchTranslationFailure(
            translation.id,
            `Batch AI translation failed for this chunk. ${reason}`
          )
        )
      );

      throw error;
    }
  },
  {
    connection: getRedisConnection(),
    concurrency: Math.max(1, Math.floor((Number(process.env.WORKER_CONCURRENCY) || 5) / 2)),
  }
);

batchTranslateWorker.on('completed', (job) => {
  console.log(`[BatchTranslateWorker] Job ${job.id} completed successfully.`);
});

batchTranslateWorker.on('failed', (job, err) => {
  console.error(`[BatchTranslateWorker] Job ${job?.id} failed. Reason:`, err.message);
});

console.log(`[BatchTranslateWorker] Registered worker on queue: ${WORKSPACE_BATCH_TRANSLATE_QUEUE_NAME}`);
