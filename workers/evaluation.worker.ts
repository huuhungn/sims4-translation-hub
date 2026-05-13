import { Worker, Job } from 'bullmq';
import { getRedisConnection, EVALUATION_QUEUE_NAME, EvaluationJobData } from '@/lib/queue';
import { saveTranslationContext } from '@/services/context.service';
import { evaluateTranslationCandidates } from '@/services/evaluation.service';
import { evaluateWorkspaceOptionsBatch } from '@/services/evaluation.service';
import { generateFallbackTranslation } from '@/services/generation.service';
import {
  applyCandidateEvaluationResult,
  applyGeneratedFallbackResult,
  getTranslationForEvaluation,
  listTranslationsForBatchTranslation,
  markCandidateEvaluationFailure,
} from '@/services/translation.service';
import {
  finalizeWorkspaceOptionEvaluations,
  listWorkspaceOptions,
  recordWorkspaceOptionEvaluationScore,
} from '@/services/translation-suggestions.service';
import { env } from '@/lib/env';
import {
  assertJobNotCancelled,
  clearJobCancellation,
  isJobCancellationError,
} from '@/lib/job-cancellation';

const evaluationWorkerConcurrency = Math.max(1, env.EVALUATION_CONCURRENCY);

type EvaluationProgress = {
  stage: string;
  translationId: number;
  completed: number;
  total: number;
  message?: string;
  optionKey?: string;
  expectedTimeoutMs?: number;
  elapsedMs: number;
  startedAt: string;
};

async function updateEvaluationProgress(
  job: Job<EvaluationJobData>,
  startedAtMs: number,
  progress: Omit<EvaluationProgress, 'elapsedMs' | 'startedAt'>
) {
  const payload: EvaluationProgress = {
    ...progress,
    elapsedMs: Date.now() - startedAtMs,
    startedAt: new Date(startedAtMs).toISOString(),
  };

  try {
    await job.updateProgress(payload);
  } catch (error) {
    console.warn(`[Worker] Job ${job.id}: failed to update evaluation progress.`, error);
  }
}

