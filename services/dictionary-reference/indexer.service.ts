import { and, asc, eq, gt, inArray, isNotNull } from 'drizzle-orm';
import { db } from '@/db';
import {
  dictionaryReferenceEmbeddings,
  dictionaryReferenceIndexFailures,
  lot51StringSources,
} from '@/db/schema';
import { DatabaseError } from '@/lib/errors';
import { env } from '@/lib/env';
import { EMBEDDING_VECTOR_DIMENSIONS } from '@/lib/embedding-config';
import { isJobCancellationError } from '@/lib/job-cancellation';
import { embedTextWithOllama } from '../context.service';
import { verifyModelExists } from '../ollama.service';
import {
  buildDictionaryEmbeddingAttempts,
  buildDictionaryEmbeddingInput,
  buildDictionaryReferenceCurrentSourceHash,
  buildDictionaryReferenceSourceHash,
  hashText,
  type DictionaryEmbeddingInput,
} from './embedding-input';
import { isDictionaryReferenceSourceQuarantined, recordDictionaryReferenceIndexFailure } from './failures.service';
import {
  getDictionaryReferenceVectorLocaleConfig,
  normalizeLimit,
  shouldVectorIndexDictionaryReferenceLocale,
} from './locale-config';
import {
  classifyDictionaryReferenceIndexError,
  getActiveDictionarySourceFilter,
  getRootErrorMessage,
  getStaleDictionaryReferenceEmbeddingFilter,
  isRecoverableSourceEmbeddingError,
  type DictionaryReferenceReindexBatchResult,
} from './runs.service';

export interface DictionaryReferenceReindexProgress {
  stage: 'running';
  cursor: string | null;
  currentSourceId: string | null;
  fetched: number;
  processed: number;
  indexed: number;
  skipped: number;
  removed: number;
  failed: number;
  limit: number;
}

type DictionaryReferenceIndexCancellationOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
  assertNotCancelled?: () => Promise<void>;
  runId?: string;
};

type DictionaryReferenceEmbeddingResult = {
  embedding: number[];
  embeddingText: string;
  embeddingTextHash: string;
  warnings: string[];
};

async function assertDictionaryReferenceIndexNotCancelled(
  options: DictionaryReferenceIndexCancellationOptions = {}
): Promise<void> {
  if (options.signal?.aborted) {
    const reason = options.signal.reason;
    if (reason instanceof Error) throw reason;
    throw new Error('Dictionary reference indexing was aborted.');
  }

  await options.assertNotCancelled?.();
}

async function findStoredDictionaryEmbedding(text: string): Promise<number[] | null> {
  const [row] = await db
    .select({ embedding: dictionaryReferenceEmbeddings.embedding })
    .from(dictionaryReferenceEmbeddings)
    .where(
      and(
        eq(dictionaryReferenceEmbeddings.embeddingTextHash, hashText(text)),
        eq(dictionaryReferenceEmbeddings.embeddingModel, env.OLLAMA_EMBED_MODEL),
        isNotNull(dictionaryReferenceEmbeddings.embedding)
      )
    )
    .limit(1);
  return row?.embedding ?? null;
}

export async function embedDictionaryReferenceText(
  input: DictionaryEmbeddingInput,
  options: DictionaryReferenceIndexCancellationOptions & {
    /** Query path only: reuse a vector already indexed for the identical text. Indexing always re-embeds. */
    reuseStoredVector?: boolean;
  } = {}
): Promise<DictionaryReferenceEmbeddingResult> {
  const attempts = buildDictionaryEmbeddingAttempts(input);
  const failedAttempts: string[] = [];
  let lastError: unknown = null;

  for (const attempt of attempts) {
    await assertDictionaryReferenceIndexNotCancelled(options);
    try {
      const embedding = await embedTextWithOllama(
        attempt.text,
        options.timeoutMs ?? env.DICTIONARY_REFERENCE_EMBED_TIMEOUT_MS,
        {
          signal: options.signal,
          storedVector: options.reuseStoredVector ? () => findStoredDictionaryEmbedding(attempt.text) : undefined,
        }
      );
      const warnings = attempt.warning ? [...input.warnings, attempt.warning] : input.warnings;
      return {
        embedding,
        embeddingText: attempt.text,
        embeddingTextHash: hashText(attempt.text),
        warnings,
      };
    } catch (error) {
      if (options.signal?.aborted || isJobCancellationError(error)) {
        throw error;
      }

      lastError = error;
      failedAttempts.push(attempt.label);
      if (!isRecoverableSourceEmbeddingError(error)) {
        throw error;
      }
    }
  }

  throw new Error(
    `Dictionary embedding failed after ${failedAttempts.join(', ')} input fallback attempts. ` +
      `Last error: ${getRootErrorMessage(lastError)}`
  );
}

