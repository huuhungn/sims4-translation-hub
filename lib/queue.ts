import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { env } from '@/lib/env';

/**
 * Shared Redis connection for BullMQ instances.
 * `maxRetriesPerRequest: null` is strictly required by BullMQ's internal design.
 */
export const redisConnection = new IORedis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
});

export const EVALUATION_QUEUE_NAME = 'translation-evaluator';

export interface EvaluationJobData {
  instanceId: string;
}

/**
 * The BullMQ Queue instance used to push background jobs.
 */
export const evaluationQueue = new Queue<EvaluationJobData>(EVALUATION_QUEUE_NAME, {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 5000,
    },
    removeOnComplete: 100, // Keep log of last 100 successful jobs
    removeOnFail: 1000,    // Keep log of last 1000 failed jobs for debugging
  },
});
