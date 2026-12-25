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
import {
  assertJobNotCancelled,
  clearJobCancellation,
  isJobCancellationError,
} from '@/lib/job-cancellation';
import { env } from '@/lib/env';
import { getTranslationDraftModelName, getTranslationDraftProfile } from '@/lib/translation-draft-model';
import { getConfiguredChatRuntimeModelName } from '@/services/ollama.service';

async function updateBatchTranslateProgress(
  job: Job<WorkspaceBatchTranslateJobData>,
  progress: Record<string, unknown>
) {
  try {
    await job.updateProgress(progress);
  } catch (error) {
    console.warn(`[BatchTranslateWorker] Job ${job.id}: failed to update progress.`, error);
  }
}

/** Kept in the job data, because a failed job is retried and the next attempt must know these rows too. */
async function recordAppliedTranslation(job: Job<WorkspaceBatchTranslateJobData>, translationId: number) {
  const appliedTranslationIds = [...new Set([...(job.data.appliedTranslationIds ?? []), translationId])];
  try {
    await job.updateData({ ...job.data, appliedTranslationIds }); // sets job.data before it writes to Redis
  } catch (error) {
    console.warn(`[BatchTranslateWorker] Job ${job.id}: failed to record applied translation ${translationId}.`, error);
  }
}

async function markNotAppliedRows(
  job: Job<WorkspaceBatchTranslateJobData>,
  translations: Array<{ id: number }>,
  reason: string
) {
  const applied = new Set(job.data.appliedTranslationIds);
  await Promise.all(
    translations
      .filter((translation) => !applied.has(translation.id))
      .map((translation) => markBatchTranslationFailure(translation.id, reason))
  );
}

