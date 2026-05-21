import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import {
  buildGameKnowledgeEmbeddingText as buildProviderGameKnowledgeEmbeddingText,
  computeContentHash as computeProviderContentHash,
} from '../../lib/context-provider/wiki';
import type {
  WikiChunk,
  WikiImportMode,
} from '../../lib/context-provider/wiki';

export interface WikiUpsertOptions {
  mode: WikiImportMode;
  dryRun?: boolean;
  sourceLabel: string;
  summary?: Record<string, unknown>;
  allowMarkMissing?: boolean;
  missingSafetyReason?: string | null;
}

export interface WikiUpsertResult {
  importRunId: string | null;
  receivedCount: number;
  processedCount: number;
  insertedCount: number;
  changedCount: number;
  unchangedCount: number;
  missingCount: number;
  skippedOlderCount: number;
  preservedNewerCount: number;
  embeddingsPreservedCount: number;
  embeddingsResetCount: number;
  pendingEmbeddingCount: number;
}

export type WikiCoverageState = 'observed' | 'absent_in_complete_source' | 'incomplete_source';
export type WikiSourceMode = 'dump' | 'api_full' | 'api_delta' | 'unknown';
export type WikiSourceConfidence =
  | 'api_current'
  | 'fanon_reference'
  | 'dump_fallback'
  | 'api_missing_preserved'
  | 'unknown';

export interface WikiSourceObservationSnapshot {
  id?: number;
  knowledgeId?: number | null;
  sourceKey: string;
  chunkIndex: number;
  totalChunks?: number | null;
  sourceLabel: string;
  sourceMode: string;
  coverageState: string;
  title: string;
  summary: string;
  contentHash?: string | null;
  embeddingTextHash?: string | null;
  wikiCategories?: string[] | null;
  contextKind?: string | null;
  contextTags?: string[] | null;
  wikiPageId?: number | null;
  wikiRevisionId?: number | null;
  wikiRevisionTimestamp?: Date | string | null;
  wikiRevisionSha1?: string | null;
  sourceUrl?: string | null;
  attribution?: Record<string, unknown> | null;
  importRunId?: string | null;
  observedAt?: Date | string | null;
}

type AppDb = typeof import('../../db')['db'];
type GameKnowledgeBaseTable = typeof import('../../db/schema')['gameKnowledgeBase'];
type GameKnowledgeSourceObservationsTable =
  typeof import('../../db/schema')['gameKnowledgeSourceObservations'];

export {
  DEFAULT_WIKI_DELTA_SINCE,
  SIMS_FANDOM_API_URL,
  SIMS_FANDOM_PAGE_BASE_URL,
  buildContextDocument,
  buildGameKnowledgeEmbeddingText,
  buildWikiAttribution,
  buildWikiChunksFromPage,
  buildWikiSourceUrl,
  chunkText,
  classifyWikiContext,
  cleanWikitext,
  computeContentHash,
  computeWikiChunkContentHash,
  extractInfoboxFacts,
  extractCategories,
  normalizeWikiTitleForKey,
  scoreSims4Relevance,
} from '../../lib/context-provider/wiki';
export type {
  ContextChunk,
  ContextDocument,
  ContextKind,
  ContextSourceMetadata,
  WikiChunk,
  WikiPageInput,
  WikiImportMode,
} from '../../lib/context-provider/wiki';

export function shouldPreserveExistingWikiRevision(input: {
  sourceLabel: string;
  existingRevisionTimestamp?: Date | string | null;
  incomingRevisionTimestamp?: Date | string | null;
}): boolean {
  if (input.sourceLabel !== 'local_xml_dump') return false;
  const existingTime = toEpochMs(input.existingRevisionTimestamp);
  const incomingTime = toEpochMs(input.incomingRevisionTimestamp);
  return existingTime !== null && incomingTime !== null && existingTime > incomingTime;
}

export function shouldMarkWikiRowMissingForSnapshot(input: {
  sourceLabel: string;
  existingRevisionTimestamp?: Date | string | null;
  snapshotCutoff?: Date | string | null;
}): boolean {
  if (input.sourceLabel !== 'local_xml_dump') return true;
  const cutoffTime = toEpochMs(input.snapshotCutoff);
  if (cutoffTime === null) return false;
  const existingTime = toEpochMs(input.existingRevisionTimestamp);
  return existingTime === null || existingTime <= cutoffTime;
}

