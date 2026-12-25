import type { JobType } from 'bullmq';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import {
  dictionaryReferenceEmbeddings,
  dictionaryReferenceIndexFailures,
  dictionaryReferenceIndexRuns,
} from '@/db/schema';
import { AppError, DatabaseError } from '@/lib/errors';
import { env } from '@/lib/env';
import { DICTIONARY_REFERENCE_INDEX_QUEUE_NAME } from '@/lib/queue';
import { clearJobCancellation } from '@/lib/job-cancellation';
import { clearDictionaryReferenceIndexFailures } from './failures.service';
import {
  getDictionaryReferenceReindexQueueActivity,
  getReindexQueueJobs,
  getRootErrorMessage,
  type DictionaryReferenceReindexQueueActivity,
} from './runs.service';

export interface DictionaryReferenceResetAvailability {
  canReset: boolean;
  blockers: string[];
  activeJobs: number;
  queuedJobs: number;
  staleActiveJobs?: number;
  stopRequestedActiveJobs?: number;
}

export interface DictionaryReferenceResetResult {
  scope: DictionaryReferenceResetScope;
  embeddingsDeleted: number;
  failuresDeleted: number;
  runsDeleted: number;
  queueJobsRemoved: number;
  resetAvailability: DictionaryReferenceResetAvailability;
}

export type DictionaryReferenceResetScope = 'selected' | 'run' | 'pack' | 'locale' | 'model' | 'all';

function normalizeResetSourceIds(value: string[] | undefined): string[] {
  return Array.from(new Set((value ?? []).map((item) => item.trim()).filter(Boolean))).slice(0, 1000);
}

async function removeDictionaryReindexQueueJobs(statuses: JobType[]): Promise<number> {
  let removed = 0;
  const jobs = await getReindexQueueJobs(statuses);
  for (const job of jobs) {
    if (!job.remove) continue;
    await job.remove();
    if (job.id !== null && job.id !== undefined) {
      await clearJobCancellation(DICTIONARY_REFERENCE_INDEX_QUEUE_NAME, String(job.id));
    }
    removed += 1;
  }
  return removed;
}

