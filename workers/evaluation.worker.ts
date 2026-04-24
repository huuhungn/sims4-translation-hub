import { Worker, Job } from 'bullmq';
import { getRedisConnection, EVALUATION_QUEUE_NAME, EvaluationJobData } from '@/lib/queue';
import { saveTranslationContext } from '@/services/context.service';
import { evaluateTranslationCandidates } from '@/services/evaluation.service';
import { generateFallbackTranslation } from '@/services/generation.service';
import {
  applyCandidateEvaluationResult,
  applyGeneratedFallbackResult,
  getTranslationForEvaluation,
  markCandidateEvaluationFailure,
} from '@/services/translation.service';
import { env } from '@/lib/env';

export const evaluationWorker = new Worker<EvaluationJobData>(
  EVALUATION_QUEUE_NAME,
  async (job: Job<EvaluationJobData>) => {
    const { translationId } = job.data;

    console.log(`[Worker] Processing evaluation job ${job.id} for translation ${translationId}...`);

    const translation = await getTranslationForEvaluation(translationId);

    if (!translation || translation.candidates.length === 0) {
      console.log(`[Worker] Job ${job.id}: no candidates found for translation ${translationId}. Skipping.`);
      return { skipped: true, reason: 'No candidates to evaluate' };
    }

    try {
      await saveTranslationContext(translation.instanceId, translation.englishText, {
        translationId: translation.id,
        fileId: translation.fileId,
      });

      const evaluation = await evaluateTranslationCandidates(translation);
      let updateResult;
      let fallbackGenerated = false;

      if (evaluation.bestScore < env.AI_CONFIDENCE_THRESHOLD) {
        try {
          const generatedText = await generateFallbackTranslation(translation);
          updateResult = await applyGeneratedFallbackResult(translation.id, {
            generatedText,
            bestScore: evaluation.bestScore,
            bestReasoning: evaluation.bestReasoning,
            candidateScores: evaluation.candidateScores,
          });
          fallbackGenerated = true;
        } catch (fallbackError) {
          console.warn(
            `[Worker] Fallback generation failed for translation ${translationId}. Using evaluated candidate instead.`,
            fallbackError
          );
          updateResult = await applyCandidateEvaluationResult(translation.id, evaluation);
        }
      } else {
        updateResult = await applyCandidateEvaluationResult(translation.id, evaluation);
      }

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
      await markCandidateEvaluationFailure(translation.id, reason);
      throw error;
    }
  },
  {
    connection: getRedisConnection(),
    concurrency: Number(process.env.WORKER_CONCURRENCY) || 5,
  }
);

evaluationWorker.on('completed', (job) => {
  console.log(`[Worker] Job ${job.id} completed successfully.`);
});

evaluationWorker.on('failed', (job, err) => {
  console.error(`[Worker] Job ${job?.id} failed. Reason:`, err.message);
});

console.log(
  `[Worker] Registered evaluation worker on queue: ${EVALUATION_QUEUE_NAME} (Concurrency: ${Number(process.env.WORKER_CONCURRENCY) || 5})`
);
