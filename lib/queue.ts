import { Queue } from 'bullmq';
import IORedis from 'ioredis';
import { env } from '@/lib/env';
import type { EvaluationMode } from '@/lib/evaluation-mode';
import type { MqmError } from '@/types';

export const EVALUATION_QUEUE_NAME = 'translation-evaluator';
export const SEMANTIC_INDEX_QUEUE_NAME = 'semantic-index';
export const WORKSPACE_BATCH_TRANSLATE_QUEUE_NAME = 'workspace-batch-translate';
export const WORKSPACE_AI_GENERATION_QUEUE_NAME = 'workspace-ai-generation';
export const WORKSPACE_BULK_AI_QUEUE_NAME = 'workspace-bulk-ai';
export const DICTIONARY_REFERENCE_INDEX_QUEUE_NAME = 'dictionary-reference-index';
export const KNOWLEDGE_SYNC_QUEUE_NAME = 'knowledge-sync';
const DICTIONARY_REFERENCE_REINDEX_RUN_CANCEL_PREFIX = 'reindex-run:';
export const DICTIONARY_REFERENCE_WORKER_HEARTBEAT_KEY =
  `${DICTIONARY_REFERENCE_INDEX_QUEUE_NAME}:worker-heartbeat:docker`;

export interface EvaluationJobData {
  translationId?: number;
  translationIds?: number[];
  autoApprove?: boolean;
  forceApprove?: boolean;
  forceReevaluateApproved?: boolean;
  rowTimeoutMs?: number;
  evaluationMode?: EvaluationMode;
  maxLlmOptions?: number;
  runCircuitKey?: string;
  taskKind?: 'evaluation';
}

export interface SemanticIndexJobData {
  translationId: number;
  action: 'sync' | 'remove';
}

export interface WorkspaceBatchTranslateJobData {
  translationIds: number[];
  taskKind?: 'batch_translate';
  draftModelName?: string | null;
  /** Written by the worker: rows whose result is applied. A later attempt of the job reads it. */
  appliedTranslationIds?: number[];
}

export type WorkspaceBulkAiOperation = 'batch_translate' | 'evaluate' | 'evaluate_approve' | 'full_translate';

export interface WorkspaceBulkFilterScopeData {
  projectId?: string;
  fileId?: string;
  packs?: string[];
  status?: string;
  sourceState?: string;
  aiScore?: string;
  content?: string;
  search?: string;
}

export interface WorkspaceBulkAiJobData {
  operation: WorkspaceBulkAiOperation;
  filters: WorkspaceBulkFilterScopeData;
  requestedAt: string;
  requestedBy: string;
  chunkSize: number;
  autoApprove?: boolean;
  forceApprove?: boolean;
  rowTimeoutMs?: number;
  evaluationMode?: EvaluationMode;
  maxLlmOptions?: number;
  runCircuitKey?: string;
  draftModelName?: string | null;
  runId?: string;
  resume?: boolean;
  startAfterId?: number | null;
  limit?: number;
  windowSize?: number;
  translateChunkSize?: number;
  evaluateChunkSize?: number;
  includeApprovedWarnings?: boolean;
  deepReviewLimit?: number;
  clearStop?: boolean;
  stopAfterWindow?: boolean;
  timeoutMs?: number;
  intervalMs?: number;
}

export interface WorkspaceAiGenerationJobData {
  translationId: number;
  suggestionId: number;
  editorId: string;
  draftModelName?: string | null;
  /** Rewrite this scored suggestion with the judge's error list instead of translating the source again. */
  refine?: { suggestionId: number; text: string; errors: MqmError[] };
}

export interface DictionaryReferenceIndexJobData {
  action: 'sync' | 'remove' | 'reindex_all';
  sourceId?: string;
  cursor?: string;
  limit?: number;
  runId?: string;
  mode?: 'new' | 'resume' | 'stale';
}

