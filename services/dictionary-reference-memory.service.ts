import { and, asc, count, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import { db } from '@/db';
import {
  dictionaryReferenceEmbeddings,
  dictionaryReferenceIndexFailures,
  dictionaryReferenceIndexRuns,
  lot51StringSources,
} from '@/db/schema';
import { DatabaseError } from '@/lib/errors';
import { env } from '@/lib/env';
import {
  EMBEDDING_VECTOR_ANN_DIMENSIONS,
  EMBEDDING_VECTOR_ANN_SQL_TYPE,
  EMBEDDING_VECTOR_SQL_TYPE,
} from '@/lib/embedding-config';
import { isRelevantVectorDistance } from '@/lib/vector-thresholds';
import { isJobCancellationError } from '@/lib/job-cancellation';
import {
  buildDictionaryEmbeddingInput,
  compactDictionaryTextForEmbedding,
  DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION,
} from './dictionary-reference/embedding-input';
import {
  getDictionaryReferenceIndexFailureSummary,
  type DictionaryReferenceIndexFailureSummary,
} from './dictionary-reference/failures.service';
import { embedDictionaryReferenceText } from './dictionary-reference/indexer.service';
import {
  getCrossLocaleReferenceLocaleRank,
  getDictionaryReferenceVectorLocaleConfig,
  normalizeLimit,
} from './dictionary-reference/locale-config';
import {
  getDictionaryReferenceResetAvailability,
  type DictionaryReferenceResetAvailability,
} from './dictionary-reference/reset.service';
import {
  getActiveDictionarySourceFilter,
  getStalledReindexFailureReason,
  markDictionaryReferenceIndexRunStopped,
  serializeRun,
  type DictionaryReferenceIndexRunSummary,
} from './dictionary-reference/runs.service';

export {
  buildDictionaryEmbeddingAttempts,
  buildDictionaryEmbeddingInput,
  DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION,
  type DictionaryEmbeddingInput,
} from './dictionary-reference/embedding-input';
export {
  clearDictionaryReferenceIndexFailures,
  listDictionaryReferenceIndexFailures,
  retryDictionaryReferenceIndexFailures,
  type DictionaryReferenceIndexFailureFilter,
  type DictionaryReferenceIndexFailureListItem,
  type DictionaryReferenceIndexFailureSummary,
} from './dictionary-reference/failures.service';
export {
  reindexDictionaryReferenceBatch,
  removeDictionaryReferenceBySourceId,
  syncDictionaryReferenceForSource,
  validateDictionaryEmbeddingVector,
  type DictionaryReferenceReindexProgress,
} from './dictionary-reference/indexer.service';
export { shouldVectorIndexDictionaryReferenceLocale } from './dictionary-reference/locale-config';
export {
  resetDictionaryReferenceVectorIndex,
  type DictionaryReferenceResetAvailability,
  type DictionaryReferenceResetResult,
  type DictionaryReferenceResetScope,
} from './dictionary-reference/reset.service';
export {
  applyDictionaryReferenceIndexBatchResult,
  classifyDictionaryReferenceIndexError,
  getDictionaryReferenceReindexQueueActivity,
  markDictionaryReferenceIndexRunRunning,
  markDictionaryReferenceIndexRunStopped,
  requestDictionaryReferenceReindexRunStop,
  resumeDictionaryReferenceReindexRun,
  scheduleDictionaryReferenceReindexAll,
  scheduleDictionaryReferenceSync,
  updateDictionaryReferenceIndexRunProgress,
  type DictionaryReferenceIndexRunStatus,
  type DictionaryReferenceIndexRunSummary,
  type DictionaryReferenceReindexBatchResult,
  type DictionaryReferenceReindexQueueActivity,
} from './dictionary-reference/runs.service';

export interface DictionaryReferenceMatch {
  sourceId: string;
  instanceId: string;
  instanceIdShort: string;
  pack: string;
  locale: string;
  text: string;
  distance: number | null;
  matchType: 'exact_instance' | 'vector' | 'lexical';
}

export interface DictionaryReferenceVersionBreakdown {
  key: string;
  embeddingRows: number;
  indexedSources: number;
  isCurrent: boolean;
}

export interface DictionaryReferenceSanitizerSummary {
  currentVersion: string;
  currentIndexedSources: number;
  currentEmbeddingRows: number;
  staleSources: number;
  staleEmbeddingRows: number;
  legacyEmbeddingRows: number;
  currentCoveragePercent: number;
}

export interface DictionaryReferenceEffectiveProgress {
  totalIndexableSources: number;
  indexedSources: number;
  quarantinedSources: number;
  retryableFailureSources: number;
  lowInformationSources: number;
  skippedRunSources: number;
  removedRunSources: number;
  failedRunSources: number;
  processedEffective: number;
  pendingSources: number;
  coveragePercent: number;
  effectiveProcessedPercent: number;
}

export interface DictionaryReferenceMissingDiagnostics {
  missingSources: number;
  rawMissingSources: number;
  pendingIndexableSources: number;
  effectivePendingSources: number;
  hasActionableMissingSources: boolean;
  lowInformationSources: number;
  quarantinedSources: number;
  retryableFailureSources: number;
  staleVersionSources: number;
  skippedRunSources: number;
  queuedOrRunning: boolean;
  queueHasActiveWork: boolean;
  staleQueuedRunRecord: boolean;
  currentRunStatus: DictionaryReferenceIndexRunSummary['status'] | null;
  currentRunId: string | null;
  samples: DictionaryReferenceMissingDiagnosticsSamples;
}

export interface DictionaryReferenceMissingDiagnosticsSample {
  sourceId: string;
  instanceId: string;
  instanceIdShort: string;
  pack: string;
  locale: string;
  sourceTextPreview: string;
  reason: string;
  errorCode?: string | null;
  retryable?: boolean | null;
  runId?: string | null;
  embeddingInputVersion?: string | null;
}

export interface DictionaryReferenceMissingDiagnosticsSamples {
  pendingIndexable: DictionaryReferenceMissingDiagnosticsSample[];
  retryableFailures: DictionaryReferenceMissingDiagnosticsSample[];
  quarantinedFailures: DictionaryReferenceMissingDiagnosticsSample[];
  staleVersion: DictionaryReferenceMissingDiagnosticsSample[];
  lowInformationSkipped: DictionaryReferenceMissingDiagnosticsSample[];
}

export interface DictionaryReferenceIndexOperationalStatus {
  latestRun: DictionaryReferenceIndexRunSummary | null;
  currentRun: DictionaryReferenceIndexRunSummary | null;
  resumableRun: DictionaryReferenceIndexRunSummary | null;
  recentRuns: DictionaryReferenceIndexRunSummary[];
  failureSummary: DictionaryReferenceIndexFailureSummary;
  effectiveProgress: DictionaryReferenceEffectiveProgress;
  resetAvailability: DictionaryReferenceResetAvailability;
}

export interface DictionaryReferenceIndexStatus {
  totalDictionaryRows: number;
  dictionaryRows: number;
  embeddingRows: number;
  indexedSources: number;
  missingSources: number;
  coveragePercent: number;
  embeddingModel: string;
  vectorLocales: string[];
  isAllLocaleVectorIndex: boolean;
  isVectorReady: boolean;
  byLocale: DictionaryReferenceCoverageBreakdown[];
  byPack: DictionaryReferenceCoverageBreakdown[];
  embeddingInputVersion: string;
  currentIndexedSources: number;
  staleSources: number;
  byVersion: DictionaryReferenceVersionBreakdown[];
  sanitizerSummary: DictionaryReferenceSanitizerSummary;
}

export function buildDictionaryReferenceMissingDiagnostics(input: {
  status: DictionaryReferenceIndexStatus;
  operationalStatus: DictionaryReferenceIndexOperationalStatus;
  queueHasActiveWork?: boolean;
}): DictionaryReferenceMissingDiagnostics {
  const progress = input.operationalStatus.effectiveProgress;
  const currentRun = input.operationalStatus.currentRun;
  const currentRunLooksQueued = Boolean(currentRun && ['queued', 'running', 'stopping'].includes(currentRun.status));
  const queueHasActiveWork = input.queueHasActiveWork ?? currentRunLooksQueued;
  const rawMissingSources = input.status.missingSources;
  const effectivePendingSources = progress.pendingSources;

  return {
    missingSources: rawMissingSources,
    rawMissingSources,
    pendingIndexableSources: effectivePendingSources,
    effectivePendingSources,
    hasActionableMissingSources: effectivePendingSources > 0,
    lowInformationSources: progress.lowInformationSources,
    quarantinedSources: progress.quarantinedSources,
    retryableFailureSources: progress.retryableFailureSources,
    staleVersionSources: input.status.staleSources,
    skippedRunSources: progress.skippedRunSources,
    queuedOrRunning: currentRunLooksQueued && queueHasActiveWork,
    queueHasActiveWork,
    staleQueuedRunRecord: currentRunLooksQueued && !queueHasActiveWork,
    currentRunStatus: currentRun?.status ?? null,
    currentRunId: currentRun?.runId ?? null,
    samples: {
      pendingIndexable: [],
      retryableFailures: [],
      quarantinedFailures: [],
      staleVersion: [],
      lowInformationSkipped: [],
    },
  };
}

export async function getDictionaryReferenceMissingDiagnosticsSamples(
  limit = 5
): Promise<DictionaryReferenceMissingDiagnosticsSamples> {
  const sampleLimit = Math.max(1, Math.min(20, limit));
  const vectorLocaleConfig = getDictionaryReferenceVectorLocaleConfig();
  const dictionaryLocaleFilter = vectorLocaleConfig.isAllLocaleVectorIndex
    ? undefined
    : inArray(lot51StringSources.lang, vectorLocaleConfig.locales);
  const failureLocaleFilter = vectorLocaleConfig.isAllLocaleVectorIndex
    ? undefined
    : inArray(dictionaryReferenceIndexFailures.locale, vectorLocaleConfig.locales);

  const compactSourcePreview = (value: string | null | undefined) => (value ?? '').slice(0, 180);
  const compactSourceRow = (row: {
    sourceId: string;
    instanceId: string;
    instanceIdShort: string;
    pack: string;
    locale: string;
    sourceTextPreview: string | null;
    reason: string;
    errorCode?: string | null;
    retryable?: boolean | null;
    runId?: string | null;
    embeddingInputVersion?: string | null;
  }): DictionaryReferenceMissingDiagnosticsSample => ({
    sourceId: row.sourceId,
    instanceId: row.instanceId,
    instanceIdShort: row.instanceIdShort,
    pack: row.pack,
    locale: row.locale,
    sourceTextPreview: compactSourcePreview(row.sourceTextPreview),
    reason: row.reason,
    errorCode: row.errorCode ?? null,
    retryable: row.retryable ?? null,
    runId: row.runId ?? null,
    embeddingInputVersion: row.embeddingInputVersion ?? null,
  });

  const [pendingRows, retryableRows, quarantinedRows, staleRows, lowInformationRows] = await Promise.all([
    db
      .select({
        sourceId: sql<string>`${lot51StringSources.id}::text`,
        instanceId: lot51StringSources.instanceId,
        instanceIdShort: lot51StringSources.instanceIdShort,
        pack: lot51StringSources.pack,
        locale: lot51StringSources.lang,
        sourceTextPreview: lot51StringSources.value,
        reason: sql<string>`'Missing current vector embedding'`,
      })
      .from(lot51StringSources)
      .where(
        and(
          dictionaryLocaleFilter,
          sql`not exists (
            select 1
            from ${dictionaryReferenceEmbeddings}
            where ${dictionaryReferenceEmbeddings.sourceId} = ${lot51StringSources.id}
              and ${dictionaryReferenceEmbeddings.embeddingModel} = ${env.OLLAMA_EMBED_MODEL}
              and coalesce(${dictionaryReferenceEmbeddings.embeddingInputVersion}, '') = ${DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION}
          )`
        )
      )
      .orderBy(asc(lot51StringSources.pack), asc(lot51StringSources.lang), asc(lot51StringSources.instanceId))
      .limit(sampleLimit),
    db
      .select({
        sourceId: sql<string>`${dictionaryReferenceIndexFailures.sourceId}::text`,
        instanceId: dictionaryReferenceIndexFailures.instanceId,
        instanceIdShort: dictionaryReferenceIndexFailures.instanceIdShort,
        pack: dictionaryReferenceIndexFailures.pack,
        locale: dictionaryReferenceIndexFailures.locale,
        sourceTextPreview: dictionaryReferenceIndexFailures.sourceTextPreview,
        reason: sql<string>`'Retryable embedding failure'`,
        errorCode: dictionaryReferenceIndexFailures.errorCode,
        retryable: dictionaryReferenceIndexFailures.retryable,
        runId: dictionaryReferenceIndexFailures.runId,
        embeddingInputVersion: dictionaryReferenceIndexFailures.embeddingInputVersion,
      })
      .from(dictionaryReferenceIndexFailures)
      .where(
        and(
          eq(dictionaryReferenceIndexFailures.embeddingModel, env.OLLAMA_EMBED_MODEL),
          eq(dictionaryReferenceIndexFailures.retryable, true),
          failureLocaleFilter
        )
      )
      .orderBy(desc(dictionaryReferenceIndexFailures.lastSeenAt))
      .limit(sampleLimit),
    db
      .select({
        sourceId: sql<string>`${dictionaryReferenceIndexFailures.sourceId}::text`,
        instanceId: dictionaryReferenceIndexFailures.instanceId,
        instanceIdShort: dictionaryReferenceIndexFailures.instanceIdShort,
        pack: dictionaryReferenceIndexFailures.pack,
        locale: dictionaryReferenceIndexFailures.locale,
        sourceTextPreview: dictionaryReferenceIndexFailures.sourceTextPreview,
        reason: sql<string>`'Quarantined non-retryable embedding failure'`,
        errorCode: dictionaryReferenceIndexFailures.errorCode,
        retryable: dictionaryReferenceIndexFailures.retryable,
        runId: dictionaryReferenceIndexFailures.runId,
        embeddingInputVersion: dictionaryReferenceIndexFailures.embeddingInputVersion,
      })
      .from(dictionaryReferenceIndexFailures)
      .where(
        and(
          eq(dictionaryReferenceIndexFailures.embeddingModel, env.OLLAMA_EMBED_MODEL),
          eq(dictionaryReferenceIndexFailures.retryable, false),
          sql`${dictionaryReferenceIndexFailures.errorCode} <> 'skipped_low_information'`,
          failureLocaleFilter
        )
      )
      .orderBy(desc(dictionaryReferenceIndexFailures.lastSeenAt))
      .limit(sampleLimit),
    db
      .select({
        sourceId: sql<string>`${lot51StringSources.id}::text`,
        instanceId: lot51StringSources.instanceId,
        instanceIdShort: lot51StringSources.instanceIdShort,
        pack: lot51StringSources.pack,
        locale: lot51StringSources.lang,
        sourceTextPreview: lot51StringSources.value,
        reason: sql<string>`'Embedding input version is stale'`,
        embeddingInputVersion: dictionaryReferenceEmbeddings.embeddingInputVersion,
      })
      .from(dictionaryReferenceEmbeddings)
      .innerJoin(lot51StringSources, eq(lot51StringSources.id, dictionaryReferenceEmbeddings.sourceId))
      .where(
        and(
          eq(dictionaryReferenceEmbeddings.embeddingModel, env.OLLAMA_EMBED_MODEL),
          dictionaryLocaleFilter,
          sql`coalesce(${dictionaryReferenceEmbeddings.embeddingInputVersion}, '') <> ${DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION}`
        )
      )
      .orderBy(asc(lot51StringSources.pack), asc(lot51StringSources.lang), asc(lot51StringSources.instanceId))
      .limit(sampleLimit),
    db
      .select({
        sourceId: sql<string>`${dictionaryReferenceIndexFailures.sourceId}::text`,
        instanceId: dictionaryReferenceIndexFailures.instanceId,
        instanceIdShort: dictionaryReferenceIndexFailures.instanceIdShort,
        pack: dictionaryReferenceIndexFailures.pack,
        locale: dictionaryReferenceIndexFailures.locale,
        sourceTextPreview: dictionaryReferenceIndexFailures.sourceTextPreview,
        reason: sql<string>`'Low-information row intentionally skipped'`,
        errorCode: dictionaryReferenceIndexFailures.errorCode,
        retryable: dictionaryReferenceIndexFailures.retryable,
        runId: dictionaryReferenceIndexFailures.runId,
        embeddingInputVersion: dictionaryReferenceIndexFailures.embeddingInputVersion,
      })
      .from(dictionaryReferenceIndexFailures)
      .where(
        and(
          eq(dictionaryReferenceIndexFailures.embeddingModel, env.OLLAMA_EMBED_MODEL),
          eq(dictionaryReferenceIndexFailures.errorCode, 'skipped_low_information'),
          failureLocaleFilter
        )
      )
      .orderBy(desc(dictionaryReferenceIndexFailures.lastSeenAt))
      .limit(sampleLimit),
  ]);

  return {
    pendingIndexable: pendingRows.map(compactSourceRow),
    retryableFailures: retryableRows.map(compactSourceRow),
    quarantinedFailures: quarantinedRows.map(compactSourceRow),
    staleVersion: staleRows.map(compactSourceRow),
    lowInformationSkipped: lowInformationRows.map(compactSourceRow),
  };
}

export interface DictionaryReferenceCoverageBreakdown {
  key: string;
  dictionaryRows: number;
  embeddingRows: number;
  indexedSources: number;
  missingSources: number;
  coveragePercent: number;
}

function getCurrentEmbeddingVersionFilter() {
  return eq(
    dictionaryReferenceEmbeddings.embeddingInputVersion,
    DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION
  );
}

export async function getDictionaryReferenceIndexStatus(): Promise<DictionaryReferenceIndexStatus> {
  try {
    const vectorLocaleConfig = getDictionaryReferenceVectorLocaleConfig();
    const dictionaryLocaleFilter = vectorLocaleConfig.isAllLocaleVectorIndex
      ? undefined
      : inArray(lot51StringSources.lang, vectorLocaleConfig.locales);
    const embeddingLocaleFilter = vectorLocaleConfig.isAllLocaleVectorIndex
      ? undefined
      : inArray(dictionaryReferenceEmbeddings.locale, vectorLocaleConfig.locales);

    const currentEmbeddingFilter = and(
      eq(dictionaryReferenceEmbeddings.embeddingModel, env.OLLAMA_EMBED_MODEL),
      embeddingLocaleFilter,
      getCurrentEmbeddingVersionFilter()
    );
    const modelEmbeddingFilter = and(
      eq(dictionaryReferenceEmbeddings.embeddingModel, env.OLLAMA_EMBED_MODEL),
      embeddingLocaleFilter
    );
    const staleEmbeddingFilter = and(
      eq(dictionaryReferenceEmbeddings.embeddingModel, env.OLLAMA_EMBED_MODEL),
      embeddingLocaleFilter,
      sql`coalesce(${dictionaryReferenceEmbeddings.embeddingInputVersion}, '') <> ${DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION}`
    );

    const [
      [totalDictionaryCount],
      [dictionaryCount],
      [allEmbeddingCount],
      [currentEmbeddingCount],
      [staleEmbeddingCount],
      [legacyEmbeddingCount],
      sourceLocales,
      sourcePacks,
      embeddingLocales,
      embeddingPacks,
      versionRows,
    ] = await Promise.all([
      db.select({ total: count() }).from(lot51StringSources),
      db.select({ total: count() }).from(lot51StringSources).where(dictionaryLocaleFilter),
      db
        .select({
          total: count(),
          indexedSources: sql<number>`count(distinct ${dictionaryReferenceEmbeddings.sourceId})::int`,
        })
        .from(dictionaryReferenceEmbeddings)
        .where(modelEmbeddingFilter),
      db
        .select({
          total: count(),
          indexedSources: sql<number>`count(distinct ${dictionaryReferenceEmbeddings.sourceId})::int`,
        })
        .from(dictionaryReferenceEmbeddings)
        .where(currentEmbeddingFilter),
      db
        .select({
          total: count(),
          indexedSources: sql<number>`count(distinct ${dictionaryReferenceEmbeddings.sourceId})::int`,
        })
        .from(dictionaryReferenceEmbeddings)
        .where(staleEmbeddingFilter),
      db
        .select({ total: count() })
        .from(dictionaryReferenceEmbeddings)
        .where(
          and(
            eq(dictionaryReferenceEmbeddings.embeddingModel, env.OLLAMA_EMBED_MODEL),
            embeddingLocaleFilter,
            isNull(dictionaryReferenceEmbeddings.embeddingInputVersion)
          )
        ),
      db
        .select({
          key: lot51StringSources.lang,
          dictionaryRows: count(),
        })
        .from(lot51StringSources)
        .where(dictionaryLocaleFilter)
        .groupBy(lot51StringSources.lang),
      db
        .select({
          key: lot51StringSources.pack,
          dictionaryRows: count(),
        })
        .from(lot51StringSources)
        .where(dictionaryLocaleFilter)
        .groupBy(lot51StringSources.pack),
      db
        .select({
          key: dictionaryReferenceEmbeddings.locale,
          embeddingRows: count(),
          indexedSources: sql<number>`count(distinct ${dictionaryReferenceEmbeddings.sourceId})::int`,
        })
        .from(dictionaryReferenceEmbeddings)
        .where(currentEmbeddingFilter)
        .groupBy(dictionaryReferenceEmbeddings.locale),
      db
        .select({
          key: dictionaryReferenceEmbeddings.pack,
          embeddingRows: count(),
          indexedSources: sql<number>`count(distinct ${dictionaryReferenceEmbeddings.sourceId})::int`,
        })
        .from(dictionaryReferenceEmbeddings)
        .where(currentEmbeddingFilter)
        .groupBy(dictionaryReferenceEmbeddings.pack),
      db
        .select({
          key: sql<string>`coalesce(${dictionaryReferenceEmbeddings.embeddingInputVersion}, 'legacy/unknown')`,
          embeddingRows: count(),
          indexedSources: sql<number>`count(distinct ${dictionaryReferenceEmbeddings.sourceId})::int`,
        })
        .from(dictionaryReferenceEmbeddings)
        .where(modelEmbeddingFilter)
        .groupBy(sql`coalesce(${dictionaryReferenceEmbeddings.embeddingInputVersion}, 'legacy/unknown')`)
        .orderBy(sql`count(*) desc`),
    ]);

    const totalDictionaryRows = Number(totalDictionaryCount?.total ?? 0);
    const dictionaryRows = Number(dictionaryCount?.total ?? 0);
    const embeddingRows = Number(allEmbeddingCount?.total ?? 0);
    const indexedSources = Number(currentEmbeddingCount?.indexedSources ?? 0);
    const currentEmbeddingRows = Number(currentEmbeddingCount?.total ?? 0);
    const staleSources = Number(staleEmbeddingCount?.indexedSources ?? 0);
    const staleEmbeddingRows = Number(staleEmbeddingCount?.total ?? 0);
    const legacyEmbeddingRows = Number(legacyEmbeddingCount?.total ?? 0);
    const missingSources = Math.max(0, dictionaryRows - indexedSources);
    const coveragePercent =
      dictionaryRows === 0 ? 100 : Math.min(100, Math.round((indexedSources / dictionaryRows) * 10000) / 100);
    const byVersion = versionRows.map((row) => ({
      key: row.key,
      embeddingRows: Number(row.embeddingRows ?? 0),
      indexedSources: Number(row.indexedSources ?? 0),
      isCurrent: row.key === DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION,
    }));

    return {
      totalDictionaryRows,
      dictionaryRows,
      embeddingRows,
      indexedSources,
      missingSources,
      coveragePercent,
      embeddingModel: env.OLLAMA_EMBED_MODEL,
      vectorLocales: vectorLocaleConfig.isAllLocaleVectorIndex ? ['all'] : vectorLocaleConfig.locales,
      isAllLocaleVectorIndex: vectorLocaleConfig.isAllLocaleVectorIndex,
      isVectorReady: dictionaryRows > 0 && missingSources === 0,
      byLocale: mergeDictionaryReferenceCoverage(sourceLocales, embeddingLocales),
      byPack: mergeDictionaryReferenceCoverage(sourcePacks, embeddingPacks),
      embeddingInputVersion: DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION,
      currentIndexedSources: indexedSources,
      staleSources,
      byVersion,
      sanitizerSummary: {
        currentVersion: DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION,
        currentIndexedSources: indexedSources,
        currentEmbeddingRows,
        staleSources,
        staleEmbeddingRows,
        legacyEmbeddingRows,
        currentCoveragePercent: coveragePercent,
      },
    };
  } catch (error) {
    throw new DatabaseError('Failed to read dictionary reference index status', error);
  }
}

async function getDictionaryReferenceEffectiveProgress(input?: {
  latestRun?: DictionaryReferenceIndexRunSummary | null;
  status?: DictionaryReferenceIndexStatus;
}): Promise<DictionaryReferenceEffectiveProgress> {
  const [status, [quarantinedRow], [retryableRow], [lowInformationRow]] = await Promise.all([
    input?.status ?? getDictionaryReferenceIndexStatus(),
    db
      .select({
        total: sql<number>`count(distinct ${dictionaryReferenceIndexFailures.sourceId})::int`,
      })
      .from(dictionaryReferenceIndexFailures)
      .where(
        and(
          eq(dictionaryReferenceIndexFailures.embeddingModel, env.OLLAMA_EMBED_MODEL),
          eq(dictionaryReferenceIndexFailures.retryable, false)
        )
      ),
    db
      .select({
        total: sql<number>`count(distinct ${dictionaryReferenceIndexFailures.sourceId})::int`,
      })
      .from(dictionaryReferenceIndexFailures)
      .where(
        and(
          eq(dictionaryReferenceIndexFailures.embeddingModel, env.OLLAMA_EMBED_MODEL),
          eq(dictionaryReferenceIndexFailures.retryable, true)
        )
      ),
    db
      .select({
        total: sql<number>`count(distinct ${dictionaryReferenceIndexFailures.sourceId})::int`,
      })
      .from(dictionaryReferenceIndexFailures)
      .where(
        and(
          eq(dictionaryReferenceIndexFailures.embeddingModel, env.OLLAMA_EMBED_MODEL),
          eq(dictionaryReferenceIndexFailures.errorCode, 'skipped_low_information')
        )
      ),
  ]);
  const latestRun = input?.latestRun ?? null;
  const quarantinedSources = Number(quarantinedRow?.total ?? 0);
  const retryableFailureSources = Number(retryableRow?.total ?? 0);
  const lowInformationSources = Number(lowInformationRow?.total ?? 0);
  const skippedRunSources = Number(latestRun?.skipped ?? 0);
  const effectiveSkippedSources = Math.max(lowInformationSources, skippedRunSources);
  const processedEffective = Math.min(
    status.dictionaryRows,
    status.indexedSources + quarantinedSources + effectiveSkippedSources + Number(latestRun?.removed ?? 0)
  );
  const pendingSources = Math.max(0, status.dictionaryRows - processedEffective);

  return {
    totalIndexableSources: status.dictionaryRows,
    indexedSources: status.indexedSources,
    quarantinedSources,
    retryableFailureSources,
    lowInformationSources,
    skippedRunSources,
    removedRunSources: Number(latestRun?.removed ?? 0),
    failedRunSources: Number(latestRun?.failed ?? 0),
    processedEffective,
    pendingSources,
    coveragePercent: status.coveragePercent,
    effectiveProcessedPercent:
      status.dictionaryRows === 0
        ? 100
        : Math.min(100, Math.round((processedEffective / status.dictionaryRows) * 10000) / 100),
  };
}

export async function getDictionaryReferenceIndexOperationalStatus(): Promise<DictionaryReferenceIndexOperationalStatus> {
  try {
    const [recentRows, currentRows, resumableRows, failureSummary, resetAvailability] = await Promise.all([
      db
        .select()
        .from(dictionaryReferenceIndexRuns)
        .orderBy(desc(dictionaryReferenceIndexRuns.updatedAt), desc(dictionaryReferenceIndexRuns.id))
        .limit(10),
      db
        .select()
        .from(dictionaryReferenceIndexRuns)
        .where(inArray(dictionaryReferenceIndexRuns.status, ['queued', 'running', 'stopping']))
        .orderBy(desc(dictionaryReferenceIndexRuns.updatedAt), desc(dictionaryReferenceIndexRuns.id))
        .limit(1),
      db
        .select()
        .from(dictionaryReferenceIndexRuns)
        .where(inArray(dictionaryReferenceIndexRuns.status, ['paused', 'failed', 'stopped']))
        .orderBy(desc(dictionaryReferenceIndexRuns.updatedAt), desc(dictionaryReferenceIndexRuns.id))
        .limit(1),
      getDictionaryReferenceIndexFailureSummary(),
      getDictionaryReferenceResetAvailability(),
    ]);

    const currentRunRow = currentRows[0] ?? null;
    if (currentRunRow && resetAvailability.activeJobs === 0 && resetAvailability.queuedJobs === 0) {
      const stalledReason = await getStalledReindexFailureReason(currentRunRow.runId).catch((error) => {
        console.warn(
          `[DictionaryReference] Failed to inspect stalled reindex failures for run ${currentRunRow.runId}.`,
          error
        );
        return null;
      });

      if (stalledReason) {
        await markDictionaryReferenceIndexRunStopped({
          runId: currentRunRow.runId,
          status: 'failed',
          reason: stalledReason,
        });
        return getDictionaryReferenceIndexOperationalStatus();
      }
    }

    const recentRuns = recentRows.map(serializeRun);
    const latestRun = recentRuns[0] ?? null;
    return {
      latestRun,
      currentRun: currentRows[0] ? serializeRun(currentRows[0]) : null,
      resumableRun: resumableRows[0] ? serializeRun(resumableRows[0]) : null,
      recentRuns,
      failureSummary,
      effectiveProgress: await getDictionaryReferenceEffectiveProgress({ latestRun }),
      resetAvailability,
    };
  } catch (error) {
    throw new DatabaseError('Failed to read dictionary reference index run status', error);
  }
}

function mergeDictionaryReferenceCoverage(
  sourceRows: Array<{ key: string; dictionaryRows: number }>,
  embeddingRows: Array<{ key: string; embeddingRows: number; indexedSources: number }>
): DictionaryReferenceCoverageBreakdown[] {
  const embeddingByKey = new Map(
    embeddingRows.map((row) => [
      row.key,
      {
        embeddingRows: Number(row.embeddingRows ?? 0),
        indexedSources: Number(row.indexedSources ?? 0),
      },
    ])
  );

  return sourceRows
    .map((row) => {
      const dictionaryRows = Number(row.dictionaryRows ?? 0);
      const embedding = embeddingByKey.get(row.key) ?? { embeddingRows: 0, indexedSources: 0 };
      const missingSources = Math.max(0, dictionaryRows - embedding.indexedSources);
      const coveragePercent =
        dictionaryRows === 0 ? 100 : Math.min(100, Math.round((embedding.indexedSources / dictionaryRows) * 10000) / 100);

      return {
        key: row.key,
        dictionaryRows,
        embeddingRows: embedding.embeddingRows,
        indexedSources: embedding.indexedSources,
        missingSources,
        coveragePercent,
      };
    })
    .sort((a, b) => b.dictionaryRows - a.dictionaryRows || a.key.localeCompare(b.key));
}

export async function getExactDictionaryReferences(input: {
  instanceId: string;
  pack?: string | null;
  limit?: number;
}): Promise<DictionaryReferenceMatch[]> {
  const limit = normalizeLimit(input.limit, 12, 50);
  const candidateLimit = Math.max(limit * 3, 50);
  const whereExpr = input.pack
    ? and(eq(lot51StringSources.instanceId, input.instanceId), eq(lot51StringSources.pack, input.pack), getActiveDictionarySourceFilter())
    : and(eq(lot51StringSources.instanceId, input.instanceId), getActiveDictionarySourceFilter());

  const rows = await db
    .select({
      sourceId: lot51StringSources.id,
      instanceId: lot51StringSources.instanceId,
      instanceIdShort: lot51StringSources.instanceIdShort,
      pack: lot51StringSources.pack,
      locale: lot51StringSources.lang,
      text: lot51StringSources.value,
    })
    .from(lot51StringSources)
    .where(whereExpr)
    .orderBy(
      input.pack ? sql`case when ${lot51StringSources.pack} = ${input.pack} then 0 else 1 end` : asc(lot51StringSources.pack),
      asc(lot51StringSources.lang)
    )
    .limit(candidateLimit);

  return rows
    .sort((left, right) => {
      if (input.pack) {
        const leftPackRank = left.pack === input.pack ? 0 : 1;
        const rightPackRank = right.pack === input.pack ? 0 : 1;
        if (leftPackRank !== rightPackRank) return leftPackRank - rightPackRank;
      } else {
        const packSort = left.pack.localeCompare(right.pack);
        if (packSort !== 0) return packSort;
      }

      const localeRankSort =
        getCrossLocaleReferenceLocaleRank(left.locale) - getCrossLocaleReferenceLocaleRank(right.locale);
      if (localeRankSort !== 0) return localeRankSort;

      return left.locale.localeCompare(right.locale) || left.sourceId.localeCompare(right.sourceId);
    })
    .slice(0, limit)
    .map((row) => ({
      ...row,
      distance: null,
      matchType: 'exact_instance',
    }));
}

type DictionaryReferenceVectorRow = Omit<DictionaryReferenceMatch, 'matchType'> & { distance: number };

function buildPgVectorLiteral(values: number[]): string {
  return `[${values.join(',')}]`;
}

function buildDictionaryReferenceFullDistanceSql(vectorString: string) {
  return sql<number>`${dictionaryReferenceEmbeddings.embedding} <=> ${vectorString}::${sql.raw(
    EMBEDDING_VECTOR_SQL_TYPE
  )}`;
}

function buildDictionaryReferenceAnnDistanceSql(vectorString: string) {
  return sql<number>`subvector(${dictionaryReferenceEmbeddings.embedding}, 1, ${sql.raw(
    String(EMBEDDING_VECTOR_ANN_DIMENSIONS)
  )})::${sql.raw(EMBEDDING_VECTOR_ANN_SQL_TYPE)} <=> ${vectorString}::${sql.raw(EMBEDDING_VECTOR_ANN_SQL_TYPE)}`;
}

function rerankDictionaryReferenceRows(rows: DictionaryReferenceVectorRow[]): DictionaryReferenceVectorRow[] {
  return rows.filter((row) => Number.isFinite(row.distance)).sort((left, right) => left.distance - right.distance);
}

function buildDictionaryReferenceSelect(vectorString: string, extraWhere?: SQL<unknown>) {
  const distance = buildDictionaryReferenceFullDistanceSql(vectorString);

  return db
    .select({
      sourceId: dictionaryReferenceEmbeddings.sourceId,
      instanceId: dictionaryReferenceEmbeddings.instanceId,
      instanceIdShort: dictionaryReferenceEmbeddings.instanceIdShort,
      pack: dictionaryReferenceEmbeddings.pack,
      locale: dictionaryReferenceEmbeddings.locale,
      text: dictionaryReferenceEmbeddings.text,
      distance,
    })
    .from(dictionaryReferenceEmbeddings)
    .where(
      and(
        eq(dictionaryReferenceEmbeddings.embeddingModel, env.OLLAMA_EMBED_MODEL),
        getCurrentEmbeddingVersionFilter(),
        sql`exists (
          select 1
          from "lot51_string_sources" lss
          where lss."id" = ${dictionaryReferenceEmbeddings.sourceId}
            and coalesce(lss."source_lifecycle", 'active') = 'active'
        )`,
        extraWhere
      )
    );
}

function buildLexicalDictionaryTerms(englishText: string): string[] {
  return compactDictionaryTextForEmbedding(englishText)
    .split(/\s+/)
    .map((term) => term.trim())
    .filter((term) => term.length >= 4)
    .filter((term, index, all) => all.indexOf(term) === index)
    .slice(0, 8);
}

function shouldUseLexicalDictionaryPreflight(englishText: string, terms: string[]): boolean {
  if (terms.length === 0) return false;
  const compactText = compactDictionaryTextForEmbedding(englishText);
  return compactText.length <= 140 || terms.length <= 4;
}

function hasEnoughLexicalDictionaryPreflightMatches(
  matches: DictionaryReferenceMatch[],
  limit: number,
  termCount: number
): boolean {
  if (termCount <= 1) return false;
  const requiredMatches = Math.min(limit, Math.max(2, Math.min(4, termCount + 1)));
  return matches.length >= requiredMatches;
}

function shouldBlendLexicalDictionaryMatches(matches: DictionaryReferenceMatch[], limit: number): boolean {
  if (matches.length < limit) return true;
  const bestDistance = matches.find((match) => match.matchType === 'vector')?.distance;
  return typeof bestDistance !== 'number' || !Number.isFinite(bestDistance) || bestDistance > 0.08;
}

function countLexicalTermCoverage(text: string, terms: string[]): number {
  const normalized = compactDictionaryTextForEmbedding(text).toLowerCase();
  return terms.reduce((total, term) => (
    normalized.includes(term.toLowerCase()) ? total + 1 : total
  ), 0);
}

function shouldKeepTopVectorBeforeLexical(match: DictionaryReferenceMatch | undefined, terms: string[]): boolean {
  if (!match || match.matchType !== 'vector') return false;
  if (typeof match.distance === 'number' && Number.isFinite(match.distance) && match.distance <= 0.08) {
    return true;
  }

  return countLexicalTermCoverage(match.text, terms) >= Math.min(3, Math.ceil(terms.length * 0.4));
}

async function getLexicalDictionaryReferenceMatches(input: {
  englishText: string;
  pack?: string | null;
  limit: number;
  excludeSourceIds?: Set<string>;
}): Promise<DictionaryReferenceMatch[]> {
  const terms = buildLexicalDictionaryTerms(input.englishText);
  if (terms.length === 0) return [];

  const textMatches = or(...terms.map((term) => ilike(lot51StringSources.value, `%${term}%`)));
  const lexicalScore = sql<number>`(${sql.join(
    terms.map((term) => sql`case when ${lot51StringSources.value} ilike ${`%${term}%`} then 1 else 0 end`),
    sql` + `
  )})`;
  const rows = await db
    .select({
      sourceId: lot51StringSources.id,
      instanceId: lot51StringSources.instanceId,
      instanceIdShort: lot51StringSources.instanceIdShort,
      pack: lot51StringSources.pack,
      locale: lot51StringSources.lang,
      text: lot51StringSources.value,
      lexicalScore,
    })
    .from(lot51StringSources)
    .where(
      and(
        eq(lot51StringSources.lang, 'English'),
        getActiveDictionarySourceFilter(),
        input.pack ? eq(lot51StringSources.pack, input.pack) : undefined,
        textMatches
      )
    )
    .orderBy(desc(lexicalScore), sql`length(${lot51StringSources.value}) asc`, asc(lot51StringSources.pack), asc(lot51StringSources.id))
    .limit(Math.max(input.limit * 8, 40));

  const seen = input.excludeSourceIds ?? new Set<string>();
  const matches: DictionaryReferenceMatch[] = [];
  const minimumLexicalScore = Math.min(2, terms.length);
  for (const row of rows) {
    if (Number(row.lexicalScore ?? 0) < minimumLexicalScore) continue;
    if (seen.has(row.sourceId)) continue;
    seen.add(row.sourceId);
    matches.push({
      sourceId: row.sourceId,
      instanceId: row.instanceId,
      instanceIdShort: row.instanceIdShort,
      pack: row.pack,
      locale: row.locale,
      text: row.text,
      distance: null,
      matchType: 'lexical',
    });
    if (matches.length >= input.limit) break;
  }

  return matches;
}

export async function getDictionaryReferenceMatches(input: {
  englishText: string;
  pack?: string | null;
  limit?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<DictionaryReferenceMatch[]> {
  try {
    const limit = normalizeLimit(input.limit, 8, 30);
    const candidateLimit = Math.min(Math.max(limit * 20, 120), 600);
    const queryInput = buildDictionaryEmbeddingInput({
      value: input.englishText,
      pack: input.pack ?? 'BASE_GAME',
      lang: 'English',
    });
    if (queryInput.lowInformation) {
      return await getLexicalDictionaryReferenceMatches({
        englishText: input.englishText,
        pack: input.pack,
        limit,
      });
    }

    const lexicalTerms = buildLexicalDictionaryTerms(input.englishText);
    let prefetchedLexicalRows: DictionaryReferenceMatch[] = [];
    if (shouldUseLexicalDictionaryPreflight(input.englishText, lexicalTerms)) {
      prefetchedLexicalRows = await getLexicalDictionaryReferenceMatches({
        englishText: input.englishText,
        pack: input.pack,
        limit: Math.min(limit, 6),
      });
      if (hasEnoughLexicalDictionaryPreflightMatches(prefetchedLexicalRows, limit, lexicalTerms.length)) {
        return prefetchedLexicalRows.slice(0, limit);
      }
    }

    const queryEmbedding = await embedDictionaryReferenceText(queryInput, {
      reuseStoredVector: true,
      timeoutMs: input.timeoutMs,
      signal: input.signal,
    });
    const vectorString = buildPgVectorLiteral(queryEmbedding.embedding);
    const annVectorString = buildPgVectorLiteral(queryEmbedding.embedding.slice(0, EMBEDDING_VECTOR_ANN_DIMENSIONS));
    const annDistance = buildDictionaryReferenceAnnDistanceSql(annVectorString);
    const seen = new Set<string>();
    const results: DictionaryReferenceMatch[] = [];

    const appendVectorRows = (rows: DictionaryReferenceVectorRow[]) => {
      for (const row of rows) {
        if (!isRelevantVectorDistance(row.distance)) continue;
        if (seen.has(row.sourceId)) continue;
        seen.add(row.sourceId);
        results.push({ ...row, matchType: 'vector' });
        if (results.length >= limit) break;
      }
    };

    if (input.pack) {
      const preferredRows = await buildDictionaryReferenceSelect(vectorString, eq(dictionaryReferenceEmbeddings.pack, input.pack))
        .orderBy(annDistance, desc(dictionaryReferenceEmbeddings.updatedAt))
        .limit(candidateLimit);
      appendVectorRows(rerankDictionaryReferenceRows(preferredRows));
    }

    if (results.length < limit) {
      const fallbackRows = await buildDictionaryReferenceSelect(vectorString)
        .orderBy(annDistance, desc(dictionaryReferenceEmbeddings.updatedAt))
        .limit(candidateLimit);
      appendVectorRows(rerankDictionaryReferenceRows(fallbackRows));
    }

    if (shouldBlendLexicalDictionaryMatches(results, limit)) {
      if (results.length >= limit && shouldKeepTopVectorBeforeLexical(results[0], lexicalTerms)) {
        return results;
      }
      const lexicalRows = prefetchedLexicalRows.length > 0
        ? prefetchedLexicalRows.filter((match) => !seen.has(match.sourceId)).slice(0, Math.min(limit, 4))
        : await getLexicalDictionaryReferenceMatches({
          englishText: input.englishText,
          pack: input.pack,
          limit: Math.min(limit, 4),
          excludeSourceIds: seen,
        });
      if (lexicalRows.length > 0) {
        const strongVectorPrefix = shouldKeepTopVectorBeforeLexical(results[0], lexicalTerms) ? results.slice(0, 1) : [];
        const lexicalSeen = new Set(strongVectorPrefix.map((match) => match.sourceId));
        const blended = [...strongVectorPrefix];

        for (const match of lexicalRows) {
          if (lexicalSeen.has(match.sourceId)) continue;
          lexicalSeen.add(match.sourceId);
          blended.push(match);
        }
        for (const match of results) {
          if (lexicalSeen.has(match.sourceId)) continue;
          lexicalSeen.add(match.sourceId);
          blended.push(match);
        }

        return blended.slice(0, limit);
      }
    }

    return results;
  } catch (error) {
    if (input.signal?.aborted || isJobCancellationError(error)) {
      throw error;
    }
    console.warn('[DictionaryReference] Failed to retrieve vector dictionary references.', error instanceof Error ? error.message : String(error));
    try {
      return await getLexicalDictionaryReferenceMatches({
        englishText: input.englishText,
        pack: input.pack,
        limit: normalizeLimit(input.limit, 8, 30),
      });
    } catch (fallbackError) {
      console.warn(
        '[DictionaryReference] Failed to retrieve lexical dictionary references.',
        fallbackError instanceof Error ? fallbackError.message : String(fallbackError)
      );
      return [];
    }
  }
}
