import { AppError, DatabaseError } from '@/lib/errors';
import { env } from '@/lib/env';
import { db } from '@/db';
import { translations } from '@/db/schema';
import { eq, sql } from 'drizzle-orm';
import {
  EVALUATION_QUEUE_NAME,
  SEMANTIC_INDEX_QUEUE_NAME,
  WORKSPACE_BATCH_TRANSLATE_QUEUE_NAME,
  WORKSPACE_AI_GENERATION_QUEUE_NAME,
  WORKSPACE_BULK_AI_QUEUE_NAME,
  DICTIONARY_REFERENCE_INDEX_QUEUE_NAME,
  KNOWLEDGE_SYNC_QUEUE_NAME,
  getDictionaryReferenceReindexRunId,
  getDictionaryReferenceIndexQueue,
  getEvaluationQueue,
  getKnowledgeSyncQueue,
  getSemanticIndexQueue,
  getWorkspaceAiGenerationQueue,
  getWorkspaceBatchTranslateQueue,
  getWorkspaceBulkAiQueue,
  type DictionaryReferenceIndexJobData,
} from '@/lib/queue';
import {
  clearJobCancellation,
  getJobCancellationRequest,
  requestJobCancellation,
  type JobCancellationRequest,
} from '@/lib/job-cancellation';
import { collectTranslationIdsFromJob, getWorkspaceAiSuggestionIdFromJob } from '@/lib/workspace-queue-utils';
import { buildWorkspaceFocusHref } from '@/lib/workspace-url';
import { buildAiContextPack, type AiContextPack } from './ai-context-pack.service';
import {
  getDictionaryReferenceIndexStatus,
  getDictionaryReferenceIndexOperationalStatus,
  requestDictionaryReferenceReindexRunStop,
  type DictionaryReferenceIndexStatus,
} from './dictionary-reference-memory.service';
import { listWorkspaceOptions, type WorkspaceOptionDto } from './translation-suggestions.service';
import type { CandidateScore, SourceScopeKind } from '@/types';

export type OpsJobStatus = 'waiting' | 'active' | 'delayed' | 'completed' | 'failed' | 'paused';
export type OpsJobKind =
  | 'evaluation'
  | 'batch_translate'
  | 'bulk_ai'
  | 'single_ai_generation'
  | 'semantic_index'
  | 'dictionary_reference_index'
  | 'knowledge_sync';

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
  translationIds: number[];
  suggestionId: number | null;
  ageMs: number | null;
  durationMs: number | null;
  isLongRunning: boolean;
  isStaleActive: boolean;
  staleReason: string | null;
  previousAttemptError: string | null;
  cancelRequested: boolean;
  cancelRequest: JobCancellationRequest | null;
  canCancel: boolean;
  canRequestStop: boolean;
  dictionaryReindexRunId?: string | null;
  canStopDictionaryReindexRun?: boolean;
  canRetry: boolean;
};

export type OpsJobTranslationDetail = {
  id: number;
  instanceId: string;
  projectId: string | null;
  fileId: string | null;
  sourceScopeKind: string;
  sourceScopeKey: string;
  sourceLabel: string | null;
  dlcTag: string | null;
  categoryTag: string | null;
  englishText: string;
  vietnameseText: string;
  aiSuggestion: string | null;
  status: string;
  confidenceScore: number | null;
  evaluationReason: string | null;
  evaluatedAt: string | null;
  candidateScores: CandidateScore[];
};

export type OpsJobScoreDetail = {
  optionKey: string | null;
  kind: WorkspaceOptionDto['kind'] | null;
  source: WorkspaceOptionDto['source'] | null;
  sourceLabel: string | null;
  text: string;
  scoreStatus?: CandidateScore['scoreStatus'];
  isNotScored?: boolean;
  notScoredReason?: string | null;
  score: number;
  scorePercent: number | null;
  absoluteScore: number | null;
  relativeRank: number | null;
  qualityVerdict: CandidateScore['qualityVerdict'];
  rank: number;
  reasoning: string;
  rubric: CandidateScore['rubric'];
  riskFlags: CandidateScore['riskFlags'];
  groundingWarnings?: string[];
  languageStatus: CandidateScore['languageStatus'];
  formatStatus: CandidateScore['formatStatus'];
  isRecommended: boolean;
  autoApproveEligible: boolean;
  autoApproveBlockedReason: string | null;
  contextCompleteness?: CandidateScore['contextCompleteness'];
  contextProfile?: CandidateScore['contextProfile'];
  contextBuildMs?: number;
  ragOnlyMs?: number;
  ollamaQueueWaitMs?: number;
  llmEvalMs?: number;
  parseMs?: number;
  retryMs?: number;
  finalizeMs?: number;
  totalMs?: number;
  deterministicOnly?: boolean;
  evaluatedByLlmOptionKeys?: string[];
  llmAttemptCount?: number;
  llmScoredOptionCount?: number;
  deterministicScoredOptionCount?: number;
  missingLlmOptionCount?: number;
  llmFallbackReason?: string | null;
  notScoredReasonCategory?: CandidateScore['notScoredReasonCategory'];
  evaluationMode?: CandidateScore['evaluationMode'];
  evaluationJobId?: string | null;
  evaluationJobName?: string | null;
  evaluationJobCreatedAt?: string | null;
  evaluationRunCircuitKey?: string | null;
  thinkingEnabled?: boolean;
  deepEvaluateReason?: string | null;
  pronounAdvisoryUsed?: boolean;
  retrySkipped?: boolean;
  qualityFallbackReason?: string | null;
  sourceCacheStats?: CandidateScore['sourceCacheStats'];
};