export interface KnowledgeSyncJobData {
  action:
    | 'dry_run'
    | 'upsert_all'
    | 'embed_changed'
    | 'upsert_and_embed'
    | 'sync_wiki_delta'
    | 'sync_wiki_full'
    | 'sync_wiki_delta_and_embed';
  wikiDumpPath?: string;
  wikiSince?: string;
  wikiLimit?: number;
  wikiNamespaceScope?: 'main' | 'fanon';
  xmlRoot?: string;
  stblPath?: string;
  batchSize?: number;
  requestedAt?: string;
  requestedBy?: string;
}

const UUID_SUFFIX_PATTERN = /-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function getDictionaryReferenceReindexRunId(input: {
  data?: Partial<DictionaryReferenceIndexJobData> | null;
  jobId?: string | number | null;
}): string | null {
  const explicitRunId = typeof input.data?.runId === 'string' ? input.data.runId.trim() : '';
  if (explicitRunId.length > 0) {
    return explicitRunId;
  }

  const jobId = input.jobId === null || input.jobId === undefined ? '' : String(input.jobId);
  const rootPrefix = `${DICTIONARY_REFERENCE_INDEX_QUEUE_NAME}-reindex_all-`;
  if (jobId.startsWith(rootPrefix) && jobId.endsWith('-root')) {
    return jobId.slice(rootPrefix.length, -'-root'.length) || null;
  }

  const batchPrefix = `${DICTIONARY_REFERENCE_INDEX_QUEUE_NAME}-reindex-`;
  if (jobId.startsWith(batchPrefix) && UUID_SUFFIX_PATTERN.test(jobId)) {
    const withoutPrefix = jobId.slice(batchPrefix.length);
    const runId = withoutPrefix.replace(UUID_SUFFIX_PATTERN, '');
    return runId.length > 0 ? runId : null;
  }

  return null;
}

export function getDictionaryReferenceReindexRunCancellationJobId(runId: string): string {
  return `${DICTIONARY_REFERENCE_REINDEX_RUN_CANCEL_PREFIX}${runId}`;
}

