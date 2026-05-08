import { getRedisConnection } from '@/lib/queue';

const CANCELLATION_KEY_PREFIX = 'ops:job-cancel';
const CANCELLATION_TTL_SECONDS = 24 * 60 * 60;

export type JobCancellationRequest = {
  jobId: string;
  queueName: string;
  reason: string;
  requestedAt: string;
};

export class JobCancellationError extends Error {
  constructor(public readonly request: JobCancellationRequest) {
    super(request.reason);
    this.name = 'JobCancellationError';
  }
}

function getCancellationKey(queueName: string, jobId: string): string {
  return `${CANCELLATION_KEY_PREFIX}:${queueName}:${jobId}`;
}

export function isJobCancellationError(error: unknown): error is JobCancellationError {
  return error instanceof JobCancellationError;
}

export async function requestJobCancellation(input: {
  queueName: string;
  jobId: string;
  reason?: string;
}): Promise<JobCancellationRequest> {
  const request: JobCancellationRequest = {
    queueName: input.queueName,
    jobId: input.jobId,
    reason: input.reason?.trim() || 'AI job stopped by user.',
    requestedAt: new Date().toISOString(),
  };

  await getRedisConnection().set(
    getCancellationKey(input.queueName, input.jobId),
    JSON.stringify(request),
    'EX',
    CANCELLATION_TTL_SECONDS
  );

  return request;
}

export async function getJobCancellationRequest(
  queueName: string,
  jobId: string
): Promise<JobCancellationRequest | null> {
  const raw = await getRedisConnection().get(getCancellationKey(queueName, jobId));
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as Partial<JobCancellationRequest>;
    if (
      parsed &&
      parsed.queueName === queueName &&
      parsed.jobId === jobId &&
      typeof parsed.reason === 'string' &&
      typeof parsed.requestedAt === 'string'
    ) {
      return {
        queueName,
        jobId,
        reason: parsed.reason,
        requestedAt: parsed.requestedAt,
      };
    }
  } catch {
    // Fall through to a safe default for older or manually-written keys.
  }

  return {
    queueName,
    jobId,
    reason: 'AI job stopped by user.',
    requestedAt: new Date().toISOString(),
  };
}

export async function clearJobCancellation(queueName: string, jobId: string): Promise<void> {
  await getRedisConnection().del(getCancellationKey(queueName, jobId));
}

export async function assertJobNotCancelled(queueName: string, jobId: string): Promise<void> {
  const request = await getJobCancellationRequest(queueName, jobId);
  if (request) {
    throw new JobCancellationError(request);
  }
}