export function validateDictionaryEmbeddingVector(sourceId: string, embedding: unknown): asserts embedding is number[] {
  if (!Array.isArray(embedding)) {
    throw new Error(`Embedding for source ${sourceId} is not an array.`);
  }

  if (embedding.length !== EMBEDDING_VECTOR_DIMENSIONS) {
    throw new Error(
      `Embedding for source ${sourceId} has ${embedding.length} dimensions; expected ${EMBEDDING_VECTOR_DIMENSIONS}.`
    );
  }

  const invalidIndex = embedding.findIndex((value) => !Number.isFinite(value));
  if (invalidIndex >= 0) {
    throw new Error(`Embedding for source ${sourceId} contains a non-finite value at index ${invalidIndex}.`);
  }
}

export async function removeDictionaryReferenceBySourceId(sourceId: string): Promise<void> {
  try {
    await db
      .delete(dictionaryReferenceEmbeddings)
      .where(eq(dictionaryReferenceEmbeddings.sourceId, sourceId));
  } catch (error) {
    throw new DatabaseError(`Failed to remove dictionary reference embedding for source ${sourceId}`, error);
  }
}

export async function syncDictionaryReferenceForSource(
  sourceId: string,
  options: DictionaryReferenceIndexCancellationOptions = {}
): Promise<{
  action: 'indexed' | 'removed' | 'skipped';
}> {
  try {
    await assertDictionaryReferenceIndexNotCancelled(options);
    const [source] = await db
      .select({
        id: lot51StringSources.id,
        instanceId: lot51StringSources.instanceId,
        instanceIdShort: lot51StringSources.instanceIdShort,
        value: lot51StringSources.value,
        pack: lot51StringSources.pack,
        lang: lot51StringSources.lang,
        sourceHash: lot51StringSources.sourceHash,
        sourceLifecycle: lot51StringSources.sourceLifecycle,
      })
      .from(lot51StringSources)
      .where(eq(lot51StringSources.id, sourceId))
      .limit(1);

    if (!source || source.value.trim().length === 0 || source.sourceLifecycle === 'missing') {
      await removeDictionaryReferenceBySourceId(sourceId);
      return { action: 'removed' };
    }

    if (!shouldVectorIndexDictionaryReferenceLocale(source.lang)) {
      await removeDictionaryReferenceBySourceId(sourceId);
      return { action: 'removed' };
    }

    const embeddingInput = buildDictionaryEmbeddingInput(source);
    const sourceHash = buildDictionaryReferenceSourceHash({
      sourceHash: source.sourceHash,
      rawTextHash: embeddingInput.rawTextHash,
      embeddingTextHash: embeddingInput.embeddingTextHash,
      pack: source.pack,
      locale: source.lang,
      embeddingModel: env.OLLAMA_EMBED_MODEL,
      embeddingInputVersion: embeddingInput.embeddingInputVersion,
    });

    const [existing] = await db
      .select({
        id: dictionaryReferenceEmbeddings.id,
        sourceHash: dictionaryReferenceEmbeddings.sourceHash,
      })
      .from(dictionaryReferenceEmbeddings)
      .where(
        and(
          eq(dictionaryReferenceEmbeddings.sourceId, sourceId),
          eq(dictionaryReferenceEmbeddings.embeddingModel, env.OLLAMA_EMBED_MODEL)
        )
      )
      .limit(1);

    if (existing?.sourceHash === sourceHash) {
      return { action: 'skipped' };
    }

    if (embeddingInput.lowInformation) {
      await removeDictionaryReferenceBySourceId(sourceId);
      return { action: 'skipped' };
    }

    let embeddingResult: DictionaryReferenceEmbeddingResult;
    try {
      embeddingResult = await embedDictionaryReferenceText(embeddingInput, options);
    } catch (error) {
      if (options.signal?.aborted || isJobCancellationError(error)) {
        await assertDictionaryReferenceIndexNotCancelled(options);
        throw error;
      }

      if (isRecoverableSourceEmbeddingError(error)) {
        await removeDictionaryReferenceBySourceId(sourceId);
        if (options.runId) {
          await recordDictionaryReferenceIndexFailure({
            runId: options.runId,
            sourceId,
            error,
          });
        }
        console.warn(
          `[DictionaryReference] Source ${sourceId} will use lexical-only fallback because Ollama returned a non-finite embedding.`
        );
        return { action: 'skipped' };
      }

      throw error;
    }
    validateDictionaryEmbeddingVector(sourceId, embeddingResult.embedding);
    await assertDictionaryReferenceIndexNotCancelled(options);
    const now = new Date();

    await db
      .insert(dictionaryReferenceEmbeddings)
      .values({
        sourceId,
        instanceId: source.instanceId,
        instanceIdShort: source.instanceIdShort,
        pack: source.pack,
        locale: source.lang,
        text: source.value,
        embedding: embeddingResult.embedding,
        embeddingModel: env.OLLAMA_EMBED_MODEL,
        embeddingInputVersion: embeddingInput.embeddingInputVersion,
        embeddingText: embeddingResult.embeddingText,
        embeddingTextHash: embeddingResult.embeddingTextHash,
        sanitizerWarnings: embeddingResult.warnings,
        sourceHash,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [dictionaryReferenceEmbeddings.sourceId, dictionaryReferenceEmbeddings.embeddingModel],
        set: {
          instanceId: source.instanceId,
          instanceIdShort: source.instanceIdShort,
          pack: source.pack,
          locale: source.lang,
          text: source.value,
          embedding: embeddingResult.embedding,
          embeddingInputVersion: embeddingInput.embeddingInputVersion,
          embeddingText: embeddingResult.embeddingText,
          embeddingTextHash: embeddingResult.embeddingTextHash,
          sanitizerWarnings: embeddingResult.warnings,
          sourceHash,
          updatedAt: now,
        },
      });

    await db
      .delete(dictionaryReferenceIndexFailures)
      .where(
        and(
          eq(dictionaryReferenceIndexFailures.sourceId, sourceId),
          eq(dictionaryReferenceIndexFailures.embeddingModel, env.OLLAMA_EMBED_MODEL)
        )
      )
      .catch((error) => {
        console.warn(`[DictionaryReference] Indexed source ${sourceId}, but failed to clear old failure records.`, error);
      });

    return { action: 'indexed' };
  } catch (error) {
    if (options.signal?.aborted || isJobCancellationError(error)) {
      await assertDictionaryReferenceIndexNotCancelled(options);
      throw error;
    }
    throw new DatabaseError(`Failed to sync dictionary reference embedding for source ${sourceId}`, error);
  }
}