export async function resetDictionaryReferenceVectorIndex(input: {
  scope: DictionaryReferenceResetScope;
  confirmation?: string;
  sourceIds?: string[];
  runId?: string;
  pack?: string;
  locale?: string;
  model?: string;
}): Promise<DictionaryReferenceResetResult> {
  try {
    const availability = await getDictionaryReferenceResetAvailability();
    if (!availability.canReset) {
      throw new AppError(
        `Dictionary vector reset is blocked: ${availability.blockers.join(' | ')}`,
        412,
        'PRECONDITION_FAILED'
      );
    }

    if (input.scope === 'all' && input.confirmation !== 'RESET_DICTIONARY_VECTOR_INDEX') {
      throw new AppError(
        'Full dictionary vector reset requires confirmation token RESET_DICTIONARY_VECTOR_INDEX.',
        400,
        'CONFIRMATION_REQUIRED'
      );
    }

    const sourceIds = normalizeResetSourceIds(input.sourceIds);
    let embeddingsDeleted = 0;
    let failuresDeleted = 0;
    let runsDeleted = 0;
    let queueJobsRemoved = 0;
    const model = input.model?.trim() || env.OLLAMA_EMBED_MODEL;
    if (!model && ['selected', 'pack', 'locale', 'model'].includes(input.scope)) {
      throw new AppError('This reset scope needs an embedding model: pass model or set OLLAMA_EMBED_MODEL.', 400, 'RESET_MODEL_REQUIRED');
    }

    if (input.scope === 'selected') {
      if (sourceIds.length === 0) {
        throw new AppError('Selected reset requires at least one sourceId.', 400, 'RESET_SCOPE_REQUIRED');
      }
      const embeddingRows = await db
        .delete(dictionaryReferenceEmbeddings)
        .where(
          and(
            inArray(dictionaryReferenceEmbeddings.sourceId, sourceIds),
            eq(dictionaryReferenceEmbeddings.embeddingModel, model)
          )
        )
        .returning({ id: dictionaryReferenceEmbeddings.id });
      embeddingsDeleted = embeddingRows.length;
      failuresDeleted = (
        await clearDictionaryReferenceIndexFailures({ sourceIds })
      ).removedCount;
    } else if (input.scope === 'run') {
      const runId = input.runId?.trim();
      if (!runId) {
        throw new AppError('Run reset requires runId.', 400, 'RESET_SCOPE_REQUIRED');
      }
      const failureRows = await db
        .delete(dictionaryReferenceIndexFailures)
        .where(eq(dictionaryReferenceIndexFailures.runId, runId))
        .returning({ id: dictionaryReferenceIndexFailures.id });
      failuresDeleted = failureRows.length;
      const runRows = await db
        .delete(dictionaryReferenceIndexRuns)
        .where(eq(dictionaryReferenceIndexRuns.runId, runId))
        .returning({ id: dictionaryReferenceIndexRuns.id });
      runsDeleted = runRows.length;
    } else if (input.scope === 'pack') {
      const pack = input.pack?.trim();
      if (!pack) {
        throw new AppError('Pack reset requires pack.', 400, 'RESET_SCOPE_REQUIRED');
      }
      const embeddingRows = await db
        .delete(dictionaryReferenceEmbeddings)
        .where(
          and(
            eq(dictionaryReferenceEmbeddings.pack, pack),
            eq(dictionaryReferenceEmbeddings.embeddingModel, model)
          )
        )
        .returning({ id: dictionaryReferenceEmbeddings.id });
      embeddingsDeleted = embeddingRows.length;
      failuresDeleted = (
        await clearDictionaryReferenceIndexFailures({ pack })
      ).removedCount;
    } else if (input.scope === 'locale') {
      const locale = input.locale?.trim();
      if (!locale) {
        throw new AppError('Locale reset requires locale.', 400, 'RESET_SCOPE_REQUIRED');
      }
      const embeddingRows = await db
        .delete(dictionaryReferenceEmbeddings)
        .where(
          and(
            eq(dictionaryReferenceEmbeddings.locale, locale),
            eq(dictionaryReferenceEmbeddings.embeddingModel, model)
          )
        )
        .returning({ id: dictionaryReferenceEmbeddings.id });
      embeddingsDeleted = embeddingRows.length;
      failuresDeleted = (
        await clearDictionaryReferenceIndexFailures({ locale })
      ).removedCount;
    } else if (input.scope === 'model') {
      const embeddingRows = await db
        .delete(dictionaryReferenceEmbeddings)
        .where(eq(dictionaryReferenceEmbeddings.embeddingModel, model))
        .returning({ id: dictionaryReferenceEmbeddings.id });
      embeddingsDeleted = embeddingRows.length;
      const failureRows = await db
        .delete(dictionaryReferenceIndexFailures)
        .where(eq(dictionaryReferenceIndexFailures.embeddingModel, model))
        .returning({ id: dictionaryReferenceIndexFailures.id });
      failuresDeleted = failureRows.length;
    } else {
      queueJobsRemoved = await removeDictionaryReindexQueueJobs(['waiting', 'delayed', 'completed', 'failed']);
      const embeddingRows = await db
        .delete(dictionaryReferenceEmbeddings)
        .returning({ id: dictionaryReferenceEmbeddings.id });
      embeddingsDeleted = embeddingRows.length;
      const failureRows = await db
        .delete(dictionaryReferenceIndexFailures)
        .returning({ id: dictionaryReferenceIndexFailures.id });
      failuresDeleted = failureRows.length;
      const runRows = await db
        .delete(dictionaryReferenceIndexRuns)
        .returning({ id: dictionaryReferenceIndexRuns.id });
      runsDeleted = runRows.length;
    }

    return {
      scope: input.scope,
      embeddingsDeleted,
      failuresDeleted,
      runsDeleted,
      queueJobsRemoved,
      resetAvailability: await getDictionaryReferenceResetAvailability(),
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new DatabaseError('Failed to reset dictionary reference vector index data', error);
  }
}

export async function getDictionaryReferenceResetAvailability(): Promise<DictionaryReferenceResetAvailability> {
  const blockers: string[] = [];
  let activity: DictionaryReferenceReindexQueueActivity = {
    activeJobs: 0,
    queuedJobs: 0,
    blockingActiveJobs: 0,
    blockingQueuedJobs: 0,
    stopRequestedActiveJobs: 0,
    staleStopRequestedActiveJobs: 0,
  };

  try {
    activity = await getDictionaryReferenceReindexQueueActivity();
  } catch (error) {
    blockers.push(`Could not inspect dictionary queue: ${getRootErrorMessage(error)}`);
  }

  if (activity.blockingActiveJobs > 0 || activity.blockingQueuedJobs > 0) {
    blockers.push(
      `Dictionary reindex queue is busy: ${activity.blockingActiveJobs} active, ${activity.blockingQueuedJobs} queued.`
    );
  }

  return {
    canReset: blockers.length === 0,
    blockers,
    activeJobs: activity.blockingActiveJobs,
    queuedJobs: activity.blockingQueuedJobs,
    staleActiveJobs: activity.staleStopRequestedActiveJobs,
    stopRequestedActiveJobs: activity.stopRequestedActiveJobs,
  };
}