type QueueLike<T> = {
  add: (name: string, data: T, options?: Record<string, unknown>) => Promise<unknown>;
  getJob: (jobId: string) => Promise<{
    getState: () => Promise<string>;
    remove: () => Promise<void>;
  } | null>;
  getJobs: (types?: string[]) => Promise<Array<{
    id?: string | number | null;
    data?: unknown;
    getState?: () => Promise<string>;
    remove: () => Promise<void>;
  }>>;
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

const EVALUATION_JOB_OPTIONS = {
  ...DEFAULT_JOB_OPTIONS,
  attempts: 1,
};

const WORKSPACE_AI_JOB_OPTIONS = {
  ...DEFAULT_JOB_OPTIONS,
  attempts: 2,
};

const DICTIONARY_REFERENCE_JOB_OPTIONS = {
  ...DEFAULT_JOB_OPTIONS,
  attempts: env.DICTIONARY_REFERENCE_JOB_ATTEMPTS,
  backoff: {
    type: 'fixed' as const,
    delay: 30_000,
  },
  removeOnComplete: 100,
  removeOnFail: 250,
};

const SEMANTIC_INDEX_JOB_OPTIONS = {
  ...DEFAULT_JOB_OPTIONS,
  attempts: 10,
  backoff: {
    type: 'exponential' as const,
    delay: 15_000,
  },
};

let redisConnectionInstance: IORedis | null = null;
let evaluationQueueInstance: Queue<EvaluationJobData> | QueueLike<EvaluationJobData> | null = null;
let semanticIndexQueueInstance: Queue<SemanticIndexJobData> | QueueLike<SemanticIndexJobData> | null = null;
let workspaceBatchTranslateQueueInstance:
  | Queue<WorkspaceBatchTranslateJobData>
  | QueueLike<WorkspaceBatchTranslateJobData>
  | null = null;
let workspaceAiGenerationQueueInstance:
  | Queue<WorkspaceAiGenerationJobData>
  | QueueLike<WorkspaceAiGenerationJobData>
  | null = null;
let workspaceBulkAiQueueInstance:
  | Queue<WorkspaceBulkAiJobData>
  | QueueLike<WorkspaceBulkAiJobData>
  | null = null;
let dictionaryReferenceIndexQueueInstance:
  | Queue<DictionaryReferenceIndexJobData>
  | QueueLike<DictionaryReferenceIndexJobData>
  | null = null;
let knowledgeSyncQueueInstance:
  | Queue<KnowledgeSyncJobData>
  | QueueLike<KnowledgeSyncJobData>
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

  const redisUrl = process.env.REDIS_URL || env.REDIS_URL || 'redis://127.0.0.1:6379';
  redisConnectionInstance = new IORedis(redisUrl, {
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
    defaultJobOptions: EVALUATION_JOB_OPTIONS,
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
    defaultJobOptions: SEMANTIC_INDEX_JOB_OPTIONS,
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

export function getWorkspaceAiGenerationQueue():
  | Queue<WorkspaceAiGenerationJobData>
  | QueueLike<WorkspaceAiGenerationJobData> {
  if (workspaceAiGenerationQueueInstance) {
    return workspaceAiGenerationQueueInstance;
  }

  if (isNextBuildPhase()) {
    workspaceAiGenerationQueueInstance = createNoopQueue<WorkspaceAiGenerationJobData>(
      WORKSPACE_AI_GENERATION_QUEUE_NAME
    );
    return workspaceAiGenerationQueueInstance;
  }

  workspaceAiGenerationQueueInstance = new Queue<WorkspaceAiGenerationJobData>(
    WORKSPACE_AI_GENERATION_QUEUE_NAME,
    {
      connection: getRedisConnection(),
      defaultJobOptions: WORKSPACE_AI_JOB_OPTIONS,
    }
  );

  return workspaceAiGenerationQueueInstance;
}

export function getWorkspaceBulkAiQueue():
  | Queue<WorkspaceBulkAiJobData>
  | QueueLike<WorkspaceBulkAiJobData> {
  if (workspaceBulkAiQueueInstance) {
    return workspaceBulkAiQueueInstance;
  }

  if (isNextBuildPhase()) {
    workspaceBulkAiQueueInstance = createNoopQueue<WorkspaceBulkAiJobData>(
      WORKSPACE_BULK_AI_QUEUE_NAME
    );
    return workspaceBulkAiQueueInstance;
  }

  workspaceBulkAiQueueInstance = new Queue<WorkspaceBulkAiJobData>(
    WORKSPACE_BULK_AI_QUEUE_NAME,
    {
      connection: getRedisConnection(),
      defaultJobOptions: DEFAULT_JOB_OPTIONS,
    }
  );

  return workspaceBulkAiQueueInstance;
}

export function getDictionaryReferenceIndexQueue():
  | Queue<DictionaryReferenceIndexJobData>
  | QueueLike<DictionaryReferenceIndexJobData> {
  if (dictionaryReferenceIndexQueueInstance) {
    return dictionaryReferenceIndexQueueInstance;
  }

  if (isNextBuildPhase()) {
    dictionaryReferenceIndexQueueInstance = createNoopQueue<DictionaryReferenceIndexJobData>(
      DICTIONARY_REFERENCE_INDEX_QUEUE_NAME
    );
    return dictionaryReferenceIndexQueueInstance;
  }

  dictionaryReferenceIndexQueueInstance = new Queue<DictionaryReferenceIndexJobData>(
    DICTIONARY_REFERENCE_INDEX_QUEUE_NAME,
    {
      connection: getRedisConnection(),
      defaultJobOptions: DICTIONARY_REFERENCE_JOB_OPTIONS,
    }
  );

  return dictionaryReferenceIndexQueueInstance;
}

export function getKnowledgeSyncQueue(): Queue<KnowledgeSyncJobData> | QueueLike<KnowledgeSyncJobData> {
  if (knowledgeSyncQueueInstance) {
    return knowledgeSyncQueueInstance;
  }

  if (isNextBuildPhase()) {
    knowledgeSyncQueueInstance = createNoopQueue<KnowledgeSyncJobData>(KNOWLEDGE_SYNC_QUEUE_NAME);
    return knowledgeSyncQueueInstance;
  }

  knowledgeSyncQueueInstance = new Queue<KnowledgeSyncJobData>(KNOWLEDGE_SYNC_QUEUE_NAME, {
    connection: getRedisConnection(),
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });

  return knowledgeSyncQueueInstance;
}