export const evaluationWorker = new Worker<EvaluationJobData>(
  EVALUATION_QUEUE_NAME,
  async (job: Job<EvaluationJobData>) => {
    const { translationId } = job.data;
    const jobId = String(job.id ?? '');
    const startedAtMs = Date.now();

    console.log(`[Worker] Processing evaluation job ${job.id} for translation ${translationId}...`);
    await updateEvaluationProgress(job, startedAtMs, {
      stage: 'loading_translation',
      translationId,
      completed: 0,
      total: 1,
      message: 'Loading translation row',
    });

    const translation = await getTranslationForEvaluation(translationId);
    const optionTranslation =
      translation ??
      (await listTranslationsForBatchTranslation([translationId])).map((row) => ({
        ...row,
        candidates: [],
        candidateScores: null,
      }))[0] ??
      null;

    if (!optionTranslation) {
      console.log(`[Worker] Job ${job.id}: translation ${translationId} was not found. Skipping.`);
      await updateEvaluationProgress(job, startedAtMs, {
        stage: 'skipped',
        translationId,
        completed: 1,
        total: 1,
        message: 'Translation not found',
      });
      await clearJobCancellation(EVALUATION_QUEUE_NAME, jobId);
      return { skipped: true, reason: 'Translation not found' };
    }

    try {
      await assertJobNotCancelled(EVALUATION_QUEUE_NAME, jobId);
      const workspaceOptions = await listWorkspaceOptions(translationId);
      const evaluableOptions = workspaceOptions.filter(
        (option) => (option.status === 'ready' || option.status === 'failed') && option.suggestedText.trim().length > 0
      );

      if (evaluableOptions.length > 0) {
        const evaluated = [];
        console.log(
          `[Worker] Job ${job.id}: evaluating ${evaluableOptions.length} workspace option(s) for translation ${translationId}.`
        );
        await updateEvaluationProgress(job, startedAtMs, {
          stage: 'building_context',
          translationId,
          completed: 0,
          total: evaluableOptions.length,
          message: 'Building shared evaluation context',
        });

        await assertJobNotCancelled(EVALUATION_QUEUE_NAME, jobId);
        const batchResults = await evaluateWorkspaceOptionsBatch(optionTranslation, evaluableOptions, {
          onLlmQueueWaitStart: async () => {
            await updateEvaluationProgress(job, startedAtMs, {
              stage: 'waiting_for_ollama_slot',
              translationId,
              completed: 0,
              total: evaluableOptions.length,
              message: 'Waiting for local Ollama slot',
              expectedTimeoutMs: env.EVALUATION_LLM_TIMEOUT_MS,
            });
          },
          onLlmBatchStart: async () => {
            await updateEvaluationProgress(job, startedAtMs, {
              stage: 'evaluating_options_batch',
              translationId,
              completed: 0,
              total: evaluableOptions.length,
              message: `Evaluating ${evaluableOptions.length} options in one AI pass`,
              expectedTimeoutMs: env.EVALUATION_LLM_TIMEOUT_MS,
            });
          },
        });

        for (const [index, optionResult] of batchResults.entries()) {
          await assertJobNotCancelled(EVALUATION_QUEUE_NAME, jobId);
          const result = optionResult.result;
          await updateEvaluationProgress(job, startedAtMs, {
            stage: 'recording_scores',
            translationId,
            completed: index,
            total: batchResults.length,
            optionKey: optionResult.optionKey,
            message: `Recording score ${index + 1} of ${batchResults.length}`,
          });
          const scored = await recordWorkspaceOptionEvaluationScore({
            translationId,
            optionKey: optionResult.optionKey,
            suggestedText: optionResult.suggestedText,
            score: result.score,
            scorePercent: result.scorePercent,
            reasoning: result.reasoning,
            rubric: result.rubric,
            riskFlags: result.riskFlags,
            languageStatus: result.languageStatus,
            formatStatus: result.formatStatus,
            autoApproveEligible: result.autoApproveEligible,
            autoApproveBlockedReason: result.autoApproveBlockedReason,
            evaluationVersion: result.evaluationVersion,
            promptHash: result.promptHash,
            modelName: result.modelName,
            contextPackHash: result.contextPackHash,
            evaluatedAt: result.evaluatedAt,
            ragTrustLevel: result.ragTrustLevel,
            ragEvidenceSummary: result.ragEvidenceSummary,
            evidenceWarnings: result.evidenceWarnings,
            qualityWarnings: result.qualityWarnings,
            operationalWarnings: result.operationalWarnings,
            rerankUsed: result.rerankUsed,
            retrievalVersion: result.retrievalVersion,
            contextCompleteness: result.contextCompleteness,
            evaluatedBy: 'system',
          });
          evaluated.push({
            optionKey: scored.optionKey,
            score: scored.score,
            scorePercent: scored.scorePercent,
          });
          await updateEvaluationProgress(job, startedAtMs, {
            stage: 'recording_scores',
            translationId,
            completed: index + 1,
            total: batchResults.length,
            optionKey: optionResult.optionKey,
            message: `Recorded score ${index + 1} of ${batchResults.length}`,
          });
        }

        console.log(
          `[Worker] Job ${job.id}: completed option evaluation for translation ${translationId} in ${Date.now() - startedAtMs}ms.`
        );
        await updateEvaluationProgress(job, startedAtMs, {
          stage: 'finalizing',
          translationId,
          completed: evaluated.length,
          total: evaluableOptions.length,
          message: 'Finalizing recommendation and auto-approve checks',
        });
        const finalization = await finalizeWorkspaceOptionEvaluations({
          translationId,
          evaluatedBy: 'system',
          autoApprove: true,
        });
        await clearJobCancellation(EVALUATION_QUEUE_NAME, jobId);
        return {
          translationId,
          evaluatedOptions: evaluated.length,
          scores: evaluated,
          recommendedOptionKey: finalization.recommendedOptionKey,
          autoApprovedOptionKey: finalization.autoApprovedOptionKey,
          closeTie: finalization.closeTie,
        };
      }

      if (!translation || translation.candidates.length === 0) {
        console.log(`[Worker] Job ${job.id}: no options or legacy candidates found for translation ${translationId}. Skipping.`);
        await updateEvaluationProgress(job, startedAtMs, {
          stage: 'skipped',
          translationId,
          completed: 1,
          total: 1,
          message: 'No candidates to evaluate',
        });
        await clearJobCancellation(EVALUATION_QUEUE_NAME, jobId);
        return { skipped: true, reason: 'No candidates to evaluate' };
      }

      await assertJobNotCancelled(EVALUATION_QUEUE_NAME, jobId);
      await updateEvaluationProgress(job, startedAtMs, {
        stage: 'saving_context',
        translationId,
        completed: 0,
        total: 3,
        message: 'Saving translation context',
      });
      await saveTranslationContext(translation.instanceId, translation.englishText, {
        translationId: translation.id,
        fileId: translation.fileId,
      });

      await assertJobNotCancelled(EVALUATION_QUEUE_NAME, jobId);
      await updateEvaluationProgress(job, startedAtMs, {
        stage: 'evaluating_candidates',
        translationId,
        completed: 1,
        total: 3,
        message: 'Scoring legacy candidates',
      });
      const evaluation = await evaluateTranslationCandidates(translation);
      await assertJobNotCancelled(EVALUATION_QUEUE_NAME, jobId);
      let updateResult;
      let fallbackGenerated = false;

      if (evaluation.bestScore < env.AI_CONFIDENCE_THRESHOLD) {
        try {
          await assertJobNotCancelled(EVALUATION_QUEUE_NAME, jobId);
          await updateEvaluationProgress(job, startedAtMs, {
            stage: 'generating_fallback',
            translationId,
            completed: 2,
            total: 3,
            message: 'Generating fallback translation',
          });
          const generatedText = await generateFallbackTranslation(translation);
          await assertJobNotCancelled(EVALUATION_QUEUE_NAME, jobId);
          updateResult = await applyGeneratedFallbackResult(translation.id, {
            generatedText,
            bestScore: evaluation.bestScore,
            bestReasoning: evaluation.bestReasoning,
            candidateScores: evaluation.candidateScores,
          });
          fallbackGenerated = true;
        } catch (fallbackError) {
          if (isJobCancellationError(fallbackError)) {
            throw fallbackError;
          }

          console.warn(
            `[Worker] Fallback generation failed for translation ${translationId}. Using evaluated candidate instead.`,
            fallbackError
          );
          await updateEvaluationProgress(job, startedAtMs, {
            stage: 'applying_candidate_result',
            translationId,
            completed: 2,
            total: 3,
            message: 'Applying best candidate after fallback failed',
          });
          await assertJobNotCancelled(EVALUATION_QUEUE_NAME, jobId);
          updateResult = await applyCandidateEvaluationResult(translation.id, evaluation);
        }
      } else {
        await assertJobNotCancelled(EVALUATION_QUEUE_NAME, jobId);
        await updateEvaluationProgress(job, startedAtMs, {
          stage: 'applying_candidate_result',
          translationId,
          completed: 2,
          total: 3,
          message: 'Applying best candidate',
        });
        updateResult = await applyCandidateEvaluationResult(translation.id, evaluation);
      }

      await updateEvaluationProgress(job, startedAtMs, {
        stage: 'completed',
        translationId,
        completed: 3,
        total: 3,
        message: 'Evaluation complete',
      });
      console.log(`[Worker] Job ${job.id}: finished translation ${translationId} in ${Date.now() - startedAtMs}ms.`);
      await clearJobCancellation(EVALUATION_QUEUE_NAME, jobId);
      return {
        translationId,
        winningCandidateIndex: evaluation.winningCandidateIndex,
        bestScore: evaluation.bestScore,
        finalStatus: updateResult.status,
        fallbackGenerated,
      };
    } catch (error) {
      const reason =
        error instanceof Error ? error.message : 'Unknown evaluation failure while scoring translation candidates.';
      if (isJobCancellationError(error)) {
        await updateEvaluationProgress(job, startedAtMs, {
          stage: 'stopped',
          translationId,
          completed: 0,
          total: 1,
          message: reason,
        });
        job.discard();
        await clearJobCancellation(EVALUATION_QUEUE_NAME, jobId);
        throw error;
      }

      await updateEvaluationProgress(job, startedAtMs, {
        stage: 'failed',
        translationId,
        completed: 0,
        total: 1,
        message: reason,
      });
      await markCandidateEvaluationFailure(optionTranslation.id, reason);
      throw error;
    }
  },
  {
    connection: getRedisConnection(),
    concurrency: evaluationWorkerConcurrency,
  }
);

evaluationWorker.on('completed', (job) => {
  console.log(`[Worker] Job ${job.id} completed successfully.`);
});

evaluationWorker.on('progress', (job, progress) => {
  if (!progress || typeof progress !== 'object' || Array.isArray(progress)) {
    console.log(`[Worker] Job ${job.id} progress:`, progress);
    return;
  }

  const record = progress as Partial<EvaluationProgress>;
  const completed = Number(record.completed);
  const total = Number(record.total);
  const progressText =
    Number.isFinite(completed) && Number.isFinite(total) && total > 0 ? `${completed}/${total}` : 'in progress';
  console.log(`[Worker] Job ${job.id} ${record.stage ?? 'progress'}: ${progressText}`);
});

evaluationWorker.on('failed', (job, err) => {
  console.error(`[Worker] Job ${job?.id} failed. Reason:`, err.message);
});

console.log(
  `[Worker] Registered evaluation worker on queue: ${EVALUATION_QUEUE_NAME} (Concurrency: ${evaluationWorkerConcurrency})`
);