export type OpsJobBatchTranslationDetail = {
  translationId: number;
  workspaceHref: string;
  translation: OpsJobTranslationDetail | null;
  options: WorkspaceOptionDto[];
  scores: OpsJobScoreDetail[];
  generatedText: string | null;
  validationWarnings: string[];
};

export type OpsJobDetail = {
  job: OpsJobRow & {
    returnValue: unknown;
    stacktrace: string[];
  };
  translation: OpsJobTranslationDetail | null;
  batchTranslations: OpsJobBatchTranslationDetail[];
  options: WorkspaceOptionDto[];
  scores: OpsJobScoreDetail[];
  rag: {
    contextPack: AiContextPack | null;
    dictionaryIndex: DictionaryReferenceIndexStatus | null;
    dictionaryOperations: Awaited<ReturnType<typeof import('./dictionary-reference-memory.service').getDictionaryReferenceIndexOperationalStatus>> | null;
  };
  debugBundle: {
    job: {
      id: string;
      queueName: string;
      kind: OpsJobKind;
      status: string;
      createdAt: string | null;
      processedAt: string | null;
      finishedAt: string | null;
      durationMs: number | null;
      previousAttemptError: string | null;
    };
    translation: OpsJobDetail['translation'];
    batchTranslations: OpsJobBatchTranslationDetail[];
    options: OpsJobDetail['scores'];
    ragContext: AiContextPack | null;
    dictionaryIndex: DictionaryReferenceIndexStatus | null;
    dictionaryOperations: OpsJobDetail['rag']['dictionaryOperations'];
    rawJob: {
      data: unknown;
      progress: unknown;
      returnValue: unknown;
      failedReason: string | null;
      stacktrace: string[];
    };
  };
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
  returnvalue?: unknown;
  failedReason?: string;
  stacktrace?: string[];
  timestamp?: number;
  processedOn?: number;
  finishedOn?: number;
  getState?: () => Promise<string>;
  retry?: () => Promise<void>;
  remove?: () => Promise<void>;
};

type QueueLikeForOps = {
  getJobs: (types?: string[], start?: number, end?: number, asc?: boolean) => Promise<QueueJobLike[]>;
  getJob: (jobId: string) => Promise<QueueJobLike | null | undefined>;
  getJobCounts?: (...types: string[]) => Promise<Record<string, number>>;
  clean?: (grace: number, limit: number, type?: string) => Promise<string[]>;
  drain?: (delayed?: boolean) => Promise<void>;
};

const DEFAULT_STATUSES: OpsJobStatus[] = ['waiting', 'active', 'delayed', 'failed', 'completed'];
const CLEARABLE_JOB_STATUSES = ['completed', 'failed', 'waiting', 'delayed'] as const;
type ClearableJobStatus = (typeof CLEARABLE_JOB_STATUSES)[number];
const LONG_RUNNING_WARNING_MS = 5 * 60 * 1000;
const DEFAULT_CLEAR_LIMIT = 50000;
const STALE_PROGRESS_STAGES = new Set(['failed', 'stopped', 'cancelled', 'completed']);

type OpsQueueCounts = {
  active: number;
  waiting: number;
  delayed: number;
  failed: number;
  completed: number;
};

function normalizeProgressValue(value: unknown): unknown | null {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }

  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value;
  }

  return null;
}

export function sanitizeOpsJobProgressForState(progress: unknown, status: string): unknown | null {
  const normalized = normalizeProgressValue(progress);
  if (!normalized || typeof normalized !== 'object' || Array.isArray(normalized)) {
    return normalized;
  }

  const record = normalized as Record<string, unknown>;
  const stage = typeof record.stage === 'string' ? record.stage : null;
  if ((status === 'waiting' || status === 'delayed') && stage && STALE_PROGRESS_STAGES.has(stage)) {
    const previousMessage = typeof record.message === 'string' ? record.message : null;
    const total = Number(record.total);
    return {
      ...record,
      stage: 'queued',
      completed: 0,
      total: Number.isFinite(total) && total > 0 ? total : 1,
      message: stage === 'failed' ? 'Queued for retry after a failed attempt.' : 'Queued for retry.',
      previousStage: stage,
      previousMessage,
    };
  }

  return normalized;
}

function getStaleProgressMessage(progress: unknown): string | null {
  if (!progress || typeof progress !== 'object' || Array.isArray(progress)) {
    return null;
  }
  const record = progress as Record<string, unknown>;
  const previousMessage = typeof record.previousMessage === 'string' ? record.previousMessage : null;
  return previousMessage && previousMessage.trim().length > 0 ? previousMessage : null;
}

function normalizeLimit(limit?: number): number {
  if (!limit || Number.isNaN(limit) || limit < 1) {
    return 50;
  }
  return Math.min(Math.floor(limit), 200);
}

function normalizeClearLimit(limit?: number): number {
  if (!limit || Number.isNaN(limit) || limit < 1) {
    return DEFAULT_CLEAR_LIMIT;
  }
  return Math.min(Math.floor(limit), DEFAULT_CLEAR_LIMIT);
}

function getStatusFetchLimit(limit: number, statuses: OpsJobStatus[]): number {
  if (statuses.length === 1) {
    return limit;
  }

  return Math.min(Math.max(limit, 20), 50);
}