export async function reindexDictionaryReferenceBatch(input: {
  runId?: string;
  cursor?: string;
  limit?: number;
  mode?: 'new' | 'resume' | 'stale';
  onProgress?: (progress: DictionaryReferenceReindexProgress) => Promise<void>;
  signal?: AbortSignal;
  assertNotCancelled?: () => Promise<void>;
} = {}): Promise<DictionaryReferenceReindexBatchResult> {
  const limit = normalizeLimit(input.limit, env.DICTIONARY_REFERENCE_REINDEX_BATCH_SIZE, 500);
  await assertDictionaryReferenceIndexNotCancelled(input);
  await verifyModelExists(env.OLLAMA_EMBED_MODEL);
  await assertDictionaryReferenceIndexNotCancelled(input);
  const vectorLocaleConfig = getDictionaryReferenceVectorLocaleConfig();
  const localeFilter = vectorLocaleConfig.isAllLocaleVectorIndex
    ? undefined
    : inArray(lot51StringSources.lang, vectorLocaleConfig.locales);
  const cursorFilter = input.cursor ? gt(lot51StringSources.id, input.cursor) : undefined;
  const rowsQuery = db
    .select({
      id: lot51StringSources.id,
      sourceHash: lot51StringSources.sourceHash,
      value: lot51StringSources.value,
      pack: lot51StringSources.pack,
      lang: lot51StringSources.lang,
    })
    .from(lot51StringSources);
  const rows =
    input.mode === 'stale'
      ? await rowsQuery
          .leftJoin(
            dictionaryReferenceEmbeddings,
            and(
              eq(dictionaryReferenceEmbeddings.sourceId, lot51StringSources.id),
              eq(dictionaryReferenceEmbeddings.embeddingModel, env.OLLAMA_EMBED_MODEL)
            )
          )
          .where(and(localeFilter, cursorFilter, getActiveDictionarySourceFilter(), getStaleDictionaryReferenceEmbeddingFilter()))
          .orderBy(asc(lot51StringSources.id))
          .limit(limit)
      : await rowsQuery
          .where(and(localeFilter, cursorFilter, getActiveDictionarySourceFilter()))
          .orderBy(asc(lot51StringSources.id))
          .limit(limit);

  let indexed = 0;
  let skipped = 0;
  let removed = 0;
  let failed = 0;
  let consecutiveFailures = 0;
  const failures: DictionaryReferenceReindexBatchResult['failures'] = [];

  const reportProgress = async (currentSourceId: string | null) => {
    await assertDictionaryReferenceIndexNotCancelled(input);
    await input.onProgress?.({
      stage: 'running',
      cursor: input.cursor ?? null,
      currentSourceId,
      fetched: rows.length,
      processed: indexed + skipped + removed + failed,
      indexed,
      skipped,
      removed,
      failed,
      limit,
    });
  };

  for (const row of rows) {
    await assertDictionaryReferenceIndexNotCancelled(input);
    await reportProgress(row.id);
    try {
      if (
        input.runId &&
        (await isDictionaryReferenceSourceQuarantined({
          sourceId: row.id,
          sourceHash: buildDictionaryReferenceCurrentSourceHash(row),
        }))
      ) {
        skipped += 1;
        await reportProgress(row.id);
        continue;
      }

      const result = await syncDictionaryReferenceForSource(row.id, { ...input, runId: input.runId });
      await assertDictionaryReferenceIndexNotCancelled(input);
      consecutiveFailures = 0;
      if (result.action === 'indexed') indexed += 1;
      if (result.action === 'skipped') skipped += 1;
      if (result.action === 'removed') removed += 1;
    } catch (error) {
      if (input.signal?.aborted || isJobCancellationError(error)) {
        await assertDictionaryReferenceIndexNotCancelled(input);
        throw error;
      }
      failed += 1;
      const message = getRootErrorMessage(error);
      const recordedFailure = input.runId
        ? await recordDictionaryReferenceIndexFailure({
            runId: input.runId,
            sourceId: row.id,
            error,
          }).catch((recordError) => {
            console.warn(
              `[DictionaryReference] Failed to persist index failure for source ${row.id}.`,
              recordError
            );
            return classifyDictionaryReferenceIndexError(error);
          })
        : classifyDictionaryReferenceIndexError(error);
      const recoverableSourceError = !recordedFailure.infrastructure;
      if (!recordedFailure.retryable) {
        await removeDictionaryReferenceBySourceId(row.id);
      }
      consecutiveFailures = recoverableSourceError ? 0 : consecutiveFailures + 1;
      if (failures.length < 25) {
        failures.push({ sourceId: row.id, message });
      }
      console.warn(
        `[DictionaryReference] Skipping source ${row.id} during reindex` +
          `${recoverableSourceError ? ` after ${recordedFailure.code}` : ''}: ${message}`
      );

      if (consecutiveFailures >= 5) {
        const stoppedReason =
          `Dictionary reference reindex paused after ${consecutiveFailures} consecutive infrastructure failures. ` +
          `Last error: ${message}`;
        await reportProgress(row.id);

        return {
          fetched: rows.length,
          indexed,
          skipped,
          removed,
          failed,
          failures,
          nextCursor: null,
          done: true,
          stoppedEarly: true,
          stoppedReason,
        };
      }
    }

    await reportProgress(row.id);
    await assertDictionaryReferenceIndexNotCancelled(input);
  }

  const nextCursor = rows.length === limit ? rows.at(-1)?.id ?? null : null;
  return {
    fetched: rows.length,
    indexed,
    skipped,
    removed,
    failed,
    failures,
    nextCursor,
    done: nextCursor === null,
  };
}
