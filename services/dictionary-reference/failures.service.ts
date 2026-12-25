import { and, count, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import { dictionaryReferenceIndexFailures } from '@/db/schema';
import { AppError, DatabaseError } from '@/lib/errors';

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
