import type { EvaluationMode } from '@/lib/evaluation-mode';
import { getAiJobLlmTimeoutMs } from '@/services/ollama.service';
import type { RagRetrievalBudgetProfile } from '@/services/rag-retrieval.service';

export class EvaluationTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EvaluationTimeoutError';
  }
}

export async function withEvaluationLlmTimeout<T>(
  task: (signal: AbortSignal) => Promise<T>,
  timeoutMs = getAiJobLlmTimeoutMs(),
  label = 'Evaluation LLM call'
): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | null = null;
  const timeout = new Promise<T>((_, reject) => {
    timer = setTimeout(() => {
      const error = new EvaluationTimeoutError(`${label} timed out after ${timeoutMs}ms.`);
      controller.abort(error);
      reject(error);
    }, timeoutMs);
  });

  try {
    return await Promise.race([task(controller.signal), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function runEvaluationLlmTaskWithSlot<T>(
  task: (signal: AbortSignal) => Promise<T>,
  options: {
    label: string;
    timeoutMs?: number;
    onQueueWaitStart?: () => void | Promise<void>;
    onAcquired?: () => void | Promise<void>;
  }
): Promise<T> {
  return withEvaluationLlmTimeout(task, options.timeoutMs ?? getAiJobLlmTimeoutMs(), options.label);
}

const EVALUATION_WORKSPACE_BATCH_LLM_TIMEOUT_MS = 90_000;
const EVALUATION_WORKSPACE_BATCH_RETRY_TIMEOUT_MS = 45_000;
export const EVALUATION_RAG_BUDGET_PROFILE: RagRetrievalBudgetProfile = {
  label: 'evaluation_hybrid_reliable',
  criticalSourceTimeoutMs: 18_000,
  optionalSourceTimeoutMs: 18_000,
  dictionaryVectorTimeoutMs: 24_000,
  rerankTimeoutMs: 8_000,
  gameKnowledgeTimeoutMs: 10_000,
};

export function getEvaluationWorkspaceBatchLlmTimeoutMs(evaluationMode: EvaluationMode = 'quality'): number {
  if (evaluationMode === 'quality' || evaluationMode === 'deep') {
    return getAiJobLlmTimeoutMs();
  }
  return Math.min(getAiJobLlmTimeoutMs(), EVALUATION_WORKSPACE_BATCH_LLM_TIMEOUT_MS);
}

export function getEvaluationWorkspaceRetryLlmTimeoutMs(evaluationMode: EvaluationMode = 'quality'): number {
  if (evaluationMode === 'quality' || evaluationMode === 'deep') {
    return getAiJobLlmTimeoutMs();
  }
  return Math.min(getAiJobLlmTimeoutMs(), EVALUATION_WORKSPACE_BATCH_RETRY_TIMEOUT_MS);
}

function getRemainingRowDeadlineMs(rowDeadlineAtMs?: number): number | null {
  if (!rowDeadlineAtMs || !Number.isFinite(rowDeadlineAtMs)) return null;
  return Math.max(0, Math.floor(rowDeadlineAtMs - Date.now()));
}

export function getRowDeadlineFallbackReason(rowDeadlineAtMs?: number, minimumRemainingMs = 5_000): string | null {
  const remainingMs = getRemainingRowDeadlineMs(rowDeadlineAtMs);
  if (remainingMs === null || remainingMs > minimumRemainingMs) return null;
  return `row_timeout: ${remainingMs}ms remaining in the per-row evaluation budget`;
}

export function capAttemptTimeoutForRowDeadline(
  requestedTimeoutMs: number,
  rowDeadlineAtMs?: number
): number | null {
  const remainingMs = getRemainingRowDeadlineMs(rowDeadlineAtMs);
  if (remainingMs === null) return requestedTimeoutMs;
  const reserveMs = 1_500;
  if (remainingMs <= reserveMs + 1_000) return null;
  return Math.max(1_000, Math.min(requestedTimeoutMs, remainingMs - reserveMs));
}