async function getStoppableDictionaryReindexRunIds(): Promise<Set<string>> {
  try {
    const queue = getDictionaryReferenceIndexQueue();
    const jobs = await queue.getJobs(['active', 'waiting', 'delayed'], 0, 199, false);
    const runIds = new Set<string>();

    for (const job of jobs) {
      const data =
        job.data && typeof job.data === 'object'
          ? (job.data as Partial<DictionaryReferenceIndexJobData>)
          : null;
      if (data?.action !== 'reindex_all') {
        continue;
      }

      const runId = getDictionaryReferenceReindexRunId({
        data,
        jobId: job.id === null || job.id === undefined ? null : String(job.id),
      });
      if (runId) {
        runIds.add(runId);
      }
    }

    return runIds;
  } catch (error) {
    console.warn('[Ops] Failed to inspect live dictionary reindex jobs.', error);
  }

  return new Set();
}

function toIso(value?: number): string | null {
  return value ? new Date(value).toISOString() : null;
}

function getFinishedJobDurationMs(job: QueueJobLike): number | null {
  if (typeof job.finishedOn !== 'number') {
    return null;
  }

  const startedAt = typeof job.processedOn === 'number' ? job.processedOn : job.timestamp;
  if (typeof startedAt !== 'number') {
    return null;
  }

  return Math.max(0, job.finishedOn - startedAt);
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
      kind: 'single_ai_generation' as const,
      queueName: WORKSPACE_AI_GENERATION_QUEUE_NAME,
      queue: getWorkspaceAiGenerationQueue() as QueueLikeForOps,
    },
    {
      kind: 'bulk_ai' as const,
      queueName: WORKSPACE_BULK_AI_QUEUE_NAME,
      queue: getWorkspaceBulkAiQueue() as QueueLikeForOps,
    },
    {
      kind: 'semantic_index' as const,
      queueName: SEMANTIC_INDEX_QUEUE_NAME,
      queue: getSemanticIndexQueue() as QueueLikeForOps,
    },
    {
      kind: 'dictionary_reference_index' as const,
      queueName: DICTIONARY_REFERENCE_INDEX_QUEUE_NAME,
      queue: getDictionaryReferenceIndexQueue() as QueueLikeForOps,
    },
    {
      kind: 'knowledge_sync' as const,
      queueName: KNOWLEDGE_SYNC_QUEUE_NAME,
      queue: getKnowledgeSyncQueue() as QueueLikeForOps,
    },
  ];
}

async function buildOpsJobRow(
  entry: ReturnType<typeof queueEntries>[number],
  job: QueueJobLike,
  now = Date.now(),
  stoppableDictionaryReindexRunIds: Set<string> = new Set()
): Promise<OpsJobRow> {
  const status = job.getState ? await job.getState() : 'unknown';
  const jobId = String(job.id ?? '');
  const rawFailedReason = job.failedReason ?? null;
  const dictionaryReindexRunId =
    entry.queueName === DICTIONARY_REFERENCE_INDEX_QUEUE_NAME &&
    job.data &&
    typeof job.data === 'object' &&
    (job.data as Partial<DictionaryReferenceIndexJobData>).action === 'reindex_all'
      ? getDictionaryReferenceReindexRunId({
          data: job.data as Partial<DictionaryReferenceIndexJobData>,
          jobId,
        })
      : null;
  const cancelRequest =
    jobId && (status === 'active' || status === 'waiting' || status === 'delayed')
      ? await getJobCancellationRequest(entry.queueName, jobId)
      : null;
  const ageMs =
    status === 'active' && typeof job.processedOn === 'number'
      ? Math.max(0, now - job.processedOn)
      : status === 'waiting' || status === 'delayed'
        ? typeof job.timestamp === 'number'
          ? Math.max(0, now - job.timestamp)
          : null
        : null;
  const progress = sanitizeOpsJobProgressForState(job.progress, status);
  const previousAttemptError = status !== 'failed'
    ? rawFailedReason ?? getStaleProgressMessage(progress)
    : null;
  const isStaleActive =
    entry.kind === 'evaluation' &&
    ageMs !== null &&
    status === 'active' &&
    ageMs >= env.EVALUATION_STALE_ACTIVE_MS;

  return {
    id: jobId,
    queueName: entry.queueName,
    kind: entry.kind,
    name: job.name ?? entry.kind,
    status,
    attemptsMade: job.attemptsMade ?? 0,
    progress,
    data: job.data ?? null,
    failedReason: status === 'failed' ? rawFailedReason : null,
    previousAttemptError,
    createdAt: toIso(job.timestamp),
    processedAt: toIso(job.processedOn),
    finishedAt: toIso(job.finishedOn),
    translationIds: collectTranslationIdsFromJob(job),
    suggestionId: getWorkspaceAiSuggestionIdFromJob(job),
    ageMs,
    durationMs: getFinishedJobDurationMs(job),
    isLongRunning: ageMs !== null && status === 'active' && (ageMs >= LONG_RUNNING_WARNING_MS || isStaleActive),
    isStaleActive,
    staleReason: isStaleActive
      ? `Evaluation job has been active longer than ${Math.round(env.EVALUATION_STALE_ACTIVE_MS / 1000)} seconds without finishing.`
      : null,
    cancelRequested: Boolean(cancelRequest),
    cancelRequest,
    canCancel: status === 'waiting' || status === 'delayed',
    canRequestStop: status === 'active' && !cancelRequest,
    dictionaryReindexRunId,
    canStopDictionaryReindexRun: Boolean(dictionaryReindexRunId && stoppableDictionaryReindexRunIds.has(dictionaryReindexRunId)),
    canRetry: status === 'failed',
  };
}

