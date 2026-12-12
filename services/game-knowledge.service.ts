/**
 * game-knowledge.service.ts
 *
 * Retrieval service for game knowledge base entries.
 * Provides vector similarity search and metadata-boosted ranking
 * for injecting domain-specific context into AI translation prompts.
 */
import { db } from '@/db';
import { gameKnowledgeBase, sourceImportRuns } from '@/db/schema';
import { and, eq, sql, asc, isNotNull, isNull, count, notInArray } from 'drizzle-orm';
import { DatabaseError } from '@/lib/errors';
import { env } from '@/lib/env';
import { embedBatchWithOllama, embedTextWithOllama } from '@/services/context.service';
import { buildGameKnowledgeEmbeddingText, type ContextKind } from '@/lib/context-provider/wiki';

export interface GameKnowledgeMatch {
  id: number;
  sourceType: 'tuning' | 'wiki';
  sourceKey: string;
  pack: string | null;
  tuningType: string | null;
  tuningName: string | null;
  contextKind?: ContextKind | null;
  contextTags?: string[] | null;
  sourceUrl?: string | null;
  canonicalSourceLabel?: string | null;
  canonicalSourceMode?: string | null;
  sourceConfidence?: string | null;
  wikiRevisionId?: number | null;
  title: string;
  summary: string;
  distance: number;
  /** Cosine distance before pack/category/source boosts. */
  rawDistance?: number;
}

export interface GameKnowledgeSearchOptions {
  /** Query embedding vector for semantic search */
  queryEmbedding?: number[];

  /** Boost results matching this pack/DLC tag */
  packBoost?: string | null;

  /** Boost results matching this tuning category */
  categoryBoost?: string | null;

  /** Maximum results to return */
  limit?: number;

  /** Filter by source type */
  sourceType?: 'tuning' | 'wiki';

  /** Prefer wiki context chunks of this kind when available */
  contextKindBoost?: ContextKind | null;

  /** Prefer wiki context chunks containing these tags */
  contextTagsBoost?: string[];
}

