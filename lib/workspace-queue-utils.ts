type QueueJobLike = {
  id?: string | number | null;
  data?: unknown;
  remove?: () => Promise<void>;
  getState?: () => Promise<string>;
};

export type WorkspaceQueueTaskKind = 'generation' | 'evaluation' | 'batch_translate' | 'bulk_ai';

const EVALUATION_JOB_ID_PATTERN = /^(?:eval:translation:|eval-translation-)(\d+)(?:[-:][a-z0-9]+(?:[-:][a-z0-9]+)*)?$/i;
const EVALUATION_CHUNK_JOB_ID_PATTERN = /^eval-chunk-/;
const WORKSPACE_AI_JOB_ID_PATTERN = /^(?:workspace-ai:suggestion:|workspace-ai-suggestion-)(\d+)$/;
const BATCH_JOB_ID_PATTERN = /^(?:batch-translate:chunk:|batch-translate-chunk-)/;
const WORKSPACE_BULK_AI_JOB_ID_PATTERN = /^workspace-bulk-ai-/;

export function getEvaluationJobId(translationId: number): string {
  return `eval-translation-${translationId}`;
}

export function getEvaluationRunJobId(translationId: number): string {
  const timestamp = Date.now().toString(36);
  const suffix = Math.random().toString(36).slice(2, 8);
  return `${getEvaluationJobId(translationId)}-${timestamp}-${suffix}`;
}

export function getEvaluationChunkJobId(index: number, translationIds: number[]): string {
  return `eval-chunk-${Date.now()}-${index}-${translationIds.join('-')}`;
}

export function getWorkspaceAiSuggestionJobId(suggestionId: number): string {
  return `workspace-ai-suggestion-${suggestionId}`;
}

export function getBatchTranslateJobId(index: number, translationIds: number[]): string {
  return `batch-translate-chunk-${Date.now()}-${index}-${translationIds.join('-')}`;
}

export function getWorkspaceBulkAiJobId(operation: string): string {
  const timestamp = Date.now().toString(36);
  const suffix = Math.random().toString(36).slice(2, 8);
  return `workspace-bulk-ai-${operation}-${timestamp}-${suffix}`;
}

// The full-translate run sends Basic credentials to this URL, so it comes from the worker's own env, never from job data.
export function resolveFullTranslateBaseUrl(env: Record<string, string | undefined> = process.env): string {
  const configured = env.SIMS4_HUB_URL?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  return env.RUNNING_IN_DOCKER === '1' ? 'http://web:3000' : 'http://localhost:3000';
}

export function getWorkspaceQueueTaskKind(job: QueueJobLike): WorkspaceQueueTaskKind | null {
  const rawJobId = typeof job.id === 'string' ? job.id : String(job.id ?? '');
  const payload = job.data && typeof job.data === 'object' ? (job.data as Record<string, unknown>) : null;

  if (EVALUATION_JOB_ID_PATTERN.test(rawJobId) || EVALUATION_CHUNK_JOB_ID_PATTERN.test(rawJobId)) return 'evaluation';
  if (WORKSPACE_AI_JOB_ID_PATTERN.test(rawJobId) || typeof payload?.suggestionId === 'number') return 'generation';
  if (WORKSPACE_BULK_AI_JOB_ID_PATTERN.test(rawJobId) || typeof payload?.operation === 'string') return 'bulk_ai';
  if (payload?.taskKind === 'evaluation') return 'evaluation';
  if (payload?.taskKind === 'batch_translate') return 'batch_translate';
  if (BATCH_JOB_ID_PATTERN.test(rawJobId) || Array.isArray(payload?.translationIds)) return 'batch_translate';
  if (Number.isInteger(Number(payload?.translationId))) return 'evaluation';

  return null;
}

export function getWorkspaceAiSuggestionIdFromJob(job: QueueJobLike): number | null {
  const rawJobId = typeof job.id === 'string' ? job.id : String(job.id ?? '');
  const payload = job.data && typeof job.data === 'object' ? (job.data as Record<string, unknown>) : null;
  const payloadSuggestionId = Number(payload?.suggestionId);

  if (Number.isInteger(payloadSuggestionId) && payloadSuggestionId > 0) {
    return payloadSuggestionId;
  }

  const jobIdMatch = rawJobId.match(WORKSPACE_AI_JOB_ID_PATTERN);
  if (!jobIdMatch) return null;

  const parsed = Number.parseInt(jobIdMatch[1], 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export function collectTranslationIdsFromJob(job: QueueJobLike): number[] {
  const payload = job.data && typeof job.data === 'object' ? (job.data as Record<string, unknown>) : null;
  const rawJobId = typeof job.id === 'string' ? job.id : String(job.id ?? '');

  if (payload && typeof payload.translationId === 'number') {
    return [payload.translationId];
  }

  if (payload && Array.isArray(payload.translationIds)) {
    return payload.translationIds
      .map((value) => Number(value))
      .filter((value) => Number.isInteger(value) && value > 0);
  }

  const evalMatch = rawJobId.match(EVALUATION_JOB_ID_PATTERN);
  if (evalMatch) {
    return [Number.parseInt(evalMatch[1], 10)];
  }

  if (BATCH_JOB_ID_PATTERN.test(rawJobId) || EVALUATION_CHUNK_JOB_ID_PATTERN.test(rawJobId) || WORKSPACE_BULK_AI_JOB_ID_PATTERN.test(rawJobId)) {
    return [];
  }

  return [];
}

export function isWorkspaceQueueJob(job: QueueJobLike): boolean {
  const rawJobId = typeof job.id === 'string' ? job.id : String(job.id ?? '');
  const payload = job.data && typeof job.data === 'object' ? (job.data as Record<string, unknown>) : null;

  return (
    EVALUATION_JOB_ID_PATTERN.test(rawJobId) ||
    EVALUATION_CHUNK_JOB_ID_PATTERN.test(rawJobId) ||
    WORKSPACE_AI_JOB_ID_PATTERN.test(rawJobId) ||
    BATCH_JOB_ID_PATTERN.test(rawJobId) ||
    WORKSPACE_BULK_AI_JOB_ID_PATTERN.test(rawJobId) ||
    typeof payload?.translationId === 'number' ||
    payload?.taskKind === 'evaluation' ||
    payload?.taskKind === 'batch_translate' ||
    typeof payload?.operation === 'string' ||
    Array.isArray(payload?.translationIds)
  );
}
