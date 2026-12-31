import { Job, Worker } from 'bullmq';
import {
  getRedisConnection,
  WORKSPACE_AI_GENERATION_QUEUE_NAME,
  type WorkspaceAiGenerationJobData,
} from '@/lib/queue';
import { generateFallbackTranslationWithMetadata, type GenerationRuntimeHooks } from '@/services/generation.service';
import { refineSuggestionFromFeedback } from '@/services/suggestion-refine.service';
import { listTranslationsForBatchTranslation } from '@/services/translation.service';
import {
  completeProcessingAiSuggestion,
  failProcessingAiSuggestion,
} from '@/services/translation-suggestions.service';
import {
  assertJobNotCancelled,
  clearJobCancellation,
  isJobCancellationError,
} from '@/lib/job-cancellation';
import { env } from '@/lib/env';
import { getTranslationDraftModelName, getTranslationDraftProfile } from '@/lib/translation-draft-model';
import { getConfiguredChatRuntimeModelName, runWithLocalAiPriority } from '@/services/ollama.service';

async function updateWorkspaceAiGenerationProgress(
  job: Job<WorkspaceAiGenerationJobData>,
  progress: Record<string, unknown>
) {
  try {
    await job.updateProgress(progress);
  } catch (error) {
    console.warn(`[WorkspaceAiGenerationWorker] Job ${job.id}: failed to update progress.`, error);
  }
}

