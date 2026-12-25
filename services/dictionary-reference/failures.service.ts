import { and, count, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import { dictionaryReferenceIndexFailures, lot51StringSources } from '@/db/schema';
import { env } from '@/lib/env';
import { AppError, DatabaseError } from '@/lib/errors';
import {
  buildDictionaryEmbeddingInput,
  buildDictionaryReferenceSourceHash,
  getDictionaryEmbeddingInputPreview,
  truncatePreview,
} from './embedding-input';
import {
  classifyDictionaryReferenceIndexError,
  getRootErrorMessage,
  queueDictionaryReferenceJob,
} from './runs.service';

export interface DictionaryReferenceIndexFailureSummary {
  totalFailures: number;
  retryableFailures: number;
  quarantinedFailures: number;
  recentFailures: Array<{
    sourceId: string;
    runId: string;
    locale: string;
    pack: string;
    errorCode: string;
    errorMessage: string;
    retryable: boolean;
    attempts: number;
    lastSeenAt: string;
    sourceTextPreview: string | null;
    embeddingTextPreview: string | null;
    embeddingInputVersion: string | null;
    sanitizerWarnings: string[];
  }>;
  byErrorCode: Array<{
    errorCode: string;
    count: number;
  }>;
}

export interface DictionaryReferenceIndexFailureFilter {
  sourceIds?: string[];
  runId?: string;
  locale?: string;
  pack?: string;
  errorCode?: string;
  retryable?: boolean;
  limit?: number;
}

export interface DictionaryReferenceIndexFailureListItem {
  id: number;
  sourceId: string;
  runId: string;
  sourceHash: string;
  instanceId: string;
  instanceIdShort: string;
  locale: string;
  pack: string;
  embeddingModel: string;
  errorCode: string;
  errorMessage: string;
  retryable: boolean;
  attempts: number;
  firstSeenAt: string;
  lastSeenAt: string;
  sourceText: string | null;
  sanitizedPreview: string | null;
  sourceTextPreview: string | null;
  embeddingTextPreview: string | null;
  embeddingInputVersion: string | null;
  sanitizerWarnings: string[];
  embeddingInputPreview: {
    full: string;
    compact: string;
    minimal: string;
    embeddingText: string;
    sanitizedText: string;
    embeddingInputVersion: string;
    warnings: string[];
    lowInformation: boolean;
    reason: string | null;
  } | null;
}

export async function getDictionaryReferenceIndexFailureSummary(): Promise<DictionaryReferenceIndexFailureSummary> {
  const [
    [totalRow],
    [retryableRow],
    [quarantinedRow],
    recentRows,
    byErrorRows,
  ] = await Promise.all([
    db.select({ total: count() }).from(dictionaryReferenceIndexFailures),
    db
      .select({ total: count() })
      .from(dictionaryReferenceIndexFailures)
      .where(eq(dictionaryReferenceIndexFailures.retryable, true)),
    db
      .select({ total: count() })
      .from(dictionaryReferenceIndexFailures)
      .where(eq(dictionaryReferenceIndexFailures.retryable, false)),
    db
      .select({
        sourceId: dictionaryReferenceIndexFailures.sourceId,
        runId: dictionaryReferenceIndexFailures.runId,
        locale: dictionaryReferenceIndexFailures.locale,
        pack: dictionaryReferenceIndexFailures.pack,
        errorCode: dictionaryReferenceIndexFailures.errorCode,
        errorMessage: dictionaryReferenceIndexFailures.errorMessage,
        retryable: dictionaryReferenceIndexFailures.retryable,
        attempts: dictionaryReferenceIndexFailures.attempts,
        lastSeenAt: dictionaryReferenceIndexFailures.lastSeenAt,
        sourceTextPreview: dictionaryReferenceIndexFailures.sourceTextPreview,
        embeddingTextPreview: dictionaryReferenceIndexFailures.embeddingTextPreview,
        embeddingInputVersion: dictionaryReferenceIndexFailures.embeddingInputVersion,
        sanitizerWarnings: dictionaryReferenceIndexFailures.sanitizerWarnings,
      })
      .from(dictionaryReferenceIndexFailures)
      .orderBy(desc(dictionaryReferenceIndexFailures.lastSeenAt), desc(dictionaryReferenceIndexFailures.id))
      .limit(10),
    db
      .select({
        errorCode: dictionaryReferenceIndexFailures.errorCode,
        total: count(),
      })
      .from(dictionaryReferenceIndexFailures)
      .groupBy(dictionaryReferenceIndexFailures.errorCode)
      .orderBy(sql`count(*) desc`),
  ]);

  return {
    totalFailures: Number(totalRow?.total ?? 0),
    retryableFailures: Number(retryableRow?.total ?? 0),
    quarantinedFailures: Number(quarantinedRow?.total ?? 0),
    recentFailures: recentRows.map((row) => ({
      sourceId: row.sourceId,
      runId: row.runId,
      locale: row.locale,
      pack: row.pack,
      errorCode: row.errorCode,
      errorMessage: row.errorMessage,
      retryable: row.retryable,
      attempts: Number(row.attempts ?? 0),
      lastSeenAt: row.lastSeenAt.toISOString(),
      sourceTextPreview: row.sourceTextPreview,
      embeddingTextPreview: row.embeddingTextPreview,
      embeddingInputVersion: row.embeddingInputVersion,
      sanitizerWarnings: row.sanitizerWarnings ?? [],
    })),
    byErrorCode: byErrorRows.map((row) => ({
      errorCode: row.errorCode,
      count: Number(row.total ?? 0),
    })),
  };
}

export function buildFailureFilters(input: DictionaryReferenceIndexFailureFilter = {}): SQL<unknown> | undefined {
  const filters: Array<SQL<unknown>> = [];
  if (input.sourceIds?.length) {
    filters.push(inArray(dictionaryReferenceIndexFailures.sourceId, input.sourceIds));
  }
  if (input.runId) {
    filters.push(eq(dictionaryReferenceIndexFailures.runId, input.runId));
  }
  if (input.locale) {
    filters.push(eq(dictionaryReferenceIndexFailures.locale, input.locale));
  }
  if (input.pack) {
    filters.push(eq(dictionaryReferenceIndexFailures.pack, input.pack));
  }
  if (input.errorCode) {
    filters.push(eq(dictionaryReferenceIndexFailures.errorCode, input.errorCode));
  }
  if (typeof input.retryable === 'boolean') {
    filters.push(eq(dictionaryReferenceIndexFailures.retryable, input.retryable));
  }

  return filters.length > 0 ? and(...filters) : undefined;
}

export async function clearDictionaryReferenceIndexFailures(
  input: DictionaryReferenceIndexFailureFilter = {}
): Promise<{
  removedCount: number;
  removedSourceIds: string[];
  failureSummary: DictionaryReferenceIndexFailureSummary;
}> {
  try {
    const whereExpr = buildFailureFilters(input);
    if (!whereExpr) {
      throw new AppError('Refusing to clear dictionary failures without a scope filter.', 400, 'RESET_SCOPE_REQUIRED');
    }

    const removed = await db
      .delete(dictionaryReferenceIndexFailures)
      .where(whereExpr)
      .returning({ sourceId: dictionaryReferenceIndexFailures.sourceId });

    return {
      removedCount: removed.length,
      removedSourceIds: Array.from(new Set(removed.map((row) => row.sourceId))),
      failureSummary: await getDictionaryReferenceIndexFailureSummary(),
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new DatabaseError('Failed to clear dictionary reference index failures', error);
  }
}

export async function isDictionaryReferenceSourceQuarantined(input: {
  sourceId: string;
  sourceHash: string;
}): Promise<boolean> {
  const [row] = await db
    .select({ id: dictionaryReferenceIndexFailures.id })
    .from(dictionaryReferenceIndexFailures)
    .where(
      and(
        eq(dictionaryReferenceIndexFailures.sourceId, input.sourceId),
        eq(dictionaryReferenceIndexFailures.sourceHash, input.sourceHash),
        eq(dictionaryReferenceIndexFailures.embeddingModel, env.OLLAMA_EMBED_MODEL),
        eq(dictionaryReferenceIndexFailures.retryable, false),
        // Old NaN quarantines predate the latest fallback inputs, so let them retry once under the newer policy.
        or(
          sql`${dictionaryReferenceIndexFailures.errorCode} <> 'embedding_non_finite'`,
          ilike(dictionaryReferenceIndexFailures.errorMessage, '%raw_preserve%')
        )
      )
    )
    .limit(1);

  return Boolean(row);
}

export async function recordDictionaryReferenceIndexFailure(input: {
  runId: string;
  sourceId: string;
  error: unknown;
}): Promise<{ code: string; retryable: boolean; infrastructure: boolean; message: string }> {
  const [source] = await db
    .select({
      id: lot51StringSources.id,
      sourceHash: lot51StringSources.sourceHash,
      instanceId: lot51StringSources.instanceId,
      instanceIdShort: lot51StringSources.instanceIdShort,
      pack: lot51StringSources.pack,
      locale: lot51StringSources.lang,
      value: lot51StringSources.value,
    })
    .from(lot51StringSources)
    .where(eq(lot51StringSources.id, input.sourceId))
    .limit(1);

  const classification = classifyDictionaryReferenceIndexError(input.error);
  const message = getRootErrorMessage(input.error);
  if (!source) {
    return { ...classification, message };
  }

  const embeddingInput = buildDictionaryEmbeddingInput({
    value: source.value,
    pack: source.pack,
    lang: source.locale,
  });
  const sourceHash = buildDictionaryReferenceSourceHash({
    sourceHash: source.sourceHash,
    rawTextHash: embeddingInput.rawTextHash,
    embeddingTextHash: embeddingInput.embeddingTextHash,
    pack: source.pack,
    locale: source.locale,
    embeddingModel: env.OLLAMA_EMBED_MODEL,
    embeddingInputVersion: embeddingInput.embeddingInputVersion,
  });
  const now = new Date();
  await db
    .insert(dictionaryReferenceIndexFailures)
    .values({
      runId: input.runId,
      sourceId: source.id,
      sourceHash,
      instanceId: source.instanceId,
      instanceIdShort: source.instanceIdShort,
      pack: source.pack,
      locale: source.locale,
      embeddingModel: env.OLLAMA_EMBED_MODEL,
      embeddingInputVersion: embeddingInput.embeddingInputVersion,
      sourceTextPreview: truncatePreview(source.value),
      embeddingTextPreview: truncatePreview(embeddingInput.embeddingText),
      sanitizerWarnings: embeddingInput.warnings,
      errorCode: classification.code,
      errorMessage: message,
      retryable: classification.retryable,
      attempts: 1,
      firstSeenAt: now,
      lastSeenAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [
        dictionaryReferenceIndexFailures.sourceId,
        dictionaryReferenceIndexFailures.embeddingModel,
        dictionaryReferenceIndexFailures.sourceHash,
      ],
      set: {
        runId: input.runId,
        embeddingInputVersion: embeddingInput.embeddingInputVersion,
        sourceTextPreview: truncatePreview(source.value),
        embeddingTextPreview: truncatePreview(embeddingInput.embeddingText),
        sanitizerWarnings: embeddingInput.warnings,
        errorCode: classification.code,
        errorMessage: message,
        retryable: classification.retryable,
        attempts: sql`${dictionaryReferenceIndexFailures.attempts} + 1`,
        lastSeenAt: now,
        updatedAt: now,
      },
    });

  return { ...classification, message };
}

function normalizeFailureLimit(limit?: number): number {
  if (!limit || Number.isNaN(limit) || limit < 1) return 50;
  return Math.min(Math.floor(limit), 500);
}

function serializeFailureListItem(row: {
  id: number;
  sourceId: string;
  runId: string;
  sourceHash: string;
  instanceId: string;
  instanceIdShort: string;
  locale: string;
  pack: string;
  embeddingModel: string;
  errorCode: string;
  errorMessage: string;
  retryable: boolean;
  attempts: number;
  firstSeenAt: Date;
  lastSeenAt: Date;
  sourceText: string | null;
  sourceTextPreview: string | null;
  embeddingTextPreview: string | null;
  embeddingInputVersion: string | null;
  sanitizerWarnings: string[] | null;
}): DictionaryReferenceIndexFailureListItem {
  const preview = row.sourceText
    ? getDictionaryEmbeddingInputPreview({
        value: row.sourceText,
        pack: row.pack,
        lang: row.locale,
      })
    : null;

  return {
    id: row.id,
    sourceId: row.sourceId,
    runId: row.runId,
    sourceHash: row.sourceHash,
    instanceId: row.instanceId,
    instanceIdShort: row.instanceIdShort,
    locale: row.locale,
    pack: row.pack,
    embeddingModel: row.embeddingModel,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    retryable: row.retryable,
    attempts: Number(row.attempts ?? 0),
    firstSeenAt: row.firstSeenAt.toISOString(),
    lastSeenAt: row.lastSeenAt.toISOString(),
    sourceText: row.sourceText,
    sourceTextPreview: row.sourceTextPreview,
    embeddingTextPreview: row.embeddingTextPreview,
    embeddingInputVersion: row.embeddingInputVersion,
    sanitizerWarnings: row.sanitizerWarnings ?? [],
    sanitizedPreview: preview?.sanitized ?? null,
    embeddingInputPreview: preview
      ? {
          full: preview.full,
          compact: preview.compact,
          minimal: preview.minimal,
          embeddingText: preview.embeddingText,
          sanitizedText: preview.sanitized,
          embeddingInputVersion: preview.embeddingInputVersion,
          warnings: preview.warnings,
          lowInformation: preview.lowInformation,
          reason: preview.reason,
        }
      : null,
  };
}

export async function listDictionaryReferenceIndexFailures(
  input: DictionaryReferenceIndexFailureFilter = {}
): Promise<{
  failures: DictionaryReferenceIndexFailureListItem[];
  total: number;
  limit: number;
  filters: DictionaryReferenceIndexFailureFilter;
}> {
  try {
    const limit = normalizeFailureLimit(input.limit);
    const whereExpr = buildFailureFilters(input);
    const [[totalRow], rows] = await Promise.all([
      db.select({ total: count() }).from(dictionaryReferenceIndexFailures).where(whereExpr),
      db
        .select({
          id: dictionaryReferenceIndexFailures.id,
          sourceId: dictionaryReferenceIndexFailures.sourceId,
          runId: dictionaryReferenceIndexFailures.runId,
          sourceHash: dictionaryReferenceIndexFailures.sourceHash,
          instanceId: dictionaryReferenceIndexFailures.instanceId,
          instanceIdShort: dictionaryReferenceIndexFailures.instanceIdShort,
          locale: dictionaryReferenceIndexFailures.locale,
          pack: dictionaryReferenceIndexFailures.pack,
          embeddingModel: dictionaryReferenceIndexFailures.embeddingModel,
          errorCode: dictionaryReferenceIndexFailures.errorCode,
          errorMessage: dictionaryReferenceIndexFailures.errorMessage,
          retryable: dictionaryReferenceIndexFailures.retryable,
          attempts: dictionaryReferenceIndexFailures.attempts,
          firstSeenAt: dictionaryReferenceIndexFailures.firstSeenAt,
          lastSeenAt: dictionaryReferenceIndexFailures.lastSeenAt,
          sourceTextPreview: dictionaryReferenceIndexFailures.sourceTextPreview,
          embeddingTextPreview: dictionaryReferenceIndexFailures.embeddingTextPreview,
          embeddingInputVersion: dictionaryReferenceIndexFailures.embeddingInputVersion,
          sanitizerWarnings: dictionaryReferenceIndexFailures.sanitizerWarnings,
          sourceText: lot51StringSources.value,
        })
        .from(dictionaryReferenceIndexFailures)
        .leftJoin(lot51StringSources, eq(dictionaryReferenceIndexFailures.sourceId, lot51StringSources.id))
        .where(whereExpr)
        .orderBy(desc(dictionaryReferenceIndexFailures.lastSeenAt), desc(dictionaryReferenceIndexFailures.id))
        .limit(limit),
    ]);

    return {
      failures: rows.map(serializeFailureListItem),
      total: Number(totalRow?.total ?? 0),
      limit,
      filters: input,
    };
  } catch (error) {
    throw new DatabaseError('Failed to list dictionary reference index failures', error);
  }
}

export async function retryDictionaryReferenceIndexFailures(
  input: DictionaryReferenceIndexFailureFilter = {}
): Promise<{
  clearedCount: number;
  queuedCount: number;
  sourceIds: string[];
  failureSummary: DictionaryReferenceIndexFailureSummary;
}> {
  try {
    const whereExpr = buildFailureFilters(input);
    if (!whereExpr) {
      throw new AppError('Refusing to retry dictionary failures without a scope filter.', 400, 'RESET_SCOPE_REQUIRED');
    }

    const failures = await db
      .select({ sourceId: dictionaryReferenceIndexFailures.sourceId })
      .from(dictionaryReferenceIndexFailures)
      .where(whereExpr)
      .limit(normalizeFailureLimit(input.limit));
    const sourceIds = Array.from(new Set(failures.map((row) => row.sourceId)));
    if (sourceIds.length === 0) {
      return {
        clearedCount: 0,
        queuedCount: 0,
        sourceIds: [],
        failureSummary: await getDictionaryReferenceIndexFailureSummary(),
      };
    }

    const clearResult = await clearDictionaryReferenceIndexFailures({ sourceIds });
    for (const sourceId of sourceIds) {
      await queueDictionaryReferenceJob('sync', { sourceId });
    }

    return {
      clearedCount: clearResult.removedCount,
      queuedCount: sourceIds.length,
      sourceIds,
      failureSummary: await getDictionaryReferenceIndexFailureSummary(),
    };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new DatabaseError('Failed to retry dictionary reference index failures', error);
  }
}