export async function listOpsJobs(input: ListOpsJobsInput = {}) {
  const statuses = input.status ? [input.status] : DEFAULT_STATUSES;
  const limit = normalizeLimit(input.limit);

  try {
    const rows: OpsJobRow[] = [];
    const now = Date.now();
    const statusFetchLimit = getStatusFetchLimit(limit, statuses);
    const seen = new Set<string>();
    const stoppableDictionaryReindexRunIds = await getStoppableDictionaryReindexRunIds();

    for (const entry of queueEntries()) {
      if (input.kind && input.kind !== entry.kind) {
        continue;
      }

      for (const status of statuses) {
        const jobs = await entry.queue.getJobs([status], 0, statusFetchLimit - 1, false);
        for (const job of jobs) {
          if (!job) {
            continue;
          }
          const key = `${entry.queueName}:${String(job.id ?? '')}`;
          if (seen.has(key)) {
            continue;
          }

          seen.add(key);
          rows.push(await buildOpsJobRow(entry, job, now, stoppableDictionaryReindexRunIds));
        }
      }
    }

    rows.sort((left, right) => String(right.createdAt ?? '').localeCompare(String(left.createdAt ?? '')));
    const counts = await collectQueueCounts(input.kind);

    return {
      jobs: rows.slice(0, limit),
      total: getTotalCountForStatuses(counts, statuses),
      limit,
      longRunningWarningMs: LONG_RUNNING_WARNING_MS,
      queueHealth: summarizeQueueHealth(counts),
    };
  } catch (error) {
    throw new DatabaseError('Failed to list AI worker jobs', error);
  }
}

export async function clearOpsJobHistory(input: {
  statuses?: ClearableJobStatus[];
  kind?: OpsJobKind;
  graceMs?: number;
  limit?: number;
} = {}) {
  const statuses =
    input.statuses?.filter((status): status is ClearableJobStatus =>
      CLEARABLE_JOB_STATUSES.includes(status as ClearableJobStatus)
    ) ?? [];
  const selectedStatuses = statuses.length > 0 ? statuses : [...CLEARABLE_JOB_STATUSES];
  const graceMs = Math.max(0, Math.floor(input.graceMs ?? 0));
  const limit = normalizeClearLimit(input.limit);
  const results: Array<{
    queueName: string;
    kind: OpsJobKind;
    status: ClearableJobStatus;
    removedCount: number;
  }> = [];

  try {
    for (const entry of queueEntries()) {
      if (input.kind && input.kind !== entry.kind) {
        continue;
      }

      if (!entry.queue.clean) {
        continue;
      }

      if (
        entry.queue.drain &&
        selectedStatuses.includes('waiting') &&
        selectedStatuses.includes('delayed')
      ) {
        const before = entry.queue.getJobCounts
          ? await entry.queue.getJobCounts('waiting', 'delayed')
          : { waiting: 0, delayed: 0 };
        await entry.queue.drain(true);
        const after = entry.queue.getJobCounts
          ? await entry.queue.getJobCounts('waiting', 'delayed')
          : { waiting: 0, delayed: 0 };
        const removedWaiting = Math.max(0, Number(before.waiting ?? 0) - Number(after.waiting ?? 0));
        const removedDelayed = Math.max(0, Number(before.delayed ?? 0) - Number(after.delayed ?? 0));

        results.push({
          queueName: entry.queueName,
          kind: entry.kind,
          status: 'waiting',
          removedCount: removedWaiting,
        });
        results.push({
          queueName: entry.queueName,
          kind: entry.kind,
          status: 'delayed',
          removedCount: removedDelayed,
        });
      }

      for (const status of selectedStatuses) {
        if (status === 'waiting' || status === 'delayed') {
          if (selectedStatuses.includes('waiting') && selectedStatuses.includes('delayed') && entry.queue.drain) {
            continue;
          }
        }

        const removedIds = await entry.queue.clean(graceMs, limit, getBullMqCleanStatus(status));
        results.push({
          queueName: entry.queueName,
          kind: entry.kind,
          status,
          removedCount: removedIds.length,
        });
      }
    }

    return {
      statuses: selectedStatuses,
      graceMs,
      limitPerQueueStatus: limit,
      totalRemoved: results.reduce((sum, row) => sum + row.removedCount, 0),
      results,
      queueHealth: summarizeQueueHealth(await collectQueueCounts(input.kind)),
    };
  } catch (error) {
    throw new DatabaseError('Failed to clear AI job history', error);
  }
}

function getBullMqCleanStatus(status: ClearableJobStatus): string {
  return status === 'waiting' ? 'wait' : status;
}

