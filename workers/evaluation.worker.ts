import { Worker, Job } from 'bullmq';
import { getRedisConnection, EVALUATION_QUEUE_NAME, EvaluationJobData } from '@/lib/queue';
import { saveTranslationContext } from '@/services/context.service';
import {
  EVALUATION_RAG_BUDGET_PROFILE,
  evaluateTranslationCandidates,
  evaluateWorkspaceOptionsBatch,
  getEvaluationWorkspaceBatchLlmTimeoutMs,
} from '@/services/evaluation.service';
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
  clearWorkspaceEvaluationScores,
} from '@/services/translation-suggestions.service';
import { env } from '@/lib/env';
import {
  assertJobNotCancelled,
  clearJobCancellation,
  isJobCancellationError,
} from '@/lib/job-cancellation';
import {
  createRagSourceCircuitBreaker,
  type RagRetrievalBudgetProfile,
  type RagSourceCircuitBreaker,
  type RagSourceCircuitSnapshot,
} from '@/services/rag-retrieval.service';
import { decodeSimsText } from '@/lib/textUtils';

const evaluationWorkerConcurrency = Math.max(1, env.EVALUATION_CONCURRENCY);
const EVALUATION_RAG_CIRCUIT_THRESHOLDS = {
  dictionary_vector_lexical: 1,
  cross_encoder_rerank: 1,
} as const;
const LONG_SOURCE_MANUAL_REVIEW_MIN_LENGTH = 1_800;
const ROW_TIMEOUT_LONG_SOURCE_MANUAL_REVIEW_MIN_LENGTH = 1_200;

function createEvaluationRagSourceCircuitBreaker(): RagSourceCircuitBreaker {
  return createRagSourceCircuitBreaker({ thresholds: EVALUATION_RAG_CIRCUIT_THRESHOLDS });
}

function asPositiveRowTimeout(value: unknown): number | null {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 10_000) return null;
  return Math.min(10 * 60_000, Math.floor(parsed));
}

function getRowLlmTimeouts(rowTimeoutMs: number | null): { batch: number; retry: number } {
  if (!rowTimeoutMs) {
    return {
      batch: getEvaluationWorkspaceBatchLlmTimeoutMs(),
      retry: Math.min(getEvaluationWorkspaceBatchLlmTimeoutMs(), 45_000),
    };
  }

  return {
    batch: Math.min(getEvaluationWorkspaceBatchLlmTimeoutMs(), Math.max(10_000, Math.floor(rowTimeoutMs * 0.35))),
    retry: Math.min(45_000, Math.max(5_000, Math.floor(rowTimeoutMs * 0.15))),
  };
}

function getRowRagBudgetProfile(rowTimeoutMs: number | null): RagRetrievalBudgetProfile {
  if (!rowTimeoutMs) return EVALUATION_RAG_BUDGET_PROFILE;
  return {
    label: 'evaluation_row_deadline',
    criticalSourceTimeoutMs: Math.min(5_000, Math.max(2_000, Math.floor(rowTimeoutMs * 0.08))),
    optionalSourceTimeoutMs: Math.min(1_500, Math.max(750, Math.floor(rowTimeoutMs * 0.025))),
    dictionaryVectorTimeoutMs: Math.min(1_500, Math.max(750, Math.floor(rowTimeoutMs * 0.025))),
    rerankTimeoutMs: Math.min(1_000, Math.max(500, Math.floor(rowTimeoutMs * 0.015))),
    gameKnowledgeTimeoutMs: Math.min(1_500, Math.max(750, Math.floor(rowTimeoutMs * 0.025))),
  };
}

function getManualReviewReasonForSource(englishText: string, rowTimeoutMs: number | null): string | null {
  const sourceLength = decodeSimsText(englishText).trim().length;
  if (sourceLength >= LONG_SOURCE_MANUAL_REVIEW_MIN_LENGTH) {
    return `long_source_manual_review: source length ${sourceLength} exceeds the live regression LLM budget`;
  }
  if (rowTimeoutMs && sourceLength >= ROW_TIMEOUT_LONG_SOURCE_MANUAL_REVIEW_MIN_LENGTH && rowTimeoutMs <= 90_000) {
    return `row_timeout: source length ${sourceLength} is above the ${rowTimeoutMs}ms row budget`;
  }
  return null;
}

