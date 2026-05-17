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
  const { gameKnowledgeBase, sourceImportRuns } = await import('../../db/schema');

  let insertedCount = 0;
  let changedCount = 0;
  let unchangedCount = 0;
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
  const baseSummary = {
    sourceType: 'wiki',
    importMode: options.mode,
    sourceLabel: options.sourceLabel,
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
          wikiRevisionTimestamp: gameKnowledgeBase.wikiRevisionTimestamp,
          hasEmbedding: sql<boolean>`${gameKnowledgeBase.embedding} is not null`,
        })
        .from(gameKnowledgeBase)
        .where(
          sql`${gameKnowledgeBase.sourceKey} = ${chunk.sourceKey}
            and ${gameKnowledgeBase.chunkIndex} = ${chunk.chunkIndex}`
        )
        .limit(1);

      if (
        existing &&
        shouldPreserveExistingWikiRevision({
          sourceLabel: options.sourceLabel,
          existingRevisionTimestamp: existing.wikiRevisionTimestamp,
          incomingRevisionTimestamp,
        })
      ) {
        skippedOlderCount++;
        preservedNewerCount++;
        embeddingsPreservedCount++;
        continue;
      }

      if (!existing) {
        await db.insert(gameKnowledgeBase).values({
          sourceType: 'wiki',
          sourceKey: chunk.sourceKey,
          title: chunk.title,
          summary: chunk.summary,
          contentHash: chunk.contentHash,
          wikiCategories: chunk.wikiCategories,
          contextKind: chunk.contextKind,
          contextTags: chunk.contextTags,
          wikiPageId: chunk.wikiPageId,
          wikiRevisionId: chunk.wikiRevisionId,
          wikiRevisionTimestamp: incomingRevisionTimestamp,
          wikiRevisionSha1: chunk.wikiRevisionSha1,
          sourceUrl: chunk.sourceUrl,
          attribution: chunk.attribution,
          chunkIndex: chunk.chunkIndex,
          totalChunks: chunk.totalChunks,
          knowledgeLifecycle: 'active',
          lastImportRunId: importRunId,
          lastImportState: 'new',
          missingSince: null,
        });
        insertedCount++;
        pendingEmbeddingCount++;
      } else {
        const state = existing.contentHash === null
          ? 'new'
          : existing.contentHash !== chunk.contentHash
            ? 'changed'
            : 'unchanged';
        const shouldResetEmbedding = shouldResetWikiEmbeddingForChunk({
          existing,
          next: chunk,
        });
        const updateValues = {
          title: chunk.title,
          summary: chunk.summary,
          contentHash: chunk.contentHash,
          wikiCategories: chunk.wikiCategories,
          contextKind: chunk.contextKind,
          contextTags: chunk.contextTags,
          wikiPageId: chunk.wikiPageId,
          wikiRevisionId: chunk.wikiRevisionId,
          wikiRevisionTimestamp: incomingRevisionTimestamp,
          wikiRevisionSha1: chunk.wikiRevisionSha1,
          sourceUrl: chunk.sourceUrl,
          attribution: chunk.attribution,
          totalChunks: chunk.totalChunks,
          knowledgeLifecycle: 'active',
          lastImportRunId: importRunId,
          lastImportState: state,
          missingSince: null,
          updatedAt: new Date(),
          ...(shouldResetEmbedding
            ? {
                embedding: null,
                embeddingModel: null,
              }
            : {}),
        };

        await db
          .update(gameKnowledgeBase)
          .set(updateValues)
          .where(sql`${gameKnowledgeBase.id} = ${existing.id}`);

        if (state === 'changed') {
          changedCount++;
        } else if (state === 'unchanged') {
          unchangedCount++;
        } else {
          insertedCount++;
        }

        if (shouldResetEmbedding && existing.hasEmbedding) {
          embeddingsResetCount++;
        } else {
          embeddingsPreservedCount++;
        }
        if (shouldResetEmbedding || !existing.hasEmbedding) {
          pendingEmbeddingCount++;
        }
      }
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

  let missingCount = 0;
  if (shouldMarkMissing) {
    const localMissingGuard = options.sourceLabel === 'local_xml_dump'
      ? sql`and (
          ${snapshotCutoff}::timestamptz is not null
          and (
            ${gameKnowledgeBase.wikiRevisionTimestamp} is null
            or ${gameKnowledgeBase.wikiRevisionTimestamp} <= ${snapshotCutoff}
          )
        )`
      : sql``;
    const missingRows = await db
      .update(gameKnowledgeBase)
      .set({
        knowledgeLifecycle: 'missing',
        lastImportState: 'missing',
        missingSince: new Date(),
        updatedAt: new Date(),
      })
      .where(
        sql`${gameKnowledgeBase.sourceType} = 'wiki'
          and ${gameKnowledgeBase.lastImportRunId} is distinct from ${importRunId}
          ${localMissingGuard}`
      )
      .returning({ id: gameKnowledgeBase.id });
    missingCount = missingRows.length;
  }

  const finalSummary = {
    ...baseSummary,
    upsertSafety: {
      sourcePrecedence: options.sourceLabel === 'local_xml_dump'
        ? 'preserve_newer_existing_revisions'
        : 'incoming_snapshot_authoritative',
      localSnapshotCutoff: snapshotCutoff?.toISOString() ?? null,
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

function parseOptionalDate(value: string | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function toEpochMs(value: Date | string | null | undefined): number | null {
  if (!value) return null;
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(time) ? time : null;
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
