import { and, asc, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  dictionaryReferenceEmbeddings,
  dictionaryReferenceIndexFailures,
  dictionaryReferenceIndexRuns,
  lot51StringSources,
} from '@/db/schema';
import { DatabaseError } from '@/lib/errors';
import { env } from '@/lib/env';
import { DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION } from './embedding-input';
import {
  getDictionaryReferenceIndexFailureSummary,
  type DictionaryReferenceIndexFailureSummary,
} from './failures.service';
import { getDictionaryReferenceVectorLocaleConfig } from './locale-config';
import { getDictionaryReferenceResetAvailability, type DictionaryReferenceResetAvailability } from './reset.service';
import {
  getCurrentEmbeddingVersionFilter,
  getStalledReindexFailureReason,
  markDictionaryReferenceIndexRunStopped,
  serializeRun,
  type DictionaryReferenceIndexRunSummary,
} from './runs.service';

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
