type QueueJobLike = {
  id?: string | number | null;
  data?: unknown;
  remove?: () => Promise<void>;
  getState?: () => Promise<string>;
};

const EVALUATION_JOB_ID_PATTERN = /^eval:translation:(\d+)$/;
const BATCH_JOB_ID_PATTERN = /^batch-translate:chunk:/;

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

  if (BATCH_JOB_ID_PATTERN.test(rawJobId)) {
    return [];
  }

  return [];
}

export function isWorkspaceQueueJob(job: QueueJobLike): boolean {
  const rawJobId = typeof job.id === 'string' ? job.id : String(job.id ?? '');
  const payload = job.data && typeof job.data === 'object' ? (job.data as Record<string, unknown>) : null;

  return (
    EVALUATION_JOB_ID_PATTERN.test(rawJobId) ||
    BATCH_JOB_ID_PATTERN.test(rawJobId) ||
    typeof payload?.translationId === 'number' ||
    Array.isArray(payload?.translationIds)
  );
}
