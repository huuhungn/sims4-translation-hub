import { Worker, Job } from 'bullmq';
import { getRedisConnection, EVALUATION_QUEUE_NAME, EvaluationJobData } from '@/lib/queue';
import {
  createEvaluationRagSourceCircuitBreaker,
  loadRunCircuitSnapshot,
  normalizeRunCircuitKey,
} from '@/services/evaluation/run-circuit';
import {
  processSingleEvaluation,
  summarizeApprovalResults,
  updateEvaluationProgress,
  type EvaluationApprovalResult,
  type EvaluationProgress,
  type EvaluationRowTimingReport,
} from '@/services/evaluation/run-row';
import { env } from '@/lib/env';
import { normalizeEvaluationMode, type EvaluationMode } from '@/lib/evaluation-mode';
import { clearJobCancellation, isJobCancellationError } from '@/lib/job-cancellation';

const fallbackEvaluationConcurrency = Math.max(1, env.EVALUATION_CONCURRENCY);
const qualityEvaluationConcurrency = env.EVALUATION_QUALITY_CONCURRENCY > 0
  ? env.EVALUATION_QUALITY_CONCURRENCY
  : fallbackEvaluationConcurrency;
const deepEvaluationConcurrency = env.EVALUATION_DEEP_CONCURRENCY > 0
  ? env.EVALUATION_DEEP_CONCURRENCY
  : fallbackEvaluationConcurrency;
const evaluationWorkerConcurrency = Math.max(
  fallbackEvaluationConcurrency,
  qualityEvaluationConcurrency,
  deepEvaluationConcurrency
);

type EvaluationModeSlotState = {
  active: number;
  waiting: Array<() => void>;
};

const evaluationModeSlots = new Map<EvaluationMode, EvaluationModeSlotState>();

function getEvaluationModeConcurrency(evaluationMode: EvaluationMode): number {
  if (evaluationMode === 'quality') return qualityEvaluationConcurrency;
  if (evaluationMode === 'deep') return deepEvaluationConcurrency;
  return fallbackEvaluationConcurrency;
}

function getEvaluationModeSlot(evaluationMode: EvaluationMode): EvaluationModeSlotState {
  const existing = evaluationModeSlots.get(evaluationMode);
  if (existing) return existing;
  const created: EvaluationModeSlotState = { active: 0, waiting: [] };
  evaluationModeSlots.set(evaluationMode, created);
  return created;
}

async function withEvaluationModeSlot<T>(evaluationMode: EvaluationMode, callback: () => Promise<T>): Promise<T> {
  const slot = getEvaluationModeSlot(evaluationMode);
  const maxConcurrent = getEvaluationModeConcurrency(evaluationMode);
  if (slot.active >= maxConcurrent) {
    await new Promise<void>((resolve) => slot.waiting.push(resolve));
  }
  slot.active += 1;
  try {
    return await callback();
  } finally {
    slot.active -= 1;
    slot.waiting.shift()?.();
  }
}

function asPositiveRowTimeout(value: unknown): number | null {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 10_000) return null;
  return Math.min(10 * 60_000, Math.floor(parsed));
}

function asPositiveMaxLlmOptions(value: unknown): number | undefined {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 1) return undefined;
  return Math.min(12, Math.floor(parsed));
}

function getDefaultEvaluationMode(): EvaluationMode {
  return normalizeEvaluationMode(env.EVALUATION_DEFAULT_MODE, 'quality');
}

function getEffectiveRowTimeoutMs(value: unknown, evaluationMode: EvaluationMode): number | null {
  const parsed = asPositiveRowTimeout(value);
  if (parsed) return parsed;
  if (evaluationMode === 'deep') return env.EVALUATION_DEEP_ROW_TIMEOUT_MS;
  return evaluationMode === 'quality' ? env.EVALUATION_QUALITY_ROW_TIMEOUT_MS : null;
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
    const evaluationMode = normalizeEvaluationMode(job.data.evaluationMode, getDefaultEvaluationMode());
    const rowTimeoutMs = getEffectiveRowTimeoutMs(job.data.rowTimeoutMs, evaluationMode);
    const maxLlmOptions = asPositiveMaxLlmOptions(job.data.maxLlmOptions);
    const runCircuitKey = normalizeRunCircuitKey(job.data.runCircuitKey);

    return withEvaluationModeSlot(evaluationMode, async () => {
      const initialRunCircuitSnapshot = await loadRunCircuitSnapshot(runCircuitKey);

      if (translationIds.length === 1) {
        const sourceCircuitBreaker = createEvaluationRagSourceCircuitBreaker(initialRunCircuitSnapshot);
        const approvalResults: EvaluationApprovalResult[] = [];
        const rowTimingReports: EvaluationRowTimingReport[] = [];
        return processSingleEvaluation(job, translationIds[0], {
          autoApprove,
          forceApprove,
          jobId,
          startedAtMs,
          clearCancellationOnFinish: true,
          sourceCircuitBreaker,
          runCircuitKey,
          rowTimeoutMs,
          evaluationMode,
          maxLlmOptions,
          approvalResults,
          rowTimingReports,
        });
      }

      const results = [];
      const failedIds: Array<{ translationId: number; reason: string }> = [];
      const approvalResults: EvaluationApprovalResult[] = [];
      const rowTimingReports: EvaluationRowTimingReport[] = [];
      const sourceCircuitBreaker = createEvaluationRagSourceCircuitBreaker(initialRunCircuitSnapshot);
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
        runCircuitKey: runCircuitKey ?? undefined,
        runCircuitSummary: sourceCircuitBreaker.snapshot(),
        rowTimingReports,
        evaluationMode,
      });

      try {
        const result = await processSingleEvaluation(job, translationId, {
          autoApprove,
          forceApprove,
          jobId,
          startedAtMs,
          clearCancellationOnFinish: false,
          sourceCircuitBreaker,
          runCircuitKey,
          rowTimeoutMs,
          evaluationMode,
          maxLlmOptions,
          approvalResults,
          rowTimingReports,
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
        rowTimingReports.push({
          translationId,
          durationMs: 0,
          fallbackReason: reason,
          evaluationMode,
          runCircuitKey: runCircuitKey ?? undefined,
          timedOutSources: [],
          skippedOptionalSources: [],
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
            runCircuitKey: runCircuitKey ?? undefined,
            runCircuitSummary: sourceCircuitBreaker.snapshot(),
            rowTimingReports,
            evaluationMode,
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
            runCircuitKey: runCircuitKey ?? undefined,
            runCircuitSummary: sourceCircuitBreaker.snapshot(),
            rowTimingReports,
            evaluationMode,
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
        runCircuitKey: runCircuitKey ?? undefined,
        runCircuitSummary: sourceCircuitBreaker.snapshot(),
        rowTimingReports,
        evaluationMode,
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
        runCircuitKey,
        runCircuitSummary: sourceCircuitBreaker.snapshot(),
        rowTimingReports,
        evaluationMode,
        results,
      };
    });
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
  `[Worker] Registered evaluation worker on queue: ${EVALUATION_QUEUE_NAME} ` +
  `(Concurrency: ${evaluationWorkerConcurrency}; quality=${qualityEvaluationConcurrency}; ` +
  `deep=${deepEvaluationConcurrency}; fallback=${fallbackEvaluationConcurrency})`
);