export const batchTranslateWorker = new Worker<WorkspaceBatchTranslateJobData>(
  WORKSPACE_BATCH_TRANSLATE_QUEUE_NAME,
  async (job: Job<WorkspaceBatchTranslateJobData>) => {
    const { translationIds } = job.data;
    const draftModelName = getTranslationDraftModelName(job.data.draftModelName);
    const runtimeModelName = getConfiguredChatRuntimeModelName(draftModelName);
    const draftProfile = getTranslationDraftProfile(draftModelName);
    const jobId = String(job.id ?? '');
    const startedAtMs = Date.now();
    console.log(
      `[BatchTranslateWorker] Processing job ${job.id} for translations: ${translationIds.join(', ')}`
    );

    await updateBatchTranslateProgress(job, {
      stage: 'loading_translations',
      completed: 0,
      total: translationIds.length,
      draftModelName: runtimeModelName,
      draftProfile,
      elapsedMs: Date.now() - startedAtMs,
    });

    const translations = await listTranslationsForBatchTranslation(translationIds);
    if (translations.length === 0) {
      await clearJobCancellation(WORKSPACE_BATCH_TRANSLATE_QUEUE_NAME, jobId);
      return {
        skipped: true,
        reason: 'No eligible translations found for this chunk.',
      };
    }

    try {
      await assertJobNotCancelled(WORKSPACE_BATCH_TRANSLATE_QUEUE_NAME, jobId);
      const results = await generateBatchTranslationsWithFallback(
        translations,
        {
          onContextRowStart: async (completed, total, translationId) => {
            await updateBatchTranslateProgress(job, {
              stage: 'building_context',
              completed,
              total,
              translationId,
              draftModelName: runtimeModelName,
              draftProfile,
              message: `Building translation context ${Math.min(completed + 1, total)}/${total}`,
              elapsedMs: Date.now() - startedAtMs,
            });
          },
          onContextRowComplete: async (completed, total, translationId) => {
            await updateBatchTranslateProgress(job, {
              stage: 'building_context',
              completed,
              total,
              translationId,
              draftModelName: runtimeModelName,
              draftProfile,
              message: `Built translation context ${completed}/${total}`,
              elapsedMs: Date.now() - startedAtMs,
            });
          },
          onLlmQueueWaitStart: async () => {
            await updateBatchTranslateProgress(job, {
              stage: 'waiting_for_chat_slot',
              completed: translations.length,
              total: translations.length,
              draftModelName: runtimeModelName,
              draftProfile,
              message: 'Waiting for chat provider slot',
              elapsedMs: Date.now() - startedAtMs,
            });
          },
          onLlmStart: async () => {
            await updateBatchTranslateProgress(job, {
              stage: 'generating_batch',
              completed: translations.length,
              total: translations.length,
              draftModelName: runtimeModelName,
              draftProfile,
              message: `Generating batch translations with ${runtimeModelName}`,
              elapsedMs: Date.now() - startedAtMs,
            });
          },
          onLlmHeartbeat: async (llmElapsedMs) => {
            await updateBatchTranslateProgress(job, {
              stage: 'generating_batch',
              completed: translations.length,
              total: translations.length,
              draftModelName: runtimeModelName,
              draftProfile,
              message: `Generating batch translations with ${runtimeModelName} (${Math.round(llmElapsedMs / 1000)}s)`,
              llmElapsedMs,
              elapsedMs: Date.now() - startedAtMs,
            });
          },
          onFallbackRowStart: async (completed, total, translationId) => {
            await updateBatchTranslateProgress(job, {
              stage: 'generating_fallback',
              completed,
              total,
              translationId,
              draftModelName: runtimeModelName,
              draftProfile,
              message: `Generating fallback translation with ${runtimeModelName} ${Math.min(completed + 1, total)}/${total}`,
              elapsedMs: Date.now() - startedAtMs,
            });
          },
          onFallbackRowComplete: async (completed, total, translationId) => {
            await updateBatchTranslateProgress(job, {
              stage: 'generating_fallback',
              completed,
              total,
              translationId,
              draftModelName: runtimeModelName,
              draftProfile,
              message: `Generated fallback translation with ${runtimeModelName} ${completed}/${total}`,
              elapsedMs: Date.now() - startedAtMs,
            });
          },
        },
        { draftModelName }
      );

      for (const [index, result] of results.entries()) {
        await assertJobNotCancelled(WORKSPACE_BATCH_TRANSLATE_QUEUE_NAME, jobId);
        await applyBatchGeneratedSuggestion(result.translationId, {
          aiSuggestion: result.text,
          evaluationReason: `${result.reasoning} Draft model: ${result.modelName} (${result.draftProfile}).`,
          validation: result.validation,
        });
        await recordAppliedTranslation(job, result.translationId);
        await updateBatchTranslateProgress(job, {
          stage: 'applying_results',
          completed: index + 1,
          total: results.length,
          translationId: result.translationId,
          draftModelName: result.modelName,
          draftProfile: result.draftProfile,
          elapsedMs: Date.now() - startedAtMs,
        });
      }

      await updateBatchTranslateProgress(job, {
        stage: 'completed',
        completed: results.length,
        total: results.length,
        draftModelName: runtimeModelName,
        draftProfile,
        elapsedMs: Date.now() - startedAtMs,
      });
      await clearJobCancellation(WORKSPACE_BATCH_TRANSLATE_QUEUE_NAME, jobId);

      return {
        processed: results.length,
      };
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : 'Unknown batch translation failure.';
      if (isJobCancellationError(error)) {
        await updateBatchTranslateProgress(job, {
          stage: 'stopped',
          completed: 0,
          total: translations.length,
          message: reason,
          elapsedMs: Date.now() - startedAtMs,
        });
        await markNotAppliedRows(job, translations, reason);
        job.discard();
        await clearJobCancellation(WORKSPACE_BATCH_TRANSLATE_QUEUE_NAME, jobId);
        throw error;
      }

      console.error(
        `[BatchTranslateWorker] Job ${job.id} failed for translations ${translationIds.join(', ')}.`,
        error
      );

      await markNotAppliedRows(job, translations, `Batch AI translation failed for this chunk. ${reason}`);

      throw error;
    }
  },
  {
    connection: getRedisConnection(),
    concurrency: Math.max(1, env.WORKER_CONCURRENCY),
  }
);

batchTranslateWorker.on('completed', (job) => {
  console.log(`[BatchTranslateWorker] Job ${job.id} completed successfully.`);
});

batchTranslateWorker.on('failed', (job, err) => {
  console.error(`[BatchTranslateWorker] Job ${job?.id} failed. Reason:`, err.message);
});

console.log(`[BatchTranslateWorker] Registered worker on queue: ${WORKSPACE_BATCH_TRANSLATE_QUEUE_NAME}`);
