import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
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
    };
  }

  const { db } = await import('../../db');
  const { gameKnowledgeBase, sourceImportRuns } = await import('../../db/schema');

  let insertedCount = 0;
  let changedCount = 0;
  let unchangedCount = 0;
  const now = new Date();
  const importRunId = randomUUID();
  const shouldMarkMissing =
    options.mode === 'full_snapshot' && options.allowMarkMissing !== false;
  const runMode = shouldMarkMissing ? 'merge_mark_missing' : 'merge';

  await db.insert(sourceImportRuns).values({
    id: importRunId,
    sourceKind: 'knowledge',
    mode: runMode,
    scopeKey: 'knowledge:wiki',
    receivedCount: chunks.length,
    processedCount: chunks.length,
    summary: {
      sourceType: 'wiki',
      importMode: options.mode,
      sourceLabel: options.sourceLabel,
      importedAt: now.toISOString(),
      missingSafety: {
        allowMarkMissing: shouldMarkMissing,
        reason: shouldMarkMissing ? null : options.missingSafetyReason ?? null,
      },
      ...(options.summary ?? {}),
    },
    createdAt: now,
    updatedAt: now,
  });

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];

    try {
      const [saved] = await db
        .insert(gameKnowledgeBase)
        .values({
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
          wikiRevisionTimestamp: parseOptionalDate(chunk.wikiRevisionTimestamp),
          wikiRevisionSha1: chunk.wikiRevisionSha1,
          sourceUrl: chunk.sourceUrl,
          attribution: chunk.attribution,
          chunkIndex: chunk.chunkIndex,
          totalChunks: chunk.totalChunks,
          knowledgeLifecycle: 'active',
          lastImportRunId: importRunId,
          lastImportState: 'new',
          missingSince: null,
        })
        .onConflictDoUpdate({
          target: [gameKnowledgeBase.sourceKey, gameKnowledgeBase.chunkIndex],
          set: {
            title: chunk.title,
            summary: chunk.summary,
            contentHash: chunk.contentHash,
            wikiCategories: chunk.wikiCategories,
            contextKind: chunk.contextKind,
            contextTags: chunk.contextTags,
            wikiPageId: chunk.wikiPageId,
            wikiRevisionId: chunk.wikiRevisionId,
            wikiRevisionTimestamp: parseOptionalDate(chunk.wikiRevisionTimestamp),
            wikiRevisionSha1: chunk.wikiRevisionSha1,
            sourceUrl: chunk.sourceUrl,
            attribution: chunk.attribution,
            totalChunks: chunk.totalChunks,
            knowledgeLifecycle: 'active',
            lastImportRunId: importRunId,
            lastImportState: sql`case
              when ${gameKnowledgeBase.contentHash} is null then 'new'
              when ${gameKnowledgeBase.contentHash} is distinct from ${chunk.contentHash} then 'changed'
              else 'unchanged'
            end`,
            missingSince: null,
            embedding: sql`case
              when ${gameKnowledgeBase.contentHash} is distinct from ${chunk.contentHash} then null
              else ${gameKnowledgeBase.embedding}
            end`,
            embeddingModel: sql`case
              when ${gameKnowledgeBase.contentHash} is distinct from ${chunk.contentHash} then null
              else ${gameKnowledgeBase.embeddingModel}
            end`,
            updatedAt: new Date(),
          },
        })
        .returning({ state: gameKnowledgeBase.lastImportState });

      if (saved?.state === 'changed') {
        changedCount++;
      } else if (saved?.state === 'unchanged') {
        unchangedCount++;
      } else {
        insertedCount++;
      }
    } catch (err) {
      console.error(`  [ERROR] ${chunk.sourceKey}[${chunk.chunkIndex}]: ${err}`);
    }

    if (i > 0 && i % 500 === 0) {
      console.log(`  [upsert] ${i}/${chunks.length} chunks processed`);
    }
  }

  let missingCount = 0;
  if (shouldMarkMissing) {
    const missingRows = await db
      .update(gameKnowledgeBase)
      .set({
        knowledgeLifecycle: 'missing',
        lastImportState: 'missing',
        missingSince: new Date(),
        updatedAt: new Date(),
      })
      .where(
        sql`${gameKnowledgeBase.sourceType} = 'wiki' and ${gameKnowledgeBase.lastImportRunId} is distinct from ${importRunId}`
      )
      .returning({ id: gameKnowledgeBase.id });
    missingCount = missingRows.length;
  }

  await db
    .update(sourceImportRuns)
    .set({
      insertedCount,
      changedCount,
      unchangedCount,
      missingCount,
      pendingVectorRefresh: insertedCount + changedCount > 0,
      updatedAt: new Date(),
    })
    .where(sql`${sourceImportRuns.id} = ${importRunId}`);

  return {
    importRunId,
    receivedCount: chunks.length,
    processedCount: chunks.length,
    insertedCount,
    changedCount,
    unchangedCount,
    missingCount,
  };
}

function parseOptionalDate(value: string | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}
