import { AppError, DatabaseError } from '@/lib/errors';
import {
  EVALUATION_QUEUE_NAME,
  SEMANTIC_INDEX_QUEUE_NAME,
  WORKSPACE_BATCH_TRANSLATE_QUEUE_NAME,
  getEvaluationQueue,
  getSemanticIndexQueue,
  getWorkspaceBatchTranslateQueue,
} from '@/lib/queue';

export type OpsJobStatus = 'waiting' | 'active' | 'delayed' | 'completed' | 'failed' | 'paused';
export type OpsJobKind = 'evaluation' | 'batch_translate' | 'semantic_index';

export type OpsJobRow = {
  id: string;
  queueName: string;
  kind: OpsJobKind;
  name: string;
  status: string;
  attemptsMade: number;
  progress: unknown;
  data: unknown;
  failedReason: string | null;
  createdAt: string | null;
  processedAt: string | null;
  finishedAt: string | null;
};

export type ListOpsJobsInput = {
  status?: OpsJobStatus;
  kind?: OpsJobKind;
  limit?: number;
};

type QueueJobLike = {
  id?: string | number | null;
  name?: string;
  data?: unknown;
  attemptsMade?: number;
  progress?: unknown;
  failedReason?: string;
  timestamp?: number;
  processedOn?: number;
  finishedOn?: number;
  getState?: () => Promise<string>;
  retry?: () => Promise<void>;
  remove?: () => Promise<void>;
};

type QueueLikeForOps = {
  getJobs: (types?: string[]) => Promise<QueueJobLike[]>;
  getJob: (jobId: string) => Promise<QueueJobLike | null | undefined>;
};

const DEFAULT_STATUSES: OpsJobStatus[] = ['waiting', 'active', 'delayed', 'failed', 'completed'];

function normalizeLimit(limit?: number): number {
  if (!limit || Number.isNaN(limit) || limit < 1) {
    return 50;
  }
  return Math.min(Math.floor(limit), 200);
}

function toIso(value?: number): string | null {
  return value ? new Date(value).toISOString() : null;
}

function queueEntries() {
  return [
    {
      kind: 'evaluation' as const,
      queueName: EVALUATION_QUEUE_NAME,
      queue: getEvaluationQueue() as QueueLikeForOps,
    },
    {
      kind: 'batch_translate' as const,
      queueName: WORKSPACE_BATCH_TRANSLATE_QUEUE_NAME,
      queue: getWorkspaceBatchTranslateQueue() as QueueLikeForOps,
    },
    {
      kind: 'semantic_index' as const,
      queueName: SEMANTIC_INDEX_QUEUE_NAME,
      queue: getSemanticIndexQueue() as QueueLikeForOps,
    },
  ];
}

export async function listOpsJobs(input: ListOpsJobsInput = {}) {
  const statuses = input.status ? [input.status] : DEFAULT_STATUSES;
  const limit = normalizeLimit(input.limit);

  try {
    const rows: OpsJobRow[] = [];

    for (const entry of queueEntries()) {
      if (input.kind && input.kind !== entry.kind) {
        continue;
      }

      const jobs = await entry.queue.getJobs(statuses);
      for (const job of jobs) {
        const status = job.getState ? await job.getState() : 'unknown';
        rows.push({
          id: String(job.id ?? ''),
          queueName: entry.queueName,
          kind: entry.kind,
          name: job.name ?? entry.kind,
          status,
          attemptsMade: job.attemptsMade ?? 0,
          progress: job.progress ?? null,
          data: job.data ?? null,
          failedReason: job.failedReason ?? null,
          createdAt: toIso(job.timestamp),
          processedAt: toIso(job.processedOn),
          finishedAt: toIso(job.finishedOn),
        });
      }
    }

    rows.sort((left, right) => String(right.createdAt ?? '').localeCompare(String(left.createdAt ?? '')));

    return {
      jobs: rows.slice(0, limit),
      total: rows.length,
      limit,
      queueHealth: summarizeQueueHealth(rows),
    };
  } catch (error) {
    throw new DatabaseError('Failed to list AI worker jobs', error);
  }
}

export async function retryOpsJob(jobId: string) {
  const found = await findJob(jobId);
  if (!found?.job.retry) {
    throw new AppError(`Job '${jobId}' cannot be retried or was not found.`, 404, 'JOB_NOT_RETRYABLE');
  }

  await found.job.retry();
  return { jobId, queueName: found.queueName, retried: true };
}

export async function cancelOpsJob(jobId: string) {
  const found = await findJob(jobId);
  if (!found?.job.remove) {
    throw new AppError(`Job '${jobId}' cannot be canceled or was not found.`, 404, 'JOB_NOT_CANCELABLE');
  }

  await found.job.remove();
  return { jobId, queueName: found.queueName, canceled: true };
}

function summarizeQueueHealth(rows: OpsJobRow[]) {
  return rows.reduce(
    (summary, row) => {
      if (row.status === 'active') summary.active += 1;
      if (row.status === 'waiting' || row.status === 'delayed') summary.waiting += 1;
      if (row.status === 'failed') summary.failed += 1;
      if (row.status === 'completed') summary.completed += 1;
      return summary;
    },
    { active: 0, waiting: 0, failed: 0, completed: 0 }
  );
}

async function findJob(jobId: string) {
  for (const entry of queueEntries()) {
    const job = await entry.queue.getJob(jobId);
    if (job) {
      return { job, queueName: entry.queueName };
    }
  }

  return null;
}
