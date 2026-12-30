import type { JobType } from 'bullmq';
import { and, count, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { dictionaryReferenceEmbeddings, dictionaryReferenceIndexRuns, lot51StringSources } from '@/db/schema';
import { AppError, DatabaseError, getErrorMessage } from '@/lib/errors';
import { env } from '@/lib/env';
import {
  DICTIONARY_REFERENCE_INDEX_QUEUE_NAME,
  getDictionaryReferenceIndexQueue,
  getDictionaryReferenceReindexRunCancellationJobId,
  getDictionaryReferenceReindexRunId,
  type DictionaryReferenceIndexJobData,
} from '@/lib/queue';
import { clearJobCancellation, getJobCancellationRequest, requestJobCancellation } from '@/lib/job-cancellation';
import { DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION } from './embedding-input';
import {
  getDictionaryReferenceVectorLocaleConfig,
  getDictionaryReferenceVectorLocaleScopeLabel,
  normalizeLimit,
} from './locale-config';

export interface DictionaryReferenceReindexBatchResult {
  fetched: number;
  indexed: number;
  skipped: number;
  removed: number;
  failed: number;
  failures: Array<{
    sourceId: string;
    message: string;
  }>;
  nextCursor: string | null;
  done: boolean;
  stoppedEarly?: boolean;
  stoppedReason?: string;
}

export type DictionaryReferenceIndexRunStatus =
  | 'queued'
  | 'running'
  | 'stopping'
  | 'completed'
  | 'paused'
  | 'failed'
  | 'stopped';

export interface DictionaryReferenceIndexRunSummary {
  runId: string;
  status: DictionaryReferenceIndexRunStatus;
  mode: string;
  localeScope: string;
  packScope: string | null;
  cursor: string | null;
  currentSourceId: string | null;
  batchSize: number;
  totalSources: number;
  fetched: number;
  processed: number;
  indexed: number;
  skipped: number;
  removed: number;
  failed: number;
  progressPercent: number;
  lastError: string | null;
  stoppedReason: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DictionaryReferenceReindexQueueActivity {
  activeJobs: number;
  queuedJobs: number;
  blockingActiveJobs: number;
  blockingQueuedJobs: number;
  stopRequestedActiveJobs: number;
  staleStopRequestedActiveJobs: number;
}

export function serializeRun(row: typeof dictionaryReferenceIndexRuns.$inferSelect): DictionaryReferenceIndexRunSummary {
  const totalSources = Number(row.totalSources ?? 0);
  const processed = Number(row.processed ?? 0);

  return {
    runId: row.runId,
    status: row.status as DictionaryReferenceIndexRunStatus,
    mode: row.mode,
    localeScope: row.localeScope,
    packScope: row.packScope,
    cursor: row.cursor,
    currentSourceId: row.currentSourceId,
    batchSize: Number(row.batchSize ?? 0),
    totalSources,
    fetched: Number(row.fetched ?? 0),
    processed,
    indexed: Number(row.indexed ?? 0),
    skipped: Number(row.skipped ?? 0),
    removed: Number(row.removed ?? 0),
    failed: Number(row.failed ?? 0),
    progressPercent:
      totalSources > 0 ? Math.min(100, Math.round((processed / totalSources) * 10000) / 100) : 0,
    lastError: row.lastError,
    stoppedReason: row.stoppedReason,
    startedAt: row.startedAt?.toISOString() ?? null,
    completedAt: row.completedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function classifyDictionaryReferenceIndexError(error: unknown): {
  code: string;
  retryable: boolean;
  infrastructure: boolean;
} {
  const message = getRootErrorMessage(error);
  if (/low-information dictionary reference|no meaningful lexical content/i.test(message)) {
    return {
      code: 'skipped_low_information',
      retryable: false,
      infrastructure: false,
    };
  }

  if (isRecoverableSourceEmbeddingError(error)) {
    return {
      code: 'embedding_non_finite',
      retryable: false,
      infrastructure: false,
    };
  }

  if (/fetch failed|ECONNREFUSED|ECONNRESET|ETIMEDOUT|AbortError|timeout|timed out|Ollama/i.test(message)) {
    return {
      code: 'embedding_provider_unavailable',
      retryable: true,
      infrastructure: true,
    };
  }

  if (/database|postgres|SQL|relation|constraint/i.test(message)) {
    return {
      code: 'database_error',
      retryable: true,
      infrastructure: true,
    };
  }

  return {
    code: 'source_index_error',
    retryable: true,
    infrastructure: false,
  };
}

export function getRootErrorMessage(error: unknown): string {
  if (error instanceof DatabaseError && error.originalError) {
    return getRootErrorMessage(error.originalError);
  }

  return getErrorMessage(error);
}

export function isRecoverableSourceEmbeddingError(error: unknown): boolean {
  const message = getRootErrorMessage(error);
  return /unsupported value:\s*NaN|non-finite value|contains NaN/i.test(message);
}

export async function queueDictionaryReferenceJob(
  action: 'sync' | 'remove' | 'reindex_all',
  input: { sourceId?: string; cursor?: string; limit?: number; runId?: string; mode?: 'new' | 'resume' | 'stale' } = {}
): Promise<unknown> {
  const queue = getDictionaryReferenceIndexQueue();
  const stablePart = input.sourceId ?? input.cursor ?? 'root';
  const jobId =
    action === 'reindex_all'
      ? `${DICTIONARY_REFERENCE_INDEX_QUEUE_NAME}-${action}-${input.runId ?? `manual-${Date.now().toString(36)}`}-${stablePart}`
      : `${DICTIONARY_REFERENCE_INDEX_QUEUE_NAME}-${action}-${stablePart}`;

  return await queue.add(
    'dictionary-reference-index',
    { action, ...input },
    {
      jobId,
    }
  );
}

async function findRunningDictionaryReferenceReindexJob(): Promise<unknown | null> {
  const queue = getDictionaryReferenceIndexQueue();

  try {
    const [jobs, currentRunIds] = await Promise.all([
      queue.getJobs(['active', 'waiting', 'delayed']),
      getCurrentDictionaryReferenceReindexRunIds(),
    ]);

    for (const job of jobs) {
      const data = job.data as Partial<DictionaryReferenceIndexJobData> | undefined;
      if (data?.action !== 'reindex_all') {
        continue;
      }

      const state = typeof job.getState === 'function' ? await job.getState() : 'unknown';
      if (await isStaleStopRequestedReindexJob(job as DictionaryReferenceQueueJobRecord, state, currentRunIds)) {
        continue;
      }

      return job;
    }

    return null;
  } catch (error) {
    console.warn('[DictionaryReference] Failed to inspect running reindex jobs before enqueue.', error);
    return null;
  }
}

export function getStaleDictionaryReferenceEmbeddingFilter() {
  return or(
    isNull(dictionaryReferenceEmbeddings.id),
    sql`coalesce(${dictionaryReferenceEmbeddings.embeddingInputVersion}, '') <> ${DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION}`
  );
}

export function getActiveDictionarySourceFilter() {
  return eq(lot51StringSources.sourceLifecycle, 'active');
}

export function getCurrentEmbeddingVersionFilter() {
  return eq(
    dictionaryReferenceEmbeddings.embeddingInputVersion,
    DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION
  );
}

async function countIndexableDictionaryReferenceRows(mode: 'new' | 'resume' | 'stale' = 'new'): Promise<number> {
  const vectorLocaleConfig = getDictionaryReferenceVectorLocaleConfig();
  const localeFilter = vectorLocaleConfig.isAllLocaleVectorIndex
    ? undefined
    : inArray(lot51StringSources.lang, vectorLocaleConfig.locales);
  const query = db
    .select({ total: count() })
    .from(lot51StringSources);
  const [row] =
    mode === 'stale'
      ? await query
          .leftJoin(
            dictionaryReferenceEmbeddings,
            and(
              eq(dictionaryReferenceEmbeddings.sourceId, lot51StringSources.id),
              eq(dictionaryReferenceEmbeddings.embeddingModel, env.OLLAMA_EMBED_MODEL)
            )
          )
          .where(and(localeFilter, getActiveDictionarySourceFilter(), getStaleDictionaryReferenceEmbeddingFilter()))
      : await query.where(and(localeFilter, getActiveDictionarySourceFilter()));

  return Number(row?.total ?? 0);
}

async function getDictionaryReferenceIndexRunById(runId: string): Promise<DictionaryReferenceIndexRunSummary | null> {
  const [row] = await db
    .select()
    .from(dictionaryReferenceIndexRuns)
    .where(eq(dictionaryReferenceIndexRuns.runId, runId))
    .limit(1);

  return row ? serializeRun(row) : null;
}

async function findLatestResumableDictionaryReferenceIndexRun(): Promise<DictionaryReferenceIndexRunSummary | null> {
  const [row] = await db
    .select()
    .from(dictionaryReferenceIndexRuns)
    .where(inArray(dictionaryReferenceIndexRuns.status, ['paused', 'failed', 'stopped']))
    .orderBy(desc(dictionaryReferenceIndexRuns.updatedAt), desc(dictionaryReferenceIndexRuns.id))
    .limit(1);

  return row ? serializeRun(row) : null;
}

async function upsertDictionaryReferenceIndexRun(input: {
  runId: string;
  status: DictionaryReferenceIndexRunStatus;
  mode: 'new' | 'resume' | 'stale';
  cursor?: string | null;
  limit: number;
  stoppedReason?: string | null;
  lastError?: string | null;
}): Promise<DictionaryReferenceIndexRunSummary> {
  const totalSources = await countIndexableDictionaryReferenceRows(input.mode);
  const [row] = await db
    .insert(dictionaryReferenceIndexRuns)
    .values({
      runId: input.runId,
      status: input.status,
      mode: input.mode,
      localeScope: getDictionaryReferenceVectorLocaleScopeLabel(),
      cursor: input.cursor ?? null,
      batchSize: input.limit,
      totalSources,
      stoppedReason: input.stoppedReason ?? null,
      lastError: input.lastError ?? null,
      createdAt: sql`now()`,
      updatedAt: sql`now()`,
    })
    .onConflictDoUpdate({
      target: dictionaryReferenceIndexRuns.runId,
      set: {
        status: input.status,
        mode: input.mode,
        localeScope: getDictionaryReferenceVectorLocaleScopeLabel(),
        cursor: input.cursor ?? null,
        batchSize: input.limit,
        totalSources,
        stoppedReason: input.stoppedReason ?? null,
        lastError: input.lastError ?? null,
        completedAt: null,
        updatedAt: sql`now()`,
      },
    })
    .returning();

  return serializeRun(row);
}

export async function markDictionaryReferenceIndexRunRunning(input: {
  runId: string;
  cursor?: string | null;
  currentSourceId?: string | null;
  limit?: number;
}): Promise<void> {
  await db
    .update(dictionaryReferenceIndexRuns)
    .set({
      status: 'running',
      cursor: input.cursor ?? null,
      currentSourceId: input.currentSourceId ?? null,
      ...(input.limit ? { batchSize: input.limit } : {}),
      startedAt: sql`coalesce(${dictionaryReferenceIndexRuns.startedAt}, now())`,
      stoppedReason: null,
      updatedAt: sql`now()`,
    })
    .where(eq(dictionaryReferenceIndexRuns.runId, input.runId));
}

export async function updateDictionaryReferenceIndexRunProgress(input: {
  runId: string;
  cursor?: string | null;
  currentSourceId?: string | null;
}): Promise<void> {
  await db
    .update(dictionaryReferenceIndexRuns)
    .set({
      cursor: input.cursor ?? null,
      currentSourceId: input.currentSourceId ?? null,
      updatedAt: sql`now()`,
    })
    .where(eq(dictionaryReferenceIndexRuns.runId, input.runId));
}

export async function applyDictionaryReferenceIndexBatchResult(input: {
  runId: string;
  cursor?: string | null;
  result: DictionaryReferenceReindexBatchResult;
}): Promise<DictionaryReferenceIndexRunSummary | null> {
  const status: DictionaryReferenceIndexRunStatus = input.result.stoppedEarly
    ? 'paused'
    : input.result.done
      ? 'completed'
      : 'queued';
  const cursor = input.result.stoppedEarly
    ? input.cursor ?? null
    : input.result.nextCursor ?? input.cursor ?? null;
  const [row] = await db
    .update(dictionaryReferenceIndexRuns)
    .set({
      status,
      cursor,
      currentSourceId: cursor,
      fetched: sql`${dictionaryReferenceIndexRuns.fetched} + ${input.result.fetched}`,
      processed: sql`${dictionaryReferenceIndexRuns.processed} + ${input.result.indexed + input.result.skipped + input.result.removed + input.result.failed}`,
      indexed: sql`${dictionaryReferenceIndexRuns.indexed} + ${input.result.indexed}`,
      skipped: sql`${dictionaryReferenceIndexRuns.skipped} + ${input.result.skipped}`,
      removed: sql`${dictionaryReferenceIndexRuns.removed} + ${input.result.removed}`,
      failed: sql`${dictionaryReferenceIndexRuns.failed} + ${input.result.failed}`,
      lastError: input.result.failures.at(-1)?.message ?? null,
      stoppedReason: input.result.stoppedReason ?? null,
      completedAt: status === 'completed' || status === 'paused' ? sql`now()` : null,
      updatedAt: sql`now()`,
    })
    .where(eq(dictionaryReferenceIndexRuns.runId, input.runId))
    .returning();

  return row ? serializeRun(row) : null;
}

export async function markDictionaryReferenceIndexRunStopped(input: {
  runId: string;
  status: Extract<DictionaryReferenceIndexRunStatus, 'failed' | 'stopped'>;
  reason: string;
}): Promise<void> {
  await db
    .update(dictionaryReferenceIndexRuns)
    .set({
      status: input.status,
      lastError: input.reason,
      stoppedReason: input.reason,
      completedAt: sql`now()`,
      updatedAt: sql`now()`,
    })
    .where(eq(dictionaryReferenceIndexRuns.runId, input.runId));
}

export async function scheduleDictionaryReferenceSync(sourceId: string): Promise<void> {
  try {
    await queueDictionaryReferenceJob('sync', { sourceId });
  } catch (error) {
    console.error(`[DictionaryReference] Failed to queue sync for source ${sourceId}`, error);
  }
}

type DictionaryReferenceQueueJobRecord = {
  id?: string | number | null;
  data?: Partial<DictionaryReferenceIndexJobData>;
  failedReason?: string | null;
  getState?: () => Promise<string>;
  remove?: () => Promise<void>;
};

export async function getReindexQueueJobs(statuses: JobType[] = ['active', 'waiting', 'delayed']): Promise<DictionaryReferenceQueueJobRecord[]> {
  const queue = getDictionaryReferenceIndexQueue();
  const jobs = await queue.getJobs(statuses);
  return jobs
    .map((job) => job as DictionaryReferenceQueueJobRecord)
    .filter((job) => job.data?.action === 'reindex_all');
}

function getRunIdFromQueueJob(job: DictionaryReferenceQueueJobRecord): string | null {
  return getDictionaryReferenceReindexRunId({
    data: job.data,
    jobId: job.id === null || job.id === undefined ? null : String(job.id),
  });
}

function isBullMqStalledJobReason(reason: string | null | undefined): boolean {
  return /job stalled more than allowable limit/i.test(reason ?? '');
}

export async function getStalledReindexFailureReason(runId: string): Promise<string | null> {
  const failedJobs = await getReindexQueueJobs(['failed']);
  const stalledJob = failedJobs.find((job) => (
    getRunIdFromQueueJob(job) === runId && isBullMqStalledJobReason(job.failedReason)
  ));

  return stalledJob?.failedReason ?? null;
}

async function getCurrentDictionaryReferenceReindexRunIds(): Promise<Set<string>> {
  const rows = await db
    .select({ runId: dictionaryReferenceIndexRuns.runId })
    .from(dictionaryReferenceIndexRuns)
    .where(inArray(dictionaryReferenceIndexRuns.status, ['queued', 'running', 'stopping']));

  return new Set(rows.map((row) => row.runId));
}

async function isStaleStopRequestedReindexJob(
  job: DictionaryReferenceQueueJobRecord,
  state: string,
  currentRunIds: Set<string>
): Promise<boolean> {
  if (state !== 'active') {
    return false;
  }

  const runId = getRunIdFromQueueJob(job);
  const jobId = job.id === null || job.id === undefined ? null : String(job.id);
  if (!runId || !jobId || currentRunIds.has(runId)) {
    return false;
  }

  const cancelRequest = await getJobCancellationRequest(DICTIONARY_REFERENCE_INDEX_QUEUE_NAME, jobId);
  return Boolean(cancelRequest);
}

export async function getDictionaryReferenceReindexQueueActivity(): Promise<DictionaryReferenceReindexQueueActivity> {
  const [jobs, currentRunIds] = await Promise.all([
    getReindexQueueJobs(['active', 'waiting', 'delayed']),
    getCurrentDictionaryReferenceReindexRunIds(),
  ]);
  const activity: DictionaryReferenceReindexQueueActivity = {
    activeJobs: 0,
    queuedJobs: 0,
    blockingActiveJobs: 0,
    blockingQueuedJobs: 0,
    stopRequestedActiveJobs: 0,
    staleStopRequestedActiveJobs: 0,
  };

  for (const job of jobs) {
    const state = job.getState ? await job.getState() : 'unknown';
    if (state === 'waiting' || state === 'delayed') {
      activity.queuedJobs += 1;
      activity.blockingQueuedJobs += 1;
      continue;
    }

    if (state !== 'active') {
      continue;
    }

    activity.activeJobs += 1;
    const jobId = job.id === null || job.id === undefined ? null : String(job.id);
    const cancelRequest = jobId
      ? await getJobCancellationRequest(DICTIONARY_REFERENCE_INDEX_QUEUE_NAME, jobId)
      : null;
    if (cancelRequest) {
      activity.stopRequestedActiveJobs += 1;
    }

    if (await isStaleStopRequestedReindexJob(job, state, currentRunIds)) {
      activity.staleStopRequestedActiveJobs += 1;
      continue;
    }

    activity.blockingActiveJobs += 1;
  }

  return activity;
}

export async function requestDictionaryReferenceReindexRunStop(runId: string): Promise<{
  runId: string;
  status: 'stopping' | 'stopped';
  activeJobsSignaled: number;
  queuedJobsRemoved: number;
  cancelRequest: Awaited<ReturnType<typeof requestJobCancellation>>;
  runCancelRequest: Awaited<ReturnType<typeof requestJobCancellation>>;
  run: DictionaryReferenceIndexRunSummary | null;
}> {
  try {
    const cleanRunId = runId.trim();
    if (!cleanRunId) {
      throw new AppError('runId is required to stop a dictionary reindex run.', 400, 'RUN_ID_REQUIRED');
    }

    const jobs = await getReindexQueueJobs(['active', 'waiting', 'delayed']);
    let activeJobsSignaled = 0;
    let queuedJobsRemoved = 0;
    let cancelRequest: Awaited<ReturnType<typeof requestJobCancellation>> | null = null;
    const runCancelJobId = getDictionaryReferenceReindexRunCancellationJobId(cleanRunId);
    const runCancelRequest = await requestJobCancellation({
      queueName: DICTIONARY_REFERENCE_INDEX_QUEUE_NAME,
      jobId: runCancelJobId,
      reason: 'Dictionary reference reindex run stop requested by user.',
    });

    for (const job of jobs) {
      if (getRunIdFromQueueJob(job) !== cleanRunId) continue;
      const jobId = job.id === null || job.id === undefined ? null : String(job.id);
      if (!jobId) continue;
      const state = job.getState ? await job.getState() : 'unknown';
      if ((state === 'waiting' || state === 'delayed') && job.remove) {
        await job.remove();
        await clearJobCancellation(DICTIONARY_REFERENCE_INDEX_QUEUE_NAME, jobId);
        queuedJobsRemoved += 1;
        continue;
      }

      if (state === 'active') {
        cancelRequest = await requestJobCancellation({
          queueName: DICTIONARY_REFERENCE_INDEX_QUEUE_NAME,
          jobId,
          reason: 'Dictionary reference reindex active batch stop requested by user.',
        });
        activeJobsSignaled += 1;
      }
    }

    const status = activeJobsSignaled > 0 ? 'stopping' : 'stopped';
    const [row] = await db
      .update(dictionaryReferenceIndexRuns)
      .set({
        status,
        stoppedReason:
          status === 'stopping'
            ? 'Dictionary reference reindex stop requested; waiting for active Docker worker batch to abort.'
            : 'Dictionary reference reindex stopped before another batch started.',
        lastError: null,
        completedAt: status === 'stopped' ? sql`now()` : null,
        updatedAt: sql`now()`,
      })
      .where(eq(dictionaryReferenceIndexRuns.runId, cleanRunId))
      .returning();

    return {
      runId: cleanRunId,
      status,
      activeJobsSignaled,
      queuedJobsRemoved,
      cancelRequest: cancelRequest ?? runCancelRequest,
      runCancelRequest,
      run: row ? serializeRun(row) : null,
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new DatabaseError(`Failed to stop dictionary reference reindex run '${runId}'`, error);
  }
}

export async function resumeDictionaryReferenceReindexRun(input: {
  runId: string;
  limit?: number;
}): Promise<{
  job: unknown;
  run: DictionaryReferenceIndexRunSummary;
}> {
  const cleanRunId = input.runId.trim();
  if (!cleanRunId) {
    throw new AppError('runId is required to resume a dictionary reindex run.', 400, 'RUN_ID_REQUIRED');
  }

  await clearJobCancellation(
    DICTIONARY_REFERENCE_INDEX_QUEUE_NAME,
    getDictionaryReferenceReindexRunCancellationJobId(cleanRunId)
  );

  return scheduleDictionaryReferenceReindexAll({
    mode: 'resume',
    runId: cleanRunId,
    limit: input.limit,
  });
}

export async function scheduleDictionaryReferenceReindexAll(input: {
  limit?: number;
  mode?: 'new' | 'resume' | 'stale';
  runId?: string;
} = {}): Promise<{
  job: unknown;
  run: DictionaryReferenceIndexRunSummary;
}> {
  const existingReindexJob = await findRunningDictionaryReferenceReindexJob();
  if (existingReindexJob) {
    const data =
      existingReindexJob && typeof existingReindexJob === 'object' && 'data' in existingReindexJob
        ? (existingReindexJob as { data?: Partial<DictionaryReferenceIndexJobData> }).data
        : null;
    const jobId =
      existingReindexJob && typeof existingReindexJob === 'object' && 'id' in existingReindexJob
        ? (existingReindexJob as { id?: string | number | null }).id
        : null;
    const runningRunId = getDictionaryReferenceReindexRunId({ data, jobId });
    const runningRun =
      runningRunId ? await getDictionaryReferenceIndexRunById(runningRunId) : null;

    return {
      job: existingReindexJob,
      run:
        runningRun ??
        (await upsertDictionaryReferenceIndexRun({
          runId: runningRunId ?? `manual-${Date.now().toString(36)}`,
          status: 'queued',
          mode: 'resume',
          limit: normalizeLimit(input.limit, env.DICTIONARY_REFERENCE_REINDEX_BATCH_SIZE, 500),
        })),
    };
  }

  const limit = normalizeLimit(input.limit, env.DICTIONARY_REFERENCE_REINDEX_BATCH_SIZE, 500);
  const requestedMode = input.mode ?? 'new';
  const resumableRun =
    requestedMode === 'resume'
      ? input.runId
        ? await getDictionaryReferenceIndexRunById(input.runId)
        : await findLatestResumableDictionaryReferenceIndexRun()
      : null;
  const runId = resumableRun?.runId ?? input.runId ?? `manual-${Date.now().toString(36)}`;
  const cursor = requestedMode === 'resume' ? resumableRun?.cursor ?? null : null;
  const runMode =
    requestedMode === 'resume'
      ? (resumableRun?.mode === 'stale' ? 'stale' : 'new')
      : requestedMode;
  const run = await upsertDictionaryReferenceIndexRun({
    runId,
    status: 'queued',
    mode: runMode,
    cursor,
    limit,
  });
  const job = await queueDictionaryReferenceJob('reindex_all', {
    limit,
    runId,
    cursor: cursor ?? undefined,
    mode: runMode,
  });

  return { job, run };
}
