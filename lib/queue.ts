import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { env } from '@/lib/env';

export const EVALUATION_QUEUE_NAME = 'translation-evaluator';
export const SEMANTIC_INDEX_QUEUE_NAME = 'semantic-index';
export const WORKSPACE_BATCH_TRANSLATE_QUEUE_NAME = 'workspace-batch-translate';

export interface EvaluationJobData {
  translationId: number;
}

export interface SemanticIndexJobData {
  translationId: number;
  action: 'sync' | 'remove';
}

export interface WorkspaceBatchTranslateJobData {
  translationIds: number[];
}

type QueueLike<T> = {
  add: (name: string, data: T, options?: Record<string, unknown>) => Promise<unknown>;
  getJob: (jobId: string) => Promise<{
    getState: () => Promise<string>;
    remove: () => Promise<void>;
  } | null>;
  getJobs: (types?: string[]) => Promise<Array<{ id?: string | number | null; data?: unknown; remove: () => Promise<void> }>>;
};

const DEFAULT_JOB_OPTIONS = {
  attempts: 3,
  backoff: {
    type: 'exponential' as const,
    delay: 5000,
  },
  removeOnComplete: 100,
  removeOnFail: 1000,
};

let redisConnectionInstance: IORedis | null = null;
let evaluationQueueInstance: Queue<EvaluationJobData> | QueueLike<EvaluationJobData> | null = null;
let semanticIndexQueueInstance: Queue<SemanticIndexJobData> | QueueLike<SemanticIndexJobData> | null = null;
let workspaceBatchTranslateQueueInstance:
  | Queue<WorkspaceBatchTranslateJobData>
  | QueueLike<WorkspaceBatchTranslateJobData>
  | null = null;

function isNextBuildPhase(): boolean {
  if (process.env.npm_lifecycle_event === 'build') {
    return true;
  }

  if (process.env.NEXT_PHASE === 'phase-production-build') {
    return true;
  }

  return process.argv.includes('build') && process.argv.some((value) => value.includes('next'));
}

function createNoopQueue<T>(name: string): QueueLike<T> {
  return {
    async add(_jobName: string, data: T) {
      return {
        id: `${name}:build-skip`,
        name,
        data,
      };
    },
    async getJob() {
      return null;
    },
    async getJobs() {
      return [];
    },
  };
}

export function getRedisConnection(): IORedis {
  if (redisConnectionInstance) {
    return redisConnectionInstance;
  }

  redisConnectionInstance = new IORedis(env.REDIS_URL, {
    lazyConnect: true,
    maxRetriesPerRequest: null,
  });

  return redisConnectionInstance;
}

export function getEvaluationQueue(): Queue<EvaluationJobData> | QueueLike<EvaluationJobData> {
  if (evaluationQueueInstance) {
    return evaluationQueueInstance;
  }

  if (isNextBuildPhase()) {
    evaluationQueueInstance = createNoopQueue<EvaluationJobData>(EVALUATION_QUEUE_NAME);
    return evaluationQueueInstance;
  }

  evaluationQueueInstance = new Queue<EvaluationJobData>(EVALUATION_QUEUE_NAME, {
    connection: getRedisConnection(),
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });

  return evaluationQueueInstance;
}

export function getSemanticIndexQueue(): Queue<SemanticIndexJobData> | QueueLike<SemanticIndexJobData> {
  if (semanticIndexQueueInstance) {
    return semanticIndexQueueInstance;
  }

  if (isNextBuildPhase()) {
    semanticIndexQueueInstance = createNoopQueue<SemanticIndexJobData>(SEMANTIC_INDEX_QUEUE_NAME);
    return semanticIndexQueueInstance;
  }

  semanticIndexQueueInstance = new Queue<SemanticIndexJobData>(SEMANTIC_INDEX_QUEUE_NAME, {
    connection: getRedisConnection(),
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });

  return semanticIndexQueueInstance;
}

export function getWorkspaceBatchTranslateQueue():
  | Queue<WorkspaceBatchTranslateJobData>
  | QueueLike<WorkspaceBatchTranslateJobData> {
  if (workspaceBatchTranslateQueueInstance) {
    return workspaceBatchTranslateQueueInstance;
  }

  if (isNextBuildPhase()) {
    workspaceBatchTranslateQueueInstance = createNoopQueue<WorkspaceBatchTranslateJobData>(
      WORKSPACE_BATCH_TRANSLATE_QUEUE_NAME
    );
    return workspaceBatchTranslateQueueInstance;
  }

  workspaceBatchTranslateQueueInstance = new Queue<WorkspaceBatchTranslateJobData>(
    WORKSPACE_BATCH_TRANSLATE_QUEUE_NAME,
    {
      connection: getRedisConnection(),
      defaultJobOptions: DEFAULT_JOB_OPTIONS,
    }
  );

  return workspaceBatchTranslateQueueInstance;
}