export function buildWikiEmbeddingTextHash(input: {
  title: string;
  summary: string;
  sourceType?: string | null;
  contextKind?: string | null;
  contextTags?: string[] | null;
  wikiCategories?: string[] | null;
}): string {
  return computeProviderContentHash(buildProviderGameKnowledgeEmbeddingText({
    title: input.title,
    summary: input.summary,
    sourceType: input.sourceType ?? 'wiki',
    contextKind: input.contextKind,
    contextTags: input.contextTags,
    wikiCategories: input.wikiCategories,
  }));
}

export function shouldResetWikiEmbeddingForChunk(input: {
  existing: {
    title: string;
    summary: string;
    sourceType?: string | null;
    contextKind?: string | null;
    contextTags?: string[] | null;
    wikiCategories?: string[] | null;
  };
  next: {
    title: string;
    summary: string;
    contextKind?: string | null;
    contextTags?: string[] | null;
    wikiCategories?: string[] | null;
  };
}): boolean {
  return buildWikiEmbeddingTextHash(input.existing) !== buildWikiEmbeddingTextHash({
    ...input.next,
    sourceType: 'wiki',
  });
}

export function getWikiSourceMode(input: {
  sourceLabel: string;
  importMode: WikiImportMode;
  summary?: Record<string, unknown>;
}): WikiSourceMode {
  if (input.sourceLabel === 'local_xml_dump') return 'dump';
  if (isSimsFandomApiSource(input.sourceLabel)) {
    const apiMode = typeof input.summary?.apiMode === 'string' ? input.summary.apiMode : null;
    if (apiMode === 'full' || input.importMode === 'full_snapshot') return 'api_full';
    return 'api_delta';
  }
  return input.importMode === 'full_snapshot' ? 'api_full' : 'api_delta';
}

export function chooseCanonicalWikiObservation(
  observations: WikiSourceObservationSnapshot[]
): WikiSourceObservationSnapshot | null {
  const observed = observations.filter((observation) => observation.coverageState === 'observed');
  if (observed.length === 0) return null;

  return [...observed].sort((a, b) => {
    const sourceScore = sourcePrecedence(b.sourceLabel) - sourcePrecedence(a.sourceLabel);
    if (sourceScore !== 0) return sourceScore;

    const timestampScore =
      (toEpochMs(b.wikiRevisionTimestamp) ?? 0) - (toEpochMs(a.wikiRevisionTimestamp) ?? 0);
    if (timestampScore !== 0) return timestampScore;

    const revisionScore = (b.wikiRevisionId ?? 0) - (a.wikiRevisionId ?? 0);
    if (revisionScore !== 0) return revisionScore;

    return (toEpochMs(b.observedAt) ?? 0) - (toEpochMs(a.observedAt) ?? 0);
  })[0] ?? null;
}

export function getWikiSourceConfidence(input: {
  canonical: WikiSourceObservationSnapshot | null;
  observations: WikiSourceObservationSnapshot[];
}): WikiSourceConfidence {
  if (!input.canonical) return 'unknown';
  if (input.canonical.sourceLabel === 'sims_fandom_api_fanon') return 'fanon_reference';
  if (input.canonical.sourceLabel === 'sims_fandom_api') return 'api_current';

  const apiObservation = input.observations.find(
    (observation) => observation.sourceLabel === 'sims_fandom_api'
  );
  if (input.canonical.sourceLabel === 'local_xml_dump') {
    return apiObservation?.coverageState === 'absent_in_complete_source'
      ? 'api_missing_preserved'
      : 'dump_fallback';
  }

  return 'unknown';
}

export function buildWikiSourceCoverage(input: {
  canonical: WikiSourceObservationSnapshot | null;
  observations: WikiSourceObservationSnapshot[];
  sourceConfidence: WikiSourceConfidence;
}): Record<string, unknown> {
  const sources: Record<string, unknown> = {};
  for (const observation of input.observations) {
    sources[observation.sourceLabel] = {
      sourceMode: observation.sourceMode,
      coverageState: observation.coverageState,
      revisionId: observation.wikiRevisionId ?? null,
      revisionTimestamp: normalizeDateForJson(observation.wikiRevisionTimestamp),
      contentHash: observation.contentHash ?? null,
      importRunId: observation.importRunId ?? null,
      observedAt: normalizeDateForJson(observation.observedAt),
    };
  }

  return {
    canonical: input.canonical
      ? {
          sourceLabel: input.canonical.sourceLabel,
          sourceMode: input.canonical.sourceMode,
          sourceConfidence: input.sourceConfidence,
        }
      : null,
    sources,
  };
}