function normalizeContextTag(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/&amp;/g, '&')
    .replace(/[^a-z0-9&+.-]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/**
 * Searches game_knowledge_base using vector similarity with optional metadata boosting.
 *
 * The scoring formula:
 *   finalScore = vectorDistance - packBonus - categoryBonus
 *
 * Where packBonus/categoryBonus reduce distance (improve rank) for matching metadata.
 */
export async function searchGameKnowledge(
  options: GameKnowledgeSearchOptions
): Promise<GameKnowledgeMatch[]> {
  const {
    queryEmbedding,
    packBoost,
    categoryBoost,
    limit = 3,
    sourceType,
    contextKindBoost,
    contextTagsBoost = [],
  } = options;

  if (!queryEmbedding || queryEmbedding.length === 0) {
    return [];
  }

  try {
    const vectorStr = `[${queryEmbedding.join(',')}]`;

    // Build distance expression with metadata boosting
    const baseDistance = sql<number>`(embedding <=> ${vectorStr}::vector)`;

    // Pack boost: reduce distance by 0.05 if pack matches
    const packBoostExpr = packBoost
      ? sql<number>`CASE WHEN ${gameKnowledgeBase.pack} = ${packBoost} THEN 0.05 ELSE 0 END`
      : sql<number>`0`;

    const normalizedCategoryTag = categoryBoost ? normalizeContextTag(categoryBoost) : '';

    // Category boost: reduce distance by 0.03 if tuning type or provider tags match
    const categoryBoostExpr = categoryBoost
      ? sql<number>`CASE
          WHEN ${gameKnowledgeBase.tuningType} = ${categoryBoost} THEN 0.03
          WHEN ${gameKnowledgeBase.contextKind} = ${normalizedCategoryTag} THEN 0.025
          WHEN ${gameKnowledgeBase.contextTags} ? ${normalizedCategoryTag} THEN 0.02
          ELSE 0
        END`
      : sql<number>`0`;

    const contextKindBoostExpr = contextKindBoost
      ? sql<number>`CASE WHEN ${gameKnowledgeBase.contextKind} = ${contextKindBoost} THEN 0.025 ELSE 0 END`
      : sql<number>`0`;

    const normalizedTagBoosts = contextTagsBoost
      .map(normalizeContextTag)
      .filter(Boolean)
      .slice(0, 8);
    const tagBoostExpr = normalizedTagBoosts.length > 0
      ? sql<number>`CASE
          WHEN ${gameKnowledgeBase.contextTags} ?| array[${sql.join(normalizedTagBoosts.map((tag) => sql`${tag}`), sql`, `)}] THEN 0.02
          ELSE 0
        END`
      : sql<number>`0`;

    const sourceConfidenceBoostExpr = sql<number>`CASE
      WHEN ${gameKnowledgeBase.sourceType} = 'wiki'
        AND ${gameKnowledgeBase.sourceConfidence} = 'api_current' THEN 0.015
      WHEN ${gameKnowledgeBase.sourceType} = 'wiki'
        AND ${gameKnowledgeBase.sourceConfidence} = 'fanon_reference' THEN -0.005
      WHEN ${gameKnowledgeBase.sourceType} = 'wiki'
        AND ${gameKnowledgeBase.sourceConfidence} = 'dump_fallback' THEN -0.010
      WHEN ${gameKnowledgeBase.sourceType} = 'wiki'
        AND ${gameKnowledgeBase.sourceConfidence} = 'api_missing_preserved' THEN -0.015
      ELSE 0
    END`;

    const finalDistance = sql<number>`(${baseDistance} - ${packBoostExpr} - ${categoryBoostExpr} - ${contextKindBoostExpr} - ${tagBoostExpr} - ${sourceConfidenceBoostExpr})`;

    const whereConditions = [isNotNull(gameKnowledgeBase.embedding), eq(gameKnowledgeBase.knowledgeLifecycle, 'active')];
    if (sourceType) {
      whereConditions.push(eq(gameKnowledgeBase.sourceType, sourceType));
    }

    const rows = await db
      .select({
        id: gameKnowledgeBase.id,
        sourceType: gameKnowledgeBase.sourceType,
        sourceKey: gameKnowledgeBase.sourceKey,
        pack: gameKnowledgeBase.pack,
        tuningType: gameKnowledgeBase.tuningType,
        tuningName: gameKnowledgeBase.tuningName,
        contextKind: gameKnowledgeBase.contextKind,
        contextTags: gameKnowledgeBase.contextTags,
        sourceUrl: gameKnowledgeBase.sourceUrl,
        canonicalSourceLabel: gameKnowledgeBase.canonicalSourceLabel,
        canonicalSourceMode: gameKnowledgeBase.canonicalSourceMode,
        sourceConfidence: gameKnowledgeBase.sourceConfidence,
        wikiRevisionId: gameKnowledgeBase.wikiRevisionId,
        title: gameKnowledgeBase.title,
        summary: gameKnowledgeBase.summary,
        distance: finalDistance,
        rawDistance: baseDistance,
      })
      .from(gameKnowledgeBase)
      .where(and(...whereConditions))
      .orderBy(asc(finalDistance))
      .limit(limit);

    return rows.map((row) => ({
      ...row,
      sourceType: row.sourceType as 'tuning' | 'wiki',
      contextKind: row.contextKind as ContextKind | null,
      contextTags: row.contextTags ?? null,
      distance: row.distance ?? 1,
      rawDistance: row.rawDistance ?? 1,
    }));
  } catch (error) {
    throw new DatabaseError('Failed to search game knowledge base', error);
  }
}

/**
 * Formats game knowledge matches for prompt injection.
 */
// Measured 2026-12-12 on 90 random normal UI strings (qwen3-embedding:8b, raw cosine before boosts):
// top matches at raw similarity >= 0.80 were on topic, 0.75-0.78 mixed, below 0.75 mostly off topic.
export const GAME_KNOWLEDGE_MAX_RAW_DISTANCE = 0.22;

/** Drops matches whose raw (unboosted) cosine distance is above the cutoff, so pack boosts cannot let weak matches in. */
export function keepRelevantGameKnowledge(
  matches: GameKnowledgeMatch[],
  maxRawDistance = GAME_KNOWLEDGE_MAX_RAW_DISTANCE
): GameKnowledgeMatch[] {
  return matches.filter((match) => (match.rawDistance ?? match.distance) <= maxRawDistance);
}

export function formatGameKnowledgeForPrompt(
  matches: GameKnowledgeMatch[]
): string {
  if (matches.length === 0) return 'None available';

  return matches
    .map((match, index) => {
      const typeTag = match.sourceType === 'tuning'
        ? `tuning:${match.tuningType ?? 'unknown'}`
        : `wiki:${match.contextKind ?? 'unknown'}`;
      const packTag = match.pack ? ` | ${match.pack}` : '';
      const tagLabel = match.sourceType === 'wiki' && match.contextTags?.length
        ? ` | ${match.contextTags.slice(0, 3).join(', ')}`
        : '';
      const sourceLabel = match.sourceType === 'wiki'
        ? ` | ${match.sourceConfidence ?? 'unknown'} | source: ${match.sourceConfidence === 'fanon_reference' ? 'The Sims Wiki Fanon reference' : 'The Sims Wiki'}`
        : '';
      const distLabel = `(similarity: ${(1 - (match.rawDistance ?? match.distance)).toFixed(2)})`;

      return `${index + 1}. [${typeTag}${packTag}${tagLabel}${sourceLabel}] ${match.title} ${distLabel}\n   ${match.summary.slice(0, 200)}${match.summary.length > 200 ? '...' : ''}`;
    })
    .join('\n');
}

/**
 * Returns statistics about the game knowledge base.
 */
export async function getGameKnowledgeStats(): Promise<{
  total: number;
  tuning: number;
  wiki: number;
  embedded: number;
  unembedded: number;
  embeddedTuning: number;
  embeddedWiki: number;
  unembeddedTuning: number;
  unembeddedWiki: number;
}> {
  try {
    const [totalRow] = await db
      .select({ c: count() })
      .from(gameKnowledgeBase)
      .where(eq(gameKnowledgeBase.knowledgeLifecycle, 'active'));
    const [tuningRow] = await db
      .select({ c: count() })
      .from(gameKnowledgeBase)
      .where(and(eq(gameKnowledgeBase.sourceType, 'tuning'), eq(gameKnowledgeBase.knowledgeLifecycle, 'active')));
    const [wikiRow] = await db
      .select({ c: count() })
      .from(gameKnowledgeBase)
      .where(and(eq(gameKnowledgeBase.sourceType, 'wiki'), eq(gameKnowledgeBase.knowledgeLifecycle, 'active')));
    const [embeddedRow] = await db
      .select({ c: count() })
      .from(gameKnowledgeBase)
      .where(and(isNotNull(gameKnowledgeBase.embedding), eq(gameKnowledgeBase.knowledgeLifecycle, 'active')));
    const [embeddedTuningRow] = await db
      .select({ c: count() })
      .from(gameKnowledgeBase)
      .where(and(
        eq(gameKnowledgeBase.sourceType, 'tuning'),
        isNotNull(gameKnowledgeBase.embedding),
        eq(gameKnowledgeBase.knowledgeLifecycle, 'active')
      ));
    const [embeddedWikiRow] = await db
      .select({ c: count() })
      .from(gameKnowledgeBase)
      .where(and(
        eq(gameKnowledgeBase.sourceType, 'wiki'),
        isNotNull(gameKnowledgeBase.embedding),
        eq(gameKnowledgeBase.knowledgeLifecycle, 'active')
      ));

    const total = totalRow?.c ?? 0;
    const embedded = embeddedRow?.c ?? 0;
    const tuning = tuningRow?.c ?? 0;
    const wiki = wikiRow?.c ?? 0;
    const embeddedTuning = embeddedTuningRow?.c ?? 0;
    const embeddedWiki = embeddedWikiRow?.c ?? 0;

    return {
      total,
      tuning,
      wiki,
      embedded,
      unembedded: total - embedded,
      embeddedTuning,
      embeddedWiki,
      unembeddedTuning: tuning - embeddedTuning,
      unembeddedWiki: wiki - embeddedWiki,
    };
  } catch (error) {
    throw new DatabaseError('Failed to get game knowledge stats', error);
  }
}

/**
 * Processes a single batch of unembedded game knowledge base entries.
 * Used by the RAG sync UI to embed rows in chunks and stream progress.
 */
export async function processEmbeddingBatch(batchSize: number = 50, options: {
  excludeIds?: number[];
  perRowFallback?: boolean;
} = {}): Promise<{
  processed: number;
  failed: number;
  failedIds: number[];
  message?: string;
  batchErrorCode?: 'ollama_timeout' | 'ollama_batch_error';
  batchErrorMessage?: string;
}> {
  try {
    const whereConditions = [
      isNull(gameKnowledgeBase.embedding),
      eq(gameKnowledgeBase.knowledgeLifecycle, 'active'),
    ];
    if (options.excludeIds && options.excludeIds.length > 0) {
      whereConditions.push(notInArray(gameKnowledgeBase.id, options.excludeIds));
    }

    const rows = await db
      .select({
        id: gameKnowledgeBase.id,
        title: gameKnowledgeBase.title,
        summary: gameKnowledgeBase.summary,
        sourceType: gameKnowledgeBase.sourceType,
        tuningType: gameKnowledgeBase.tuningType,
        contextKind: gameKnowledgeBase.contextKind,
        contextTags: gameKnowledgeBase.contextTags,
        wikiCategories: gameKnowledgeBase.wikiCategories,
      })
      .from(gameKnowledgeBase)
      .where(and(...whereConditions))
      .orderBy(asc(gameKnowledgeBase.id))
      .limit(batchSize);

    if (rows.length === 0) {
      return { processed: 0, failed: 0, failedIds: [], message: 'All entries are embedded.' };
    }

    const texts = rows.map((row) => buildGameKnowledgeEmbeddingText({
      title: row.title,
      summary: row.summary,
      sourceType: row.sourceType,
      tuningType: row.tuningType,
      contextKind: row.contextKind,
      contextTags: row.contextTags,
      wikiCategories: row.wikiCategories,
    }));
    let processed = 0;
    let failed = 0;
    const failedIds: number[] = [];

    const saveEmbedding = async (rowId: number, embedding: number[] | undefined) => {
      if (!embedding || embedding.length === 0) {
        failed++;
        failedIds.push(rowId);
        return;
      }

      await db
        .update(gameKnowledgeBase)
        .set({
          embedding,
          embeddingModel: env.OLLAMA_EMBED_MODEL,
          updatedAt: new Date(),
        })
        .where(eq(gameKnowledgeBase.id, rowId));

      processed++;
    };

    try {
      const embeddings = embedBatchWithOllama
        ? await embedBatchWithOllama(texts)
        : await Promise.all(texts.map(text => embedTextWithOllama(text)));

      await Promise.all(
        rows.map((row, idx) => saveEmbedding(row.id, embeddings[idx]))
      );
    } catch (batchError) {
      const batchErrorMessage = formatEmbeddingBatchError(batchError);
      const batchErrorCode = isEmbeddingTimeout(batchError)
        ? 'ollama_timeout'
        : 'ollama_batch_error';

      if (options.perRowFallback === false) {
        console.warn('Knowledge embedding batch failed; worker may reduce batch size before fallback:', batchError);
        return {
          processed: 0,
          failed: 0,
          failedIds: [],
          batchErrorCode,
          batchErrorMessage,
        };
      }

      console.warn('Knowledge embedding batch failed; falling back to per-row embedding:', batchError);

      for (const row of rows) {
        try {
          const embedding = await embedTextWithOllama(buildGameKnowledgeEmbeddingText({
            title: row.title,
            summary: row.summary,
            sourceType: row.sourceType,
            tuningType: row.tuningType,
            contextKind: row.contextKind,
            contextTags: row.contextTags,
            wikiCategories: row.wikiCategories,
          }));
          await saveEmbedding(row.id, embedding);
        } catch (rowError) {
          console.warn(`Knowledge embedding failed for row ${row.id}:`, rowError);
          failed++;
          failedIds.push(row.id);
        }
      }
    }

    return { processed, failed, failedIds };
  } catch (error) {
    console.error('Failed to process embedding batch:', error);
    throw new DatabaseError('Failed to process embedding batch', error);
  }
}

function formatEmbeddingBatchError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

function isEmbeddingTimeout(error: unknown): boolean {
  const message = formatEmbeddingBatchError(error);
  return /timed?\s*out|timeout|aborted|aborterror|terminated/i.test(message);
}

export async function clearCompletedKnowledgePendingVectorRefresh(stats?: Awaited<ReturnType<typeof getGameKnowledgeStats>>): Promise<{
  wikiRunsCleared: number;
  tuningRunsCleared: number;
}> {
  try {
    const currentStats = stats ?? await getGameKnowledgeStats();
    const clearedAt = new Date().toISOString();

    const clearScope = async (scopeKey: string, reason: string) => {
      const clearSummary = JSON.stringify({
        pendingVectorRefreshClearedAt: clearedAt,
        pendingVectorRefreshClearedReason: reason,
      });
      const rows = await db
        .update(sourceImportRuns)
        .set({
          pendingVectorRefresh: false,
          summary: sql`${sourceImportRuns.summary} || ${clearSummary}::jsonb`,
          updatedAt: new Date(),
        })
        .where(and(
          eq(sourceImportRuns.sourceKind, 'knowledge'),
          eq(sourceImportRuns.scopeKey, scopeKey),
          eq(sourceImportRuns.pendingVectorRefresh, true)
        ))
        .returning({ id: sourceImportRuns.id });

      return rows.length;
    };

    const wikiRunsCleared = currentStats.unembeddedWiki === 0
      ? await clearScope('knowledge:wiki', 'all_active_wiki_embeddings_complete')
      : 0;
    const tuningRunsCleared = currentStats.unembeddedTuning === 0
      ? await clearScope('knowledge:tuning', 'all_active_tuning_embeddings_complete')
      : 0;

    return { wikiRunsCleared, tuningRunsCleared };
  } catch (error) {
    throw new DatabaseError('Failed to clear completed knowledge pending-vector flags', error);
  }
}