async function processWorkspaceAiGenerationJob(job: Job<WorkspaceAiGenerationJobData>) {
  const { translationId, suggestionId, editorId, refine } = job.data;
  const draftModelName = getTranslationDraftModelName(job.data.draftModelName);
  const runtimeModelName = getConfiguredChatRuntimeModelName(draftModelName);
  const draftProfile = getTranslationDraftProfile(draftModelName);
  const jobId = String(job.id ?? '');
  const startedAtMs = Date.now();
  console.log(`[WorkspaceAiGenerationWorker] Processing translation ${translationId} via suggestion ${suggestionId}.`);

  try {
    await assertJobNotCancelled(WORKSPACE_AI_GENERATION_QUEUE_NAME, jobId);
    await updateWorkspaceAiGenerationProgress(job, {
      stage: 'loading_translation',
      translationId,
      completed: 0,
      total: 3,
      draftModelName: runtimeModelName,
      draftProfile,
      elapsedMs: Date.now() - startedAtMs,
    });

    const [translation] = await listTranslationsForBatchTranslation([translationId]);
    if (!translation) {
      const reason = `Translation ${translationId} was not found for AI generation.`;
      await failProcessingAiSuggestion({
        suggestionId,
        reason,
        failedBy: editorId,
      });
      return { skipped: true, reason };
    }

    await assertJobNotCancelled(WORKSPACE_AI_GENERATION_QUEUE_NAME, jobId);
    const runtime: GenerationRuntimeHooks = {
      onLlmQueueWaitStart: async () => {
        await updateWorkspaceAiGenerationProgress(job, {
          stage: 'waiting_for_chat_slot',
          translationId,
          completed: 1,
          total: 3,
          draftModelName: runtimeModelName,
          draftProfile,
          message: 'Waiting for chat provider slot',
          elapsedMs: Date.now() - startedAtMs,
        });
      },
      onLlmStart: async () => {
        await updateWorkspaceAiGenerationProgress(job, {
          stage: 'generating_suggestion',
          translationId,
          completed: 1,
          total: 3,
          draftModelName: runtimeModelName,
          draftProfile,
          message: `Generating AI suggestion with ${runtimeModelName}`,
          elapsedMs: Date.now() - startedAtMs,
        });
      },
      draftModelName,
    };
    const generated = refine
      ? await refineSuggestionFromFeedback({ ...refine, englishText: translation.englishText }, runtime)
      : await generateFallbackTranslationWithMetadata({
          id: translation.id,
          instanceId: translation.instanceId,
          projectId: translation.projectId,
          fileId: translation.fileId,
          dlcTag: translation.dlcTag,
          categoryTag: translation.categoryTag,
          englishText: translation.englishText,
          vietnameseText: translation.vietnameseText,
          aiSuggestion: translation.aiSuggestion,
          status: translation.status,
          candidates: [],
          candidateScores: null,
        }, runtime);

    await assertJobNotCancelled(WORKSPACE_AI_GENERATION_QUEUE_NAME, jobId);
    await updateWorkspaceAiGenerationProgress(job, {
      stage: 'saving_suggestion',
      translationId,
      completed: 2,
      total: 3,
      draftModelName: generated.modelName,
      draftProfile: generated.draftProfile,
      elapsedMs: Date.now() - startedAtMs,
    });

    await completeProcessingAiSuggestion({
      suggestionId,
      suggestedText: generated.text,
      evaluationReason: refine
        ? `Refined from suggestion #${refine.suggestionId} with the judge's error list. Draft model: ${generated.modelName} (${generated.draftProfile}).`
        : generated.provider === 'approved_memory'
          ? `Single-row AI suggestion reused an exact approved-memory match (${generated.draftProfile}).`
          : `Single-row AI suggestion generated. Draft model: ${generated.modelName} (${generated.draftProfile}).`,
      completedBy: editorId,
      refinedFromSuggestionId: refine?.suggestionId,
    });

    await updateWorkspaceAiGenerationProgress(job, {
      stage: 'completed',
      translationId,
      completed: 3,
      total: 3,
      draftModelName: generated.modelName,
      draftProfile: generated.draftProfile,
      elapsedMs: Date.now() - startedAtMs,
    });
    await clearJobCancellation(WORKSPACE_AI_GENERATION_QUEUE_NAME, jobId);

    return {
      translationId,
      suggestionId,
      generated: true,
    };
  } catch (error) {
    if (isJobCancellationError(error)) {
      const reason = error.message || 'AI job stopped by user.';
      await failProcessingAiSuggestion({
        suggestionId,
        reason,
        failedBy: editorId,
      });
      await updateWorkspaceAiGenerationProgress(job, {
        stage: 'stopped',
        translationId,
        completed: 0,
        total: 1,
        message: reason,
        elapsedMs: Date.now() - startedAtMs,
      });
      job.discard();
      await clearJobCancellation(WORKSPACE_AI_GENERATION_QUEUE_NAME, jobId);
      throw error;
    }

    const reason = error instanceof Error ? error.message : 'Unknown AI generation failure.';
    const maxAttempts = typeof job.opts.attempts === 'number' && job.opts.attempts > 0 ? job.opts.attempts : 1;
    const isFinalAttempt = job.attemptsMade + 1 >= maxAttempts;

    if (isFinalAttempt) {
      await failProcessingAiSuggestion({
        suggestionId,
        reason,
        failedBy: editorId,
      });
    } else {
      console.warn(
        `[WorkspaceAiGenerationWorker] Job ${job.id} failed attempt ${job.attemptsMade + 1}/${maxAttempts}; retrying without marking suggestion failed.`,
        reason
      );
    }
    throw error;
  }
}

export const workspaceAiGenerationWorker = new Worker<WorkspaceAiGenerationJobData>(
  WORKSPACE_AI_GENERATION_QUEUE_NAME,
  // A person is waiting on this one suggestion: let its local AI calls pass queued bulk and evaluation calls.
  (job: Job<WorkspaceAiGenerationJobData>) =>
    runWithLocalAiPriority('interactive', () => processWorkspaceAiGenerationJob(job)),
  {
    connection: getRedisConnection(),
    concurrency: Math.max(1, env.WORKER_CONCURRENCY),
  }
);

workspaceAiGenerationWorker.on('completed', (job) => {
  console.log(`[WorkspaceAiGenerationWorker] Job ${job.id} completed.`);
});

workspaceAiGenerationWorker.on('failed', (job, err) => {
  console.error(`[WorkspaceAiGenerationWorker] Job ${job?.id ?? 'unknown'} failed. Reason:`, err.message);
});

console.log(`[WorkspaceAiGenerationWorker] Registered worker on queue: ${WORKSPACE_AI_GENERATION_QUEUE_NAME}`);