export async function upsertWikiChunks(
  chunks: WikiChunk[],
  options: WikiUpsertOptions
): Promise<WikiUpsertResult> {
  if (options.dryRun) {
    return {
      importRunId: null,
      receivedCount: chunks.length,
      processedCount: chunks.length,
      insertedCount: 0,
      changedCount: 0,
      unchangedCount: chunks.length,
      missingCount: 0,
      skippedOlderCount: 0,
      preservedNewerCount: 0,
      embeddingsPreservedCount: chunks.length,
      embeddingsResetCount: 0,
      pendingEmbeddingCount: 0,
    };
  }

  const { db } = await import('../../db');
  const {
    gameKnowledgeBase,
    gameKnowledgeSourceObservations,
    sourceImportRuns,
  } = await import('../../db/schema');

  let insertedCount = 0;
  let changedCount = 0;
  let unchangedCount = 0;
  let missingCount = 0;
  let skippedOlderCount = 0;
  let preservedNewerCount = 0;
  let embeddingsPreservedCount = 0;
  let embeddingsResetCount = 0;
  let pendingEmbeddingCount = 0;
  const now = new Date();
  const importRunId = randomUUID();
  const shouldMarkMissing =
    options.mode === 'full_snapshot' && options.allowMarkMissing !== false;
  const runMode = shouldMarkMissing ? 'merge_mark_missing' : 'merge';
  const snapshotCutoff = getSnapshotCutoff(options.summary);
  const snapshotCutoffIso = snapshotCutoff?.toISOString() ?? null;
  const sourceMode = getWikiSourceMode({
    sourceLabel: options.sourceLabel,
    importMode: options.mode,
    summary: options.summary,
  });
  const baseSummary = {
    sourceType: 'wiki',
    importMode: options.mode,
    sourceLabel: options.sourceLabel,
    sourceMode,
    importedAt: now.toISOString(),
    missingSafety: {
      allowMarkMissing: shouldMarkMissing,
      reason: shouldMarkMissing ? null : options.missingSafetyReason ?? null,
    },
    ...(options.summary ?? {}),
  };

  await db.insert(sourceImportRuns).values({
    id: importRunId,
    sourceKind: 'knowledge',
    mode: runMode,
    scopeKey: 'knowledge:wiki',
    receivedCount: chunks.length,
    processedCount: chunks.length,
    summary: baseSummary,
    createdAt: now,
    updatedAt: now,
  });

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];

    try {
      const incomingRevisionTimestamp = parseOptionalDate(chunk.wikiRevisionTimestamp);
      const [existing] = await db
        .select({
          id: gameKnowledgeBase.id,
          title: gameKnowledgeBase.title,
          summary: gameKnowledgeBase.summary,
          sourceType: gameKnowledgeBase.sourceType,
          contentHash: gameKnowledgeBase.contentHash,
          wikiCategories: gameKnowledgeBase.wikiCategories,
          contextKind: gameKnowledgeBase.contextKind,
          contextTags: gameKnowledgeBase.contextTags,
          totalChunks: gameKnowledgeBase.totalChunks,
          wikiPageId: gameKnowledgeBase.wikiPageId,
          wikiRevisionId: gameKnowledgeBase.wikiRevisionId,
          wikiRevisionTimestamp: gameKnowledgeBase.wikiRevisionTimestamp,
          wikiRevisionSha1: gameKnowledgeBase.wikiRevisionSha1,
          sourceUrl: gameKnowledgeBase.sourceUrl,
          attribution: gameKnowledgeBase.attribution,
          canonicalSourceLabel: gameKnowledgeBase.canonicalSourceLabel,
          canonicalSourceMode: gameKnowledgeBase.canonicalSourceMode,
          hasEmbedding: sql<boolean>`${gameKnowledgeBase.embedding} is not null`,
        })
        .from(gameKnowledgeBase)
        .where(
          sql`${gameKnowledgeBase.sourceKey} = ${chunk.sourceKey}
            and ${gameKnowledgeBase.chunkIndex} = ${chunk.chunkIndex}`
        )
        .limit(1);

      const preserveExistingCanonical =
        existing &&
        shouldPreserveExistingWikiRevision({
          sourceLabel: options.sourceLabel,
          existingRevisionTimestamp: existing.wikiRevisionTimestamp,
          incomingRevisionTimestamp,
        });

      if (
        preserveExistingCanonical &&
        existing.wikiRevisionTimestamp &&
        toEpochMs(existing.wikiRevisionTimestamp) !== null
      ) {
        await db
          .insert(gameKnowledgeSourceObservations)
          .values({
            knowledgeId: existing.id,
            sourceKey: chunk.sourceKey,
            chunkIndex: chunk.chunkIndex,
            totalChunks: existing.totalChunks,
            sourceLabel: existing.canonicalSourceLabel ?? 'sims_fandom_api',
            sourceMode: existing.canonicalSourceMode ?? 'api_full',
            coverageState: 'observed',
            title: existing.title,
            summary: existing.summary,
            contentHash: existing.contentHash,
            embeddingTextHash: buildWikiEmbeddingTextHash({
              title: existing.title,
              summary: existing.summary,
              sourceType: existing.sourceType,
              contextKind: existing.contextKind,
              contextTags: existing.contextTags,
              wikiCategories: existing.wikiCategories,
            }),
            wikiCategories: existing.wikiCategories,
            contextKind: existing.contextKind,
            contextTags: existing.contextTags,
            wikiPageId: existing.wikiPageId,
            wikiRevisionId: existing.wikiRevisionId,
            wikiRevisionTimestamp: existing.wikiRevisionTimestamp,
            wikiRevisionSha1: existing.wikiRevisionSha1,
            sourceUrl: existing.sourceUrl,
            attribution: existing.attribution,
            importRunId,
            observedAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: [
              gameKnowledgeSourceObservations.sourceKey,
              gameKnowledgeSourceObservations.chunkIndex,
              gameKnowledgeSourceObservations.sourceLabel,
            ],
            set: {
              knowledgeId: existing.id,
              sourceMode: existing.canonicalSourceMode ?? 'api_full',
              coverageState: 'observed',
              totalChunks: existing.totalChunks,
              title: existing.title,
              summary: existing.summary,
              contentHash: existing.contentHash,
              embeddingTextHash: buildWikiEmbeddingTextHash({
                title: existing.title,
                summary: existing.summary,
                sourceType: existing.sourceType,
                contextKind: existing.contextKind,
                contextTags: existing.contextTags,
                wikiCategories: existing.wikiCategories,
              }),
              wikiCategories: existing.wikiCategories,
              contextKind: existing.contextKind,
              contextTags: existing.contextTags,
              wikiPageId: existing.wikiPageId,
              wikiRevisionId: existing.wikiRevisionId,
              wikiRevisionTimestamp: existing.wikiRevisionTimestamp,
              wikiRevisionSha1: existing.wikiRevisionSha1,
              sourceUrl: existing.sourceUrl,
              attribution: existing.attribution,
              importRunId,
              observedAt: now,
              updatedAt: now,
            },
          });
        skippedOlderCount++;
        preservedNewerCount++;
      }

      await db
        .insert(gameKnowledgeSourceObservations)
        .values({
          knowledgeId: existing?.id ?? null,
          sourceKey: chunk.sourceKey,
          chunkIndex: chunk.chunkIndex,
          totalChunks: chunk.totalChunks,
          sourceLabel: options.sourceLabel,
          sourceMode,
          coverageState: 'observed',
          title: chunk.title,
          summary: chunk.summary,
          contentHash: chunk.contentHash,
          embeddingTextHash: buildWikiEmbeddingTextHash({
            title: chunk.title,
            summary: chunk.summary,
            sourceType: 'wiki',
            contextKind: chunk.contextKind,
            contextTags: chunk.contextTags,
            wikiCategories: chunk.wikiCategories,
          }),
          wikiCategories: chunk.wikiCategories,
          contextKind: chunk.contextKind,
          contextTags: chunk.contextTags,
          wikiPageId: chunk.wikiPageId,
          wikiRevisionId: chunk.wikiRevisionId,
          wikiRevisionTimestamp: incomingRevisionTimestamp,
          wikiRevisionSha1: chunk.wikiRevisionSha1,
          sourceUrl: chunk.sourceUrl,
          attribution: chunk.attribution,
          importRunId,
          observedAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            gameKnowledgeSourceObservations.sourceKey,
            gameKnowledgeSourceObservations.chunkIndex,
            gameKnowledgeSourceObservations.sourceLabel,
          ],
          set: {
            knowledgeId: existing?.id ?? null,
            sourceMode,
            coverageState: 'observed',
            totalChunks: chunk.totalChunks,
            title: chunk.title,
            summary: chunk.summary,
            contentHash: chunk.contentHash,
            embeddingTextHash: buildWikiEmbeddingTextHash({
              title: chunk.title,
              summary: chunk.summary,
              sourceType: 'wiki',
              contextKind: chunk.contextKind,
              contextTags: chunk.contextTags,
              wikiCategories: chunk.wikiCategories,
            }),
            wikiCategories: chunk.wikiCategories,
            contextKind: chunk.contextKind,
            contextTags: chunk.contextTags,
            wikiPageId: chunk.wikiPageId,
            wikiRevisionId: chunk.wikiRevisionId,
            wikiRevisionTimestamp: incomingRevisionTimestamp,
            wikiRevisionSha1: chunk.wikiRevisionSha1,
            sourceUrl: chunk.sourceUrl,
            attribution: chunk.attribution,
            importRunId,
            observedAt: now,
            updatedAt: now,
          },
        });

      const resolution = await resolveCanonicalWikiChunk({
        db,
        gameKnowledgeBase,
        gameKnowledgeSourceObservations,
        sourceKey: chunk.sourceKey,
        chunkIndex: chunk.chunkIndex,
        importRunId,
        now,
      });

      if (resolution.state === 'new') insertedCount++;
      if (resolution.state === 'changed') changedCount++;
      if (resolution.state === 'unchanged') unchangedCount++;
      if (resolution.state === 'missing') missingCount++;
      if (resolution.embeddingReset) embeddingsResetCount++;
      if (resolution.embeddingPreserved) embeddingsPreservedCount++;
      if (resolution.pendingEmbedding) pendingEmbeddingCount++;
      if (resolution.skippedOlder) skippedOlderCount++;
      if (resolution.preservedNewer) preservedNewerCount++;
    } catch (err) {
      console.error(`  [ERROR] ${chunk.sourceKey}[${chunk.chunkIndex}]: ${err}`);
    }

    if (i > 0 && i % 500 === 0) {
      console.log(
        `  [upsert] ${i}/${chunks.length} chunks processed; ` +
        `${skippedOlderCount} older local chunks skipped; ` +
        `${embeddingsResetCount} embeddings reset`
      );
    }
  }

  if (shouldMarkMissing) {
    const localMissingGuard = options.sourceLabel === 'local_xml_dump'
      ? sql`and (
          ${snapshotCutoffIso}::timestamptz is not null
          and (
            ${gameKnowledgeSourceObservations.wikiRevisionTimestamp} is null
            or ${gameKnowledgeSourceObservations.wikiRevisionTimestamp} <= ${snapshotCutoffIso}::timestamptz
          )
        )`
      : sql``;

    const absentObservations = await db
      .update(gameKnowledgeSourceObservations)
      .set({
        coverageState: 'absent_in_complete_source',
        importRunId,
        updatedAt: new Date(),
      })
      .where(
        sql`${gameKnowledgeSourceObservations.sourceLabel} = ${options.sourceLabel}
          and ${gameKnowledgeSourceObservations.importRunId} is distinct from ${importRunId}
          and ${gameKnowledgeSourceObservations.coverageState} = 'observed'
          ${localMissingGuard}`
      )
      .returning({
        sourceKey: gameKnowledgeSourceObservations.sourceKey,
        chunkIndex: gameKnowledgeSourceObservations.chunkIndex,
      });

    for (const row of absentObservations) {
      const resolution = await resolveCanonicalWikiChunk({
        db,
        gameKnowledgeBase,
        gameKnowledgeSourceObservations,
        sourceKey: row.sourceKey,
        chunkIndex: row.chunkIndex,
        importRunId,
        now,
      });

      if (resolution.state === 'new') insertedCount++;
      if (resolution.state === 'changed') changedCount++;
      if (resolution.state === 'unchanged') unchangedCount++;
      if (resolution.state === 'missing') missingCount++;
      if (resolution.embeddingReset) embeddingsResetCount++;
      if (resolution.embeddingPreserved) embeddingsPreservedCount++;
      if (resolution.pendingEmbedding) pendingEmbeddingCount++;
    }
  }

  const finalSummary = {
    ...baseSummary,
    upsertSafety: {
      sourcePrecedence: options.sourceLabel === 'local_xml_dump'
        ? 'preserve_newer_existing_revisions'
        : 'api_observation_wins_when_present_with_dump_fallback',
      localSnapshotCutoff: snapshotCutoffIso,
      canonicalResolver: 'source_observation_ledger',
      skippedOlderCount,
      preservedNewerCount,
      embeddingsPreservedCount,
      embeddingsResetCount,
      pendingEmbeddingCount,
    },
  };

  await db
    .update(sourceImportRuns)
    .set({
      insertedCount,
      changedCount,
      unchangedCount,
      missingCount,
      pendingVectorRefresh: pendingEmbeddingCount > 0,
      summary: finalSummary,
      updatedAt: new Date(),
    })
    .where(sql`${sourceImportRuns.id} = ${importRunId}`);

  console.log(
    `  [upsert-summary] inserted ${insertedCount}, changed ${changedCount}, unchanged ${unchangedCount}, ` +
    `skipped older ${skippedOlderCount}, preserved newer ${preservedNewerCount}, ` +
    `embeddings preserved ${embeddingsPreservedCount}, embeddings reset ${embeddingsResetCount}, ` +
    `pending embeddings ${pendingEmbeddingCount}, ` +
    `missing ${missingCount}.`
  );

  return {
    importRunId,
    receivedCount: chunks.length,
    processedCount: chunks.length,
    insertedCount,
    changedCount,
    unchangedCount,
    missingCount,
    skippedOlderCount,
    preservedNewerCount,
    embeddingsPreservedCount,
    embeddingsResetCount,
    pendingEmbeddingCount,
  };
}