type EvaluationProgress = {
  stage: string;
  translationId: number;
  completed: number;
  total: number;
  message?: string;
  optionKey?: string;
  expectedTimeoutMs?: number;
  rowTimeoutMs?: number;
  approvalResults?: EvaluationApprovalResult[];
  approvalSummary?: EvaluationApprovalSummary;
  sourceCircuitSummary?: RagSourceCircuitSnapshot;
  contextBuildMs?: number;
  ollamaQueueWaitMs?: number;
  llmEvalMs?: number;
  parseMs?: number;
  retryMs?: number;
  finalizeMs?: number;
  totalMs?: number;
  llmAttemptCount?: number;
  llmScoredOptionCount?: number;
  deterministicScoredOptionCount?: number;
  missingLlmOptionCount?: number;
  llmFallbackReason?: string | null;
  elapsedMs: number;
  startedAt: string;
};

type EvaluationApprovalStatus = 'approved' | 'blocked' | 'skipped';

type EvaluationApprovalResult = {
  translationId: number;
  recommendedOptionKey: string | null;
  autoApprovedOptionKey: string | null;
  approvalStatus: EvaluationApprovalStatus;
  blockedReason: string | null;
};

type EvaluationApprovalSummary = {
  approved: number;
  blocked: number;
  skipped: number;
};

function summarizeApprovalResults(results: EvaluationApprovalResult[]): EvaluationApprovalSummary {
  return {
    approved: results.filter((result) => result.approvalStatus === 'approved').length,
    blocked: results.filter((result) => result.approvalStatus === 'blocked').length,
    skipped: results.filter((result) => result.approvalStatus === 'skipped').length,
  };
}

type EvaluationTimingSummary = Pick<
  EvaluationProgress,
  | 'contextBuildMs'
  | 'ollamaQueueWaitMs'
  | 'llmEvalMs'
  | 'parseMs'
  | 'retryMs'
  | 'totalMs'
  | 'llmAttemptCount'
  | 'llmScoredOptionCount'
  | 'deterministicScoredOptionCount'
  | 'missingLlmOptionCount'
  | 'llmFallbackReason'
>;

function summarizeEvaluationTiming(
  results: Awaited<ReturnType<typeof evaluateWorkspaceOptionsBatch>>
): EvaluationTimingSummary {
  const first = results[0]?.result;
  return {
    contextBuildMs: first?.contextBuildMs,
    ollamaQueueWaitMs: first?.ollamaQueueWaitMs,
    llmEvalMs: first?.llmEvalMs,
    parseMs: first?.parseMs,
    retryMs: first?.retryMs,
    totalMs: first?.totalMs,
    llmAttemptCount: first?.llmAttemptCount,
    llmScoredOptionCount: first?.llmScoredOptionCount,
    deterministicScoredOptionCount: first?.deterministicScoredOptionCount,
    missingLlmOptionCount: first?.missingLlmOptionCount,
    llmFallbackReason: first?.llmFallbackReason,
  };
}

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

type SingleEvaluationOptions = {
  autoApprove: boolean;
  forceApprove: boolean;
  jobId: string;
  startedAtMs: number;
  clearCancellationOnFinish: boolean;
  sourceCircuitBreaker: RagSourceCircuitBreaker;
  rowTimeoutMs: number | null;
  approvalResults?: EvaluationApprovalResult[];
};