export async function getOpsJobDetail(jobId: string): Promise<OpsJobDetail> {
  const found = await findJob(jobId);
  if (!found) {
    const persistedDetail = await getPersistedEvaluationJobDetail(jobId);
    if (persistedDetail) {
      return persistedDetail;
    }

    throw new AppError(`Job '${jobId}' was not found.`, 404, 'JOB_NOT_FOUND');
  }

  try {
    const row = await buildOpsJobRow(found.entry, found.job);
    const returnValue = found.job.returnvalue ?? null;
    const stacktrace = Array.isArray(found.job.stacktrace) ? found.job.stacktrace : [];
    const translationId = row.translationIds[0] ?? null;
    const translation = translationId ? await getOpsJobTranslationDetail(translationId) : null;
    const options = translationId ? await listWorkspaceOptions(translationId) : [];
    const scores = buildOpsScoreDetails(translation, options);
    const batchTranslations =
      row.kind === 'batch_translate' || row.translationIds.length > 1
        ? await Promise.all(row.translationIds.map((id) => buildOpsBatchTranslationDetail(id)))
        : [];

    const [contextPack, dictionaryIndex, dictionaryOperations, stoppableDictionaryReindexRunIds] = await Promise.all([
      translation
        ? buildAiContextPack({
            id: translation.id,
            instanceId: translation.instanceId,
            projectId: translation.projectId,
            fileId: translation.fileId,
            sourceScopeKind: translation.sourceScopeKind as SourceScopeKind,
            sourceScopeKey: translation.sourceScopeKey,
            sourceLabel: translation.sourceLabel,
            dlcTag: translation.dlcTag,
            categoryTag: translation.categoryTag,
            englishText: translation.englishText,
            vietnameseText: translation.vietnameseText,
            aiSuggestion: translation.aiSuggestion,
            candidates: options.map((option) => option.suggestedText),
          }).catch((error) => {
            console.warn(`[Ops] Failed to build AI context pack for job ${jobId}.`, error);
            return null;
          })
        : Promise.resolve(null),
      getDictionaryReferenceIndexStatus().catch((error) => {
        console.warn(`[Ops] Failed to read dictionary reference index status for job ${jobId}.`, error);
        return null;
      }),
      getDictionaryReferenceIndexOperationalStatus().catch((error) => {
        console.warn(`[Ops] Failed to read dictionary reference run status for job ${jobId}.`, error);
        return null;
      }),
      getStoppableDictionaryReindexRunIds(),
    ]);

    const canStopDictionaryReindexRun = Boolean(
      row.dictionaryReindexRunId &&
        stoppableDictionaryReindexRunIds.has(row.dictionaryReindexRunId) &&
        dictionaryOperations?.currentRun?.runId === row.dictionaryReindexRunId &&
        ['queued', 'running', 'stopping'].includes(dictionaryOperations.currentRun.status)
    );

    const detailJob = {
      ...row,
      canStopDictionaryReindexRun,
      returnValue,
      stacktrace,
    };

    const rawJob = {
      data: row.data,
      progress: row.progress,
      returnValue,
      failedReason: row.failedReason,
      stacktrace,
    };

    return {
      job: detailJob,
      translation,
      batchTranslations,
      options,
      scores,
      rag: {
        contextPack,
        dictionaryIndex,
        dictionaryOperations,
      },
      debugBundle: {
        job: {
          id: row.id,
          queueName: row.queueName,
          kind: row.kind,
          status: row.status,
          createdAt: row.createdAt,
          processedAt: row.processedAt,
          finishedAt: row.finishedAt,
          durationMs: row.durationMs,
          previousAttemptError: row.previousAttemptError,
        },
        translation,
        batchTranslations,
        options: scores,
        ragContext: contextPack,
        dictionaryIndex,
        dictionaryOperations,
        rawJob,
      },
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new DatabaseError(`Failed to load AI job detail for '${jobId}'`, error);
  }
}

async function getPersistedEvaluationJobDetail(jobId: string): Promise<OpsJobDetail | null> {
  const [match] = await db
    .select({ id: translations.id })
    .from(translations)
    .where(sql`exists (
      select 1
      from jsonb_array_elements(coalesce(${translations.candidateScores}, '[]'::jsonb)) as score(value)
      where score.value->>'evaluationJobId' = ${jobId}
    )`)
    .limit(1);

  const translationId = match?.id ?? null;
  if (!translationId) return null;

  const translation = await getOpsJobTranslationDetail(translationId);
  if (!translation) return null;

  const jobCandidateScores = translation.candidateScores.filter((score) => score.evaluationJobId === jobId);
  if (jobCandidateScores.length === 0) return null;

  const detailTranslation: OpsJobTranslationDetail = {
    ...translation,
    candidateScores: jobCandidateScores,
  };
  const options = await listWorkspaceOptions(translationId);
  const scores = buildOpsScoreDetails(detailTranslation, options);
  const firstScore = jobCandidateScores[0];
  const createdAt = firstScore.evaluationJobCreatedAt ?? translation.evaluatedAt;
  const durationMs = Math.max(
    0,
    ...jobCandidateScores.map((score) => typeof score.totalMs === 'number' ? score.totalMs : 0)
  ) || null;
  const finishedAt = createdAt && durationMs !== null
    ? new Date(new Date(createdAt).getTime() + durationMs).toISOString()
    : translation.evaluatedAt;
  const approvalSummary = { approved: 0, blocked: 0, skipped: 1 };
  const approvalResults = [{
    translationId,
    recommendedOptionKey: scores.find((score) => score.rank === 1)?.optionKey ?? null,
    autoApprovedOptionKey: null,
    approvalStatus: 'skipped',
    blockedReason: 'Scored only; approval was not requested for this run.',
  }];
  const progress = {
    stage: 'completed',
    completed: 1,
    total: 1,
    message: 'Loaded from persisted candidate score evidence; queue metadata is no longer retained.',
    approvalSummary,
    approvalResults,
    persistedCandidateScoreEvidence: true,
  };
  const job: OpsJobDetail['job'] = {
    id: jobId,
    queueName: EVALUATION_QUEUE_NAME,
    kind: 'evaluation',
    name: firstScore.evaluationJobName ?? 'evaluate',
    status: 'completed',
    attemptsMade: 0,
    progress,
    data: {
      translationIds: [translationId],
      autoApprove: false,
      evaluationMode: firstScore.evaluationMode ?? null,
      fromPersistedCandidateScore: true,
    },
    failedReason: null,
    createdAt,
    processedAt: createdAt,
    finishedAt,
    translationIds: [translationId],
    suggestionId: null,
    ageMs: null,
    durationMs,
    isLongRunning: false,
    isStaleActive: false,
    staleReason: null,
    previousAttemptError: null,
    cancelRequested: false,
    cancelRequest: null,
    canCancel: false,
    canRequestStop: false,
    dictionaryReindexRunId: null,
    canStopDictionaryReindexRun: false,
    canRetry: false,
    returnValue: progress,
    stacktrace: [],
  };

  const [contextPack, dictionaryIndex, dictionaryOperations] = await Promise.all([
    buildAiContextPack({
      id: translation.id,
      instanceId: translation.instanceId,
      projectId: translation.projectId,
      fileId: translation.fileId,
      sourceScopeKind: translation.sourceScopeKind as SourceScopeKind,
      sourceScopeKey: translation.sourceScopeKey,
      sourceLabel: translation.sourceLabel,
      dlcTag: translation.dlcTag,
      categoryTag: translation.categoryTag,
      englishText: translation.englishText,
      vietnameseText: translation.vietnameseText,
      aiSuggestion: translation.aiSuggestion,
      candidates: options.map((option) => option.suggestedText),
    }).catch((error) => {
      console.warn(`[Ops] Failed to build AI context pack for persisted evidence ${jobId}.`, error);
      return null;
    }),
    getDictionaryReferenceIndexStatus().catch((error) => {
      console.warn(`[Ops] Failed to read dictionary reference index status for persisted evidence ${jobId}.`, error);
      return null;
    }),
    getDictionaryReferenceIndexOperationalStatus().catch((error) => {
      console.warn(`[Ops] Failed to read dictionary reference run status for persisted evidence ${jobId}.`, error);
      return null;
    }),
  ]);
  const rawJob = {
    data: job.data,
    progress: job.progress,
    returnValue: job.returnValue,
    failedReason: job.failedReason,
    stacktrace: job.stacktrace,
  };

  return {
    job,
    translation: detailTranslation,
    batchTranslations: [],
    options,
    scores,
    rag: {
      contextPack,
      dictionaryIndex,
      dictionaryOperations,
    },
    debugBundle: {
      job: {
        id: job.id,
        queueName: job.queueName,
        kind: job.kind,
        status: job.status,
        createdAt: job.createdAt,
        processedAt: job.processedAt,
        finishedAt: job.finishedAt,
        durationMs: job.durationMs,
        previousAttemptError: job.previousAttemptError,
      },
      translation: detailTranslation,
      batchTranslations: [],
      options: scores,
      ragContext: contextPack,
      dictionaryIndex,
      dictionaryOperations,
      rawJob,
    },
  };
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
  if (!found) {
    throw new AppError(`Job '${jobId}' cannot be canceled or was not found.`, 404, 'JOB_NOT_CANCELABLE');
  }

  const status = found.job.getState ? await found.job.getState() : 'unknown';
  if ((status === 'waiting' || status === 'delayed') && found.queueName === EVALUATION_QUEUE_NAME) {
    const cancelRequest = await requestJobCancellation({
      jobId,
      queueName: found.queueName,
      reason: 'AI evaluation stopped by user before it started.',
    });

    return {
      jobId,
      queueName: found.queueName,
      status,
      canceled: false,
      cancellationRequested: true,
      cancelRequest,
    };
  }

  if ((status === 'waiting' || status === 'delayed') && found.job.remove) {
    await found.job.remove();
    await clearJobCancellation(found.queueName, jobId);
    return {
      jobId,
      queueName: found.queueName,
      status,
      canceled: true,
      cancellationRequested: false,
    };
  }

  if (status === 'active' && found.queueName === DICTIONARY_REFERENCE_INDEX_QUEUE_NAME) {
    const data =
      found.job.data && typeof found.job.data === 'object'
        ? (found.job.data as Partial<DictionaryReferenceIndexJobData>)
        : null;
    const reindexRunId =
      data?.action === 'reindex_all'
        ? getDictionaryReferenceReindexRunId({
            data,
            jobId,
          })
        : null;

    if (reindexRunId) {
      const runStop = await requestDictionaryReferenceReindexRunStop(reindexRunId);
      return {
        jobId,
        queueName: found.queueName,
        status,
        canceled: false,
        cancellationRequested: runStop.activeJobsSignaled > 0,
        cancelRequest: runStop.cancelRequest,
        reindexRunStop: runStop,
      };
    }
  }

  if (status === 'active') {
    const cancelRequest = await requestJobCancellation({
      jobId,
      queueName: found.queueName,
      reason: 'AI job stopped by user.',
    });

    return {
      jobId,
      queueName: found.queueName,
      status,
      canceled: false,
      cancellationRequested: true,
      cancelRequest,
    };
  }

  if (found.queueName === DICTIONARY_REFERENCE_INDEX_QUEUE_NAME) {
    const data =
      found.job.data && typeof found.job.data === 'object'
        ? (found.job.data as Partial<DictionaryReferenceIndexJobData>)
        : null;
    const reindexRunId =
      data?.action === 'reindex_all'
        ? getDictionaryReferenceReindexRunId({
            data,
            jobId,
          })
        : null;

    if (reindexRunId && (await getStoppableDictionaryReindexRunIds()).has(reindexRunId)) {
      const runStop = await requestDictionaryReferenceReindexRunStop(reindexRunId);
      return {
        jobId,
        queueName: found.queueName,
        status,
        canceled: false,
        cancellationRequested: runStop.activeJobsSignaled > 0,
        reindexRunStop: runStop,
      };
    }
  }

  throw new AppError(
    `Job '${jobId}' is ${status} and cannot be stopped. Only queued jobs can be canceled immediately; running jobs can receive a stop request.`,
    409,
    'JOB_NOT_CANCELABLE'
  );
}

async function collectQueueCounts(kind?: OpsJobKind): Promise<OpsQueueCounts> {
  const counts: OpsQueueCounts = {
    active: 0,
    waiting: 0,
    delayed: 0,
    failed: 0,
    completed: 0,
  };

  for (const entry of queueEntries()) {
    if (kind && kind !== entry.kind) {
      continue;
    }

    if (!entry.queue.getJobCounts) {
      const jobs = await entry.queue.getJobs(DEFAULT_STATUSES, 0, 199, false);
      for (const job of jobs) {
        const status = job.getState ? await job.getState() : 'unknown';
        if (status === 'active') counts.active += 1;
        if (status === 'waiting') counts.waiting += 1;
        if (status === 'delayed') counts.delayed += 1;
        if (status === 'failed') counts.failed += 1;
        if (status === 'completed') counts.completed += 1;
      }
      continue;
    }

    const queueCounts = await entry.queue.getJobCounts('active', 'waiting', 'delayed', 'failed', 'completed');
    counts.active += Number(queueCounts.active ?? 0);
    counts.waiting += Number(queueCounts.waiting ?? 0);
    counts.delayed += Number(queueCounts.delayed ?? 0);
    counts.failed += Number(queueCounts.failed ?? 0);
    counts.completed += Number(queueCounts.completed ?? 0);
  }

  return counts;
}

function getTotalCountForStatuses(counts: OpsQueueCounts, statuses: OpsJobStatus[]): number {
  return statuses.reduce((sum, status) => {
    if (status === 'paused') {
      return sum;
    }
    return sum + counts[status];
  }, 0);
}

function summarizeQueueHealth(counts: OpsQueueCounts) {
  return {
    active: counts.active,
    waiting: counts.waiting + counts.delayed,
    failed: counts.failed,
    completed: counts.completed,
  };
}

export async function getOpsQueueHealth(kind?: OpsJobKind) {
  const counts = await collectQueueCounts(kind);
  return summarizeQueueHealth(counts);
}

async function findJob(jobId: string) {
  for (const entry of queueEntries()) {
    const job = await entry.queue.getJob(jobId);
    if (job) {
      return { job, queueName: entry.queueName, entry };
    }
  }

  return null;
}

function normalizeCandidateScores(value: unknown): CandidateScore[] {
  if (!Array.isArray(value)) return [];
  return value.filter((candidate): candidate is CandidateScore => {
    if (!candidate || typeof candidate !== 'object') return false;
    const record = candidate as Partial<CandidateScore>;
    return typeof record.text === 'string' && typeof record.score === 'number';
  });
}

function normalizeTextKey(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

function getOptionScoreId(option: WorkspaceOptionDto): string {
  return option.kind === 'history' ? `HIST-${option.rawId}` : `SUG-${option.rawId}`;
}

function findOptionByScoreText(options: WorkspaceOptionDto[], text: string): WorkspaceOptionDto | undefined {
  const textKey = normalizeTextKey(text);
  return options.find((option) => normalizeTextKey(option.suggestedText) === textKey);
}

function buildOpsScoreDetails(
  translation: OpsJobTranslationDetail | null,
  options: WorkspaceOptionDto[]
): OpsJobScoreDetail[] {
  const optionByScoreId = new Map(options.map((option) => [getOptionScoreId(option), option]));
  return (translation?.candidateScores ?? []).map((score) => {
    const option = optionByScoreId.get(score.id) ?? findOptionByScoreText(options, score.text);
    const rawScorePercent =
      typeof score.absoluteScore === 'number'
        ? score.absoluteScore
        : typeof score.scorePercent === 'number'
          ? score.scorePercent
          : score.score * 10;
    const isNotScored = score.scoreStatus === 'not_scored' ||
      (Boolean(score.llmFallbackReason || score.qualityFallbackReason) && rawScorePercent <= 1);
    return {
      optionKey: option?.optionKey ?? null,
      kind: option?.kind ?? null,
      source: option?.source ?? null,
      sourceLabel: option?.sourceLabel ?? null,
      text: score.text,
      scoreStatus: score.scoreStatus ?? (isNotScored ? 'not_scored' : 'scored'),
      isNotScored,
      notScoredReason: isNotScored
        ? score.qualityFallbackReason ?? score.llmFallbackReason ?? 'The evaluator did not return a usable score.'
        : null,
      score: score.score,
      scorePercent: isNotScored ? null : typeof score.scorePercent === 'number' ? score.scorePercent : null,
      absoluteScore: isNotScored ? null : typeof score.absoluteScore === 'number' ? score.absoluteScore : null,
      relativeRank: typeof score.relativeRank === 'number' ? score.relativeRank : null,
      qualityVerdict: score.qualityVerdict,
      rank: score.rank,
      reasoning: score.reasoning,
      rubric: score.rubric ?? null,
      riskFlags: score.riskFlags ?? [],
      groundingWarnings: score.groundingWarnings ?? [],
      languageStatus: score.languageStatus,
      formatStatus: score.formatStatus,
      isRecommended: isNotScored ? false : Boolean(score.autoApproveEligible),
      autoApproveEligible: isNotScored ? false : Boolean(score.autoApproveEligible),
      autoApproveBlockedReason: score.autoApproveBlockedReason ?? null,
      contextCompleteness: score.contextCompleteness,
      contextProfile: score.contextProfile,
      contextBuildMs: score.contextBuildMs,
      ragOnlyMs: score.ragOnlyMs,
      ollamaQueueWaitMs: score.ollamaQueueWaitMs,
      llmEvalMs: score.llmEvalMs,
      parseMs: score.parseMs,
      retryMs: score.retryMs,
      finalizeMs: score.finalizeMs,
      totalMs: score.totalMs,
      deterministicOnly: score.deterministicOnly,
      evaluatedByLlmOptionKeys: score.evaluatedByLlmOptionKeys,
      llmAttemptCount: score.llmAttemptCount,
      llmScoredOptionCount: score.llmScoredOptionCount,
      deterministicScoredOptionCount: score.deterministicScoredOptionCount,
      missingLlmOptionCount: score.missingLlmOptionCount,
      llmFallbackReason: score.llmFallbackReason ?? null,
      notScoredReasonCategory: score.notScoredReasonCategory,
      evaluationMode: score.evaluationMode,
      evaluationJobId: score.evaluationJobId ?? null,
      evaluationJobName: score.evaluationJobName ?? null,
      evaluationJobCreatedAt: score.evaluationJobCreatedAt ?? null,
      evaluationRunCircuitKey: score.evaluationRunCircuitKey ?? null,
      thinkingEnabled: score.thinkingEnabled,
      deepEvaluateReason: score.deepEvaluateReason ?? null,
      pronounAdvisoryUsed: score.pronounAdvisoryUsed,
      retrySkipped: score.retrySkipped,
      qualityFallbackReason: score.qualityFallbackReason ?? null,
      sourceCacheStats: score.sourceCacheStats,
    };
  });
}

function collectValidationWarnings(scores: OpsJobScoreDetail[]): string[] {
  const warnings = new Set<string>();
  for (const score of scores) {
    for (const flag of score.riskFlags ?? []) {
      warnings.add(flag);
    }
    if (score.languageStatus && score.languageStatus !== 'vietnamese') {
      warnings.add(`language:${score.languageStatus}`);
    }
    if (score.formatStatus && score.formatStatus !== 'pass') {
      warnings.add(`format:${score.formatStatus}`);
    }
    if (score.autoApproveBlockedReason) {
      warnings.add(score.autoApproveBlockedReason);
    }
    for (const warning of score.groundingWarnings ?? []) {
      warnings.add(`grounding:${warning}`);
    }
  }
  return [...warnings];
}

async function buildOpsBatchTranslationDetail(translationId: number): Promise<OpsJobBatchTranslationDetail> {
  const translation = await getOpsJobTranslationDetail(translationId);
  const options = translation ? await listWorkspaceOptions(translationId) : [];
  const scores = buildOpsScoreDetails(translation, options);
  return {
    translationId,
    workspaceHref: buildWorkspaceFocusHref({
      translationId,
      instanceId: translation?.instanceId,
      pack: translation?.dlcTag ?? translation?.sourceScopeKey,
      sourceScopeKind: translation?.sourceScopeKind,
      sourceScopeKey: translation?.sourceScopeKey,
      projectId: translation?.projectId,
      fileId: translation?.fileId,
    }),
    translation,
    options,
    scores,
    generatedText: translation?.aiSuggestion ?? null,
    validationWarnings: collectValidationWarnings(scores),
  };
}

async function getOpsJobTranslationDetail(translationId: number): Promise<OpsJobTranslationDetail | null> {
  const [row] = await db
    .select({
      id: translations.id,
      instanceId: translations.instanceId,
      projectId: translations.projectId,
      fileId: translations.fileId,
      sourceScopeKind: translations.sourceScopeKind,
      sourceScopeKey: translations.sourceScopeKey,
      sourceLabel: translations.sourceLabel,
      dlcTag: translations.dlcTag,
      categoryTag: translations.categoryTag,
      englishText: translations.englishText,
      vietnameseText: translations.vietnameseText,
      aiSuggestion: translations.aiSuggestion,
      status: translations.status,
      confidenceScore: translations.confidenceScore,
      evaluationReason: translations.evaluationReason,
      evaluatedAt: translations.evaluatedAt,
      candidateScores: translations.candidateScores,
    })
    .from(translations)
    .where(eq(translations.id, translationId))
    .limit(1);

  if (!row) return null;

  return {
    ...row,
    evaluatedAt: row.evaluatedAt ? row.evaluatedAt.toISOString() : null,
    candidateScores: normalizeCandidateScores(row.candidateScores),
  };
}