async function resolveCanonicalWikiChunk(input: {
  db: AppDb;
  gameKnowledgeBase: GameKnowledgeBaseTable;
  gameKnowledgeSourceObservations: GameKnowledgeSourceObservationsTable;
  sourceKey: string;
  chunkIndex: number;
  importRunId: string;
  now: Date;
}): Promise<{
  state: 'new' | 'changed' | 'unchanged' | 'missing' | 'none';
  embeddingReset: boolean;
  embeddingPreserved: boolean;
  pendingEmbedding: boolean;
  skippedOlder: boolean;
  preservedNewer: boolean;
}> {
  const {
    db,
    gameKnowledgeBase,
    gameKnowledgeSourceObservations,
    sourceKey,
    chunkIndex,
    importRunId,
    now,
  } = input;

  const observations = await db
    .select({
      id: gameKnowledgeSourceObservations.id,
      knowledgeId: gameKnowledgeSourceObservations.knowledgeId,
      sourceKey: gameKnowledgeSourceObservations.sourceKey,
      chunkIndex: gameKnowledgeSourceObservations.chunkIndex,
      totalChunks: gameKnowledgeSourceObservations.totalChunks,
      sourceLabel: gameKnowledgeSourceObservations.sourceLabel,
      sourceMode: gameKnowledgeSourceObservations.sourceMode,
      coverageState: gameKnowledgeSourceObservations.coverageState,
      title: gameKnowledgeSourceObservations.title,
      summary: gameKnowledgeSourceObservations.summary,
      contentHash: gameKnowledgeSourceObservations.contentHash,
      embeddingTextHash: gameKnowledgeSourceObservations.embeddingTextHash,
      wikiCategories: gameKnowledgeSourceObservations.wikiCategories,
      contextKind: gameKnowledgeSourceObservations.contextKind,
      contextTags: gameKnowledgeSourceObservations.contextTags,
      wikiPageId: gameKnowledgeSourceObservations.wikiPageId,
      wikiRevisionId: gameKnowledgeSourceObservations.wikiRevisionId,
      wikiRevisionTimestamp: gameKnowledgeSourceObservations.wikiRevisionTimestamp,
      wikiRevisionSha1: gameKnowledgeSourceObservations.wikiRevisionSha1,
      sourceUrl: gameKnowledgeSourceObservations.sourceUrl,
      attribution: gameKnowledgeSourceObservations.attribution,
      importRunId: gameKnowledgeSourceObservations.importRunId,
      observedAt: gameKnowledgeSourceObservations.observedAt,
    })
    .from(gameKnowledgeSourceObservations)
    .where(
      sql`${gameKnowledgeSourceObservations.sourceKey} = ${sourceKey}
        and ${gameKnowledgeSourceObservations.chunkIndex} = ${chunkIndex}`
    );

  const canonical = chooseCanonicalWikiObservation(observations);
  const sourceConfidence = getWikiSourceConfidence({ canonical, observations });
  const sourceCoverage = buildWikiSourceCoverage({
    canonical,
    observations,
    sourceConfidence,
  });

  const [existing] = await db
    .select({
      id: gameKnowledgeBase.id,
      title: gameKnowledgeBase.title,
      summary: gameKnowledgeBase.summary,
      sourceType: gameKnowledgeBase.sourceType,
      contentHash: gameKnowledgeBase.contentHash,
      wikiCategories: gameKnowledgeBase.wikiCategories,
      contextKind: gameKnowledgeBase.contextKind,
      contextTags: gameKnowledgeBase.contextTags,
      knowledgeLifecycle: gameKnowledgeBase.knowledgeLifecycle,
      hasEmbedding: sql<boolean>`${gameKnowledgeBase.embedding} is not null`,
    })
    .from(gameKnowledgeBase)
    .where(
      sql`${gameKnowledgeBase.sourceKey} = ${sourceKey}
        and ${gameKnowledgeBase.chunkIndex} = ${chunkIndex}`
    )
    .limit(1);

  if (!canonical) {
    if (!existing || existing.knowledgeLifecycle === 'missing') {
      return noCanonicalResolution();
    }

    await db
      .update(gameKnowledgeBase)
      .set({
        knowledgeLifecycle: 'missing',
        lastImportRunId: importRunId,
        lastImportState: 'missing',
        sourceCoverage,
        sourceConfidence: 'unknown',
        missingSince: now,
        updatedAt: now,
      })
      .where(sql`${gameKnowledgeBase.id} = ${existing.id}`);

    return {
      state: 'missing',
      embeddingReset: false,
      embeddingPreserved: Boolean(existing.hasEmbedding),
      pendingEmbedding: false,
      skippedOlder: false,
      preservedNewer: false,
    };
  }

  const canonicalRevisionTimestamp = parseObservationDate(canonical.wikiRevisionTimestamp);
  const canonicalEmbeddingTextHash =
    canonical.embeddingTextHash ??
    buildWikiEmbeddingTextHash({
      title: canonical.title,
      summary: canonical.summary,
      sourceType: 'wiki',
      contextKind: canonical.contextKind,
      contextTags: canonical.contextTags,
      wikiCategories: canonical.wikiCategories,
    });

  if (!existing) {
    const insertedRows = await db
      .insert(gameKnowledgeBase)
      .values({
        sourceType: 'wiki',
        sourceKey,
        title: canonical.title,
        summary: canonical.summary,
        contentHash: canonical.contentHash,
        wikiCategories: canonical.wikiCategories,
        contextKind: canonical.contextKind,
        contextTags: canonical.contextTags,
        wikiPageId: canonical.wikiPageId,
        wikiRevisionId: canonical.wikiRevisionId,
        wikiRevisionTimestamp: canonicalRevisionTimestamp,
        wikiRevisionSha1: canonical.wikiRevisionSha1,
        sourceUrl: canonical.sourceUrl,
        attribution: canonical.attribution,
        canonicalSourceLabel: canonical.sourceLabel,
        canonicalSourceMode: canonical.sourceMode,
        sourceCoverage,
        sourceConfidence,
        chunkIndex,
        totalChunks: inferTotalChunks(canonical),
        knowledgeLifecycle: 'active',
        lastImportRunId: importRunId,
        lastImportState: 'new',
        missingSince: null,
      })
      .returning({ id: gameKnowledgeBase.id });

    await linkObservationsToKnowledgeId({
      db,
      gameKnowledgeSourceObservations,
      sourceKey,
      chunkIndex,
      knowledgeId: insertedRows[0]?.id ?? null,
      now,
    });

    return {
      state: 'new',
      embeddingReset: false,
      embeddingPreserved: false,
      pendingEmbedding: true,
      skippedOlder: false,
      preservedNewer: false,
    };
  }

  const existingEmbeddingTextHash = buildWikiEmbeddingTextHash({
    title: existing.title,
    summary: existing.summary,
    sourceType: existing.sourceType,
    contextKind: existing.contextKind,
    contextTags: existing.contextTags,
    wikiCategories: existing.wikiCategories,
  });
  const shouldResetEmbedding = existingEmbeddingTextHash !== canonicalEmbeddingTextHash;
  const state = existing.knowledgeLifecycle !== 'active'
    ? 'changed'
    : existing.contentHash === null
      ? 'new'
      : existing.contentHash !== canonical.contentHash
        ? 'changed'
        : 'unchanged';

  await db
    .update(gameKnowledgeBase)
    .set({
      title: canonical.title,
      summary: canonical.summary,
      contentHash: canonical.contentHash,
      wikiCategories: canonical.wikiCategories,
      contextKind: canonical.contextKind,
      contextTags: canonical.contextTags,
      wikiPageId: canonical.wikiPageId,
      wikiRevisionId: canonical.wikiRevisionId,
      wikiRevisionTimestamp: canonicalRevisionTimestamp,
      wikiRevisionSha1: canonical.wikiRevisionSha1,
      sourceUrl: canonical.sourceUrl,
      attribution: canonical.attribution,
      canonicalSourceLabel: canonical.sourceLabel,
      canonicalSourceMode: canonical.sourceMode,
      sourceCoverage,
      sourceConfidence,
      totalChunks: inferTotalChunks(canonical),
      knowledgeLifecycle: 'active',
      lastImportRunId: importRunId,
      lastImportState: state,
      missingSince: null,
      updatedAt: now,
      ...(shouldResetEmbedding
        ? {
            embedding: null,
            embeddingModel: null,
          }
        : {}),
    })
    .where(sql`${gameKnowledgeBase.id} = ${existing.id}`);

  await linkObservationsToKnowledgeId({
    db,
    gameKnowledgeSourceObservations,
    sourceKey,
    chunkIndex,
    knowledgeId: existing.id,
    now,
  });

  return {
    state,
    embeddingReset: shouldResetEmbedding && Boolean(existing.hasEmbedding),
    embeddingPreserved: !shouldResetEmbedding && Boolean(existing.hasEmbedding),
    pendingEmbedding: shouldResetEmbedding || !existing.hasEmbedding,
    skippedOlder: false,
    preservedNewer: false,
  };
}