async function processSingleEvaluation(
  job: Job<EvaluationJobData>,
  translationId: number,
  options: SingleEvaluationOptions
) {
    const autoApprove = options.autoApprove;
    const forceApprove = options.forceApprove;
    const jobId = options.jobId;
    const startedAtMs = options.startedAtMs;
    const clearCancellationOnFinish = options.clearCancellationOnFinish;
    const sourceCircuitBreaker = options.sourceCircuitBreaker;
    const rowTimeoutMs = options.rowTimeoutMs;
    const approvalResults = options.approvalResults;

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
      const approvalResult: EvaluationApprovalResult = {
        translationId,
        recommendedOptionKey: null,
        autoApprovedOptionKey: null,
        approvalStatus: 'skipped',
        blockedReason: 'Translation not found',
      };
      approvalResults?.push(approvalResult);
      await updateEvaluationProgress(job, startedAtMs, {
        stage: 'skipped',
        translationId,
        completed: 1,
        total: 1,
        message: 'Translation not found',
        approvalResults,
        approvalSummary: approvalResults ? summarizeApprovalResults(approvalResults) : summarizeApprovalResults([approvalResult]),
        sourceCircuitSummary: sourceCircuitBreaker.snapshot(),
      });
      if (clearCancellationOnFinish) {
        await clearJobCancellation(EVALUATION_QUEUE_NAME, jobId);
      }
      return { skipped: true, reason: 'Translation not found', ...approvalResult };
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
        await clearWorkspaceEvaluationScores({
          translationId,
          clearedBy: 'system',
        });
        await updateEvaluationProgress(job, startedAtMs, {
          stage: 'building_context',
          translationId,
          completed: 0,
          total: evaluableOptions.length,
          message: 'Building shared evaluation context',
        });

        await assertJobNotCancelled(EVALUATION_QUEUE_NAME, jobId);
        const llmTimeouts = getRowLlmTimeouts(rowTimeoutMs);
        const forceManualReviewReason = getManualReviewReasonForSource(
          optionTranslation.englishText,
          rowTimeoutMs
        );
        const batchResults = await evaluateWorkspaceOptionsBatch(optionTranslation, evaluableOptions, {
          sourceCircuitBreaker,
          ragBudgetProfile: getRowRagBudgetProfile(rowTimeoutMs),
          useForceApprovalSafetyFallback: forceApprove,
          llmTimeoutMs: llmTimeouts.batch,
          retryLlmTimeoutMs: llmTimeouts.retry,
          maxLlmOptions: rowTimeoutMs ? 2 : undefined,
          forceManualReviewReason: forceManualReviewReason ?? undefined,
          onLlmQueueWaitStart: async () => {
            await updateEvaluationProgress(job, startedAtMs, {
              stage: 'waiting_for_ollama_slot',
              translationId,
              completed: 0,
              total: evaluableOptions.length,
              message: 'Waiting for local Ollama slot',
              expectedTimeoutMs: llmTimeouts.batch,
              rowTimeoutMs: rowTimeoutMs ?? undefined,
              sourceCircuitSummary: sourceCircuitBreaker.snapshot(),
            });
          },
          onLlmBatchStart: async () => {
            await updateEvaluationProgress(job, startedAtMs, {
              stage: 'evaluating_options_batch',
              translationId,
              completed: 0,
              total: evaluableOptions.length,
              message: `Evaluating ${evaluableOptions.length} options in one AI pass`,
              expectedTimeoutMs: llmTimeouts.batch,
              rowTimeoutMs: rowTimeoutMs ?? undefined,
              sourceCircuitSummary: sourceCircuitBreaker.snapshot(),
            });
          },
        });
        const timing = summarizeEvaluationTiming(batchResults);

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
            absoluteScore: result.absoluteScore,
            relativeRank: result.relativeRank,
            qualityVerdict: result.qualityVerdict,
            reasoning: result.reasoning,
            rubric: result.rubric,
            riskFlags: result.riskFlags,
            groundingWarnings: result.groundingWarnings,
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
            contextProfile: result.contextProfile,
            contextBuildMs: result.contextBuildMs,
            ollamaQueueWaitMs: result.ollamaQueueWaitMs,
            llmEvalMs: result.llmEvalMs,
            parseMs: result.parseMs,
            retryMs: result.retryMs,
            finalizeMs: result.finalizeMs,
            totalMs: result.totalMs,
            deterministicOnly: result.deterministicOnly,
            evaluatedByLlmOptionKeys: result.evaluatedByLlmOptionKeys,
            llmAttemptCount: result.llmAttemptCount,
            llmScoredOptionCount: result.llmScoredOptionCount,
            deterministicScoredOptionCount: result.deterministicScoredOptionCount,
            missingLlmOptionCount: result.missingLlmOptionCount,
            llmFallbackReason: result.llmFallbackReason,
            evaluatedBy: 'system',
          });
          evaluated.push({
            optionKey: scored.optionKey,
            score: scored.score,
            scorePercent: scored.scorePercent,
            absoluteScore: scored.absoluteScore,
            qualityVerdict: scored.qualityVerdict,
          });
          await updateEvaluationProgress(job, startedAtMs, {
            stage: 'recording_scores',
            translationId,
            completed: index + 1,
            total: batchResults.length,
            optionKey: optionResult.optionKey,
            message: `Recorded score ${index + 1} of ${batchResults.length}`,
            ...timing,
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
          message: autoApprove
            ? 'Finalizing recommendation and approval checks'
            : 'Finalizing recommendation',
          ...timing,
        });
        const finalizeStartedAt = Date.now();
        const finalization = await finalizeWorkspaceOptionEvaluations({
          translationId,
          evaluatedBy: 'system',
          autoApprove,
          forceApprove,
        });
        const finalizeMs = Date.now() - finalizeStartedAt;
        const approvalResult: EvaluationApprovalResult = {
          translationId,
          recommendedOptionKey: finalization.recommendedOptionKey,
          autoApprovedOptionKey: finalization.autoApprovedOptionKey,
          approvalStatus: finalization.approvalStatus,
          blockedReason: finalization.blockedReason,
        };
        approvalResults?.push(approvalResult);
        await updateEvaluationProgress(job, startedAtMs, {
          stage: 'finalizing',
          translationId,
          completed: evaluated.length,
          total: evaluableOptions.length,
          message: finalization.autoApprovedOptionKey
            ? `Approved ${finalization.autoApprovedOptionKey}`
            : finalization.blockedReason ?? 'Finalized recommendation',
          approvalResults,
          approvalSummary: approvalResults ? summarizeApprovalResults(approvalResults) : summarizeApprovalResults([approvalResult]),
          sourceCircuitSummary: sourceCircuitBreaker.snapshot(),
          ...timing,
          finalizeMs,
          totalMs: Date.now() - startedAtMs,
        });
        if (clearCancellationOnFinish) {
          await clearJobCancellation(EVALUATION_QUEUE_NAME, jobId);
        }
        return {
          translationId,
          evaluatedOptions: evaluated.length,
          scores: evaluated,
          recommendedOptionKey: finalization.recommendedOptionKey,
          autoApprovedOptionKey: finalization.autoApprovedOptionKey,
          approvalStatus: finalization.approvalStatus,
          blockedReason: finalization.blockedReason,
          closeTie: finalization.closeTie,
          sourceCircuitSummary: sourceCircuitBreaker.snapshot(),
          ...timing,
          finalizeMs,
          totalMs: Date.now() - startedAtMs,
        };
      }

      if (!translation || translation.candidates.length === 0) {
        console.log(`[Worker] Job ${job.id}: no options or legacy candidates found for translation ${translationId}. Skipping.`);
        const approvalResult: EvaluationApprovalResult = {
          translationId,
          recommendedOptionKey: null,
          autoApprovedOptionKey: null,
          approvalStatus: 'skipped',
          blockedReason: 'No candidates to evaluate',
        };
        approvalResults?.push(approvalResult);
        await updateEvaluationProgress(job, startedAtMs, {
          stage: 'skipped',
          translationId,
          completed: 1,
          total: 1,
          message: 'No candidates to evaluate',
          approvalResults,
          approvalSummary: approvalResults ? summarizeApprovalResults(approvalResults) : summarizeApprovalResults([approvalResult]),
          sourceCircuitSummary: sourceCircuitBreaker.snapshot(),
        });
        if (clearCancellationOnFinish) {
          await clearJobCancellation(EVALUATION_QUEUE_NAME, jobId);
        }
        return { skipped: true, reason: 'No candidates to evaluate', ...approvalResult };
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
          const generatedText = await generateFallbackTranslation(translation, {
            onLlmQueueWaitStart: async () => {
              await updateEvaluationProgress(job, startedAtMs, {
                stage: 'waiting_for_ollama_slot',
                translationId,
                completed: 2,
                total: 3,
                message: 'Waiting for local Ollama slot before fallback generation',
              });
            },
            onLlmStart: async () => {
              await updateEvaluationProgress(job, startedAtMs, {
                stage: 'generating_fallback',
                translationId,
                completed: 2,
                total: 3,
                message: 'Generating fallback translation',
              });
            },
          });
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
      if (clearCancellationOnFinish) {
        await clearJobCancellation(EVALUATION_QUEUE_NAME, jobId);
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
      if (isJobCancellationError(error)) {
        await updateEvaluationProgress(job, startedAtMs, {
          stage: 'stopped',
          translationId,
          completed: 0,
          total: 1,
          message: reason,
        });
        job.discard();
        if (clearCancellationOnFinish) {
          await clearJobCancellation(EVALUATION_QUEUE_NAME, jobId);
        }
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
}

export const evaluationWorker = new Worker<EvaluationJobData>(
  EVALUATION_QUEUE_NAME,
  async (job: Job<EvaluationJobData>) => {
    const startedAtMs = Date.now();
    const jobId = String(job.id ?? '');
    const translationIds = Array.isArray(job.data.translationIds)
      ? [...new Set(job.data.translationIds.map((value) => Number(value)).filter((value) => Number.isInteger(value) && value > 0))]
      : typeof job.data.translationId === 'number'
        ? [job.data.translationId]
        : [];

    if (translationIds.length === 0) {
      throw new Error('Evaluation job did not include any translation IDs.');
    }

    const autoApprove = job.data.autoApprove ?? true;
    const forceApprove = job.data.forceApprove === true;
    const rowTimeoutMs = asPositiveRowTimeout(job.data.rowTimeoutMs);

    if (translationIds.length === 1) {
      const sourceCircuitBreaker = createEvaluationRagSourceCircuitBreaker();
      const approvalResults: EvaluationApprovalResult[] = [];
      return processSingleEvaluation(job, translationIds[0], {
        autoApprove,
        forceApprove,
        jobId,
        startedAtMs,
        clearCancellationOnFinish: true,
        sourceCircuitBreaker,
        rowTimeoutMs,
        approvalResults,
      });
    }

    const results = [];
    const failedIds: Array<{ translationId: number; reason: string }> = [];
    const approvalResults: EvaluationApprovalResult[] = [];
    const sourceCircuitBreaker = createEvaluationRagSourceCircuitBreaker();
    let completed = 0;

    for (const translationId of translationIds) {
      let stoppedReason: string | null = null;
      await updateEvaluationProgress(job, startedAtMs, {
        stage: 'evaluating_translation_chunk',
        translationId,
        completed,
        total: translationIds.length,
        message: `Evaluating translation ${completed + 1} of ${translationIds.length}`,
        approvalResults,
        approvalSummary: summarizeApprovalResults(approvalResults),
        sourceCircuitSummary: sourceCircuitBreaker.snapshot(),
      });

      try {
        const result = await processSingleEvaluation(job, translationId, {
          autoApprove,
          forceApprove,
          jobId,
          startedAtMs,
          clearCancellationOnFinish: false,
          sourceCircuitBreaker,
          rowTimeoutMs,
          approvalResults,
        });
        results.push(result);
      } catch (error) {
        if (isJobCancellationError(error)) {
          stoppedReason = error instanceof Error ? error.message : 'Evaluation chunk stopped';
          job.discard();
          await clearJobCancellation(EVALUATION_QUEUE_NAME, jobId);
          throw error;
        }

        const reason = error instanceof Error ? error.message : 'Unknown evaluation failure';
        failedIds.push({ translationId, reason });
        approvalResults.push({
          translationId,
          recommendedOptionKey: null,
          autoApprovedOptionKey: null,
          approvalStatus: 'skipped',
          blockedReason: reason,
        });
        console.warn(`[Worker] Job ${job.id}: translation ${translationId} failed inside chunk; continuing.`, error);
      } finally {
        completed += 1;
        if (stoppedReason) {
          await updateEvaluationProgress(job, startedAtMs, {
            stage: 'stopped',
            translationId,
            completed,
            total: translationIds.length,
            message: `Stopped after ${completed}/${translationIds.length} rows. ${stoppedReason}`,
            approvalResults,
            approvalSummary: summarizeApprovalResults(approvalResults),
            sourceCircuitSummary: sourceCircuitBreaker.snapshot(),
          });
        } else {
          await updateEvaluationProgress(job, startedAtMs, {
            stage: 'evaluating_translation_chunk',
            translationId,
            completed,
            total: translationIds.length,
            message: `Completed ${completed} of ${translationIds.length} translations`,
            approvalResults,
            approvalSummary: summarizeApprovalResults(approvalResults),
            sourceCircuitSummary: sourceCircuitBreaker.snapshot(),
          });
        }
      }
    }

    const approvalSummary = summarizeApprovalResults(approvalResults);

    await updateEvaluationProgress(job, startedAtMs, {
      stage: 'completed',
      translationId: translationIds.at(-1) ?? translationIds[0],
      completed,
      total: translationIds.length,
      message: `Evaluation chunk complete: approved ${approvalSummary.approved}, blocked ${approvalSummary.blocked}, skipped ${approvalSummary.skipped}, failed ${failedIds.length}`,
      approvalResults,
      approvalSummary,
      sourceCircuitSummary: sourceCircuitBreaker.snapshot(),
    });
    await clearJobCancellation(EVALUATION_QUEUE_NAME, jobId);

    return {
      translationIds,
      evaluatedCount: completed - failedIds.length,
      failedCount: failedIds.length,
      failedIds,
      approvedCount: approvalSummary.approved,
      blockedCount: approvalSummary.blocked,
      skippedCount: approvalSummary.skipped,
      approvalResults,
      sourceCircuitSummary: sourceCircuitBreaker.snapshot(),
      results,
    };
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