async function linkObservationsToKnowledgeId(input: {
  db: AppDb;
  gameKnowledgeSourceObservations: GameKnowledgeSourceObservationsTable;
  sourceKey: string;
  chunkIndex: number;
  knowledgeId: number | null;
  now: Date;
}) {
  if (!input.knowledgeId) return;
  await input.db
    .update(input.gameKnowledgeSourceObservations)
    .set({
      knowledgeId: input.knowledgeId,
      updatedAt: input.now,
    })
    .where(
      sql`${input.gameKnowledgeSourceObservations.sourceKey} = ${input.sourceKey}
        and ${input.gameKnowledgeSourceObservations.chunkIndex} = ${input.chunkIndex}`
    );
}

function noCanonicalResolution() {
  return {
    state: 'none' as const,
    embeddingReset: false,
    embeddingPreserved: false,
    pendingEmbedding: false,
    skippedOlder: false,
    preservedNewer: false,
  };
}

function parseOptionalDate(value: string | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function parseObservationDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function toEpochMs(value: Date | string | null | undefined): number | null {
  if (!value) return null;
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

function normalizeDateForJson(value: Date | string | null | undefined): string | null {
  const date = parseObservationDate(value);
  return date ? date.toISOString() : null;
}

function sourcePrecedence(sourceLabel: string): number {
  if (sourceLabel === 'sims_fandom_api') return 2;
  if (sourceLabel === 'sims_fandom_api_fanon') return 1.5;
  if (sourceLabel === 'local_xml_dump') return 1;
  return 0;
}

function isSimsFandomApiSource(sourceLabel: string): boolean {
  return sourceLabel === 'sims_fandom_api' || sourceLabel === 'sims_fandom_api_fanon';
}

function inferTotalChunks(observation: WikiSourceObservationSnapshot): number {
  if (typeof observation.totalChunks === 'number' && Number.isFinite(observation.totalChunks)) {
    return observation.totalChunks;
  }
  return 1;
}

function getSnapshotCutoff(summary: Record<string, unknown> | undefined): Date | null {
  const maxRevisionTimestamp = typeof summary?.maxRevisionTimestamp === 'string'
    ? summary.maxRevisionTimestamp
    : null;
  const dumpTimestamp = typeof summary?.dumpTimestamp === 'string'
    ? summary.dumpTimestamp
    : null;
  return parseOptionalDate(maxRevisionTimestamp ?? dumpTimestamp);
}
