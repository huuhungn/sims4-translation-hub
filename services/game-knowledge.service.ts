/**
 * game-knowledge.service.ts
 *
 * Retrieval service for game knowledge base entries.
 * Provides vector similarity search and metadata-boosted ranking
 * for injecting domain-specific context into AI translation prompts.
 */
import { db } from '@/db';
import { gameKnowledgeBase } from '@/db/schema';
import { and, eq, sql, asc, isNotNull, isNull, count } from 'drizzle-orm';
import { DatabaseError } from '@/lib/errors';
import { env } from '@/lib/env';
import { embedBatchWithOllama, embedTextWithOllama } from '@/services/context.service';

export interface GameKnowledgeMatch {
  id: number;
  sourceType: 'tuning' | 'wiki';
  sourceKey: string;
  pack: string | null;
  tuningType: string | null;
  tuningName: string | null;
  title: string;
  summary: string;
  distance: number;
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
  const { queryEmbedding, packBoost, categoryBoost, limit = 3, sourceType } = options;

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

    // Category boost: reduce distance by 0.03 if tuning type matches
    const categoryBoostExpr = categoryBoost
      ? sql<number>`CASE WHEN ${gameKnowledgeBase.tuningType} = ${categoryBoost} THEN 0.03 ELSE 0 END`
      : sql<number>`0`;

    const finalDistance = sql<number>`(${baseDistance} - ${packBoostExpr} - ${categoryBoostExpr})`;

    const whereConditions = [isNotNull(gameKnowledgeBase.embedding)];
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
        title: gameKnowledgeBase.title,
        summary: gameKnowledgeBase.summary,
        distance: finalDistance,
      })
      .from(gameKnowledgeBase)
      .where(and(...whereConditions))
      .orderBy(asc(finalDistance))
      .limit(limit);

    return rows.map((row) => ({
      ...row,
      sourceType: row.sourceType as 'tuning' | 'wiki',
      distance: row.distance ?? 1,
    }));
  } catch (error) {
    throw new DatabaseError('Failed to search game knowledge base', error);
  }
}

/**
 * Formats game knowledge matches for prompt injection.
 */
export function formatGameKnowledgeForPrompt(
  matches: GameKnowledgeMatch[]
): string {
  if (matches.length === 0) return 'None available';

  return matches
    .map((match, index) => {
      const typeTag = match.sourceType === 'tuning'
        ? `tuning:${match.tuningType ?? 'unknown'}`
        : 'wiki';
      const packTag = match.pack ? ` | ${match.pack}` : '';
      const distLabel = `(similarity: ${(1 - match.distance).toFixed(2)})`;

      return `${index + 1}. [${typeTag}${packTag}] ${match.title} ${distLabel}\n   ${match.summary.slice(0, 200)}${match.summary.length > 200 ? '...' : ''}`;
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
}> {
  try {
    const [totalRow] = await db.select({ c: count() }).from(gameKnowledgeBase);
    const [tuningRow] = await db
      .select({ c: count() })
      .from(gameKnowledgeBase)
      .where(eq(gameKnowledgeBase.sourceType, 'tuning'));
    const [wikiRow] = await db
      .select({ c: count() })
      .from(gameKnowledgeBase)
      .where(eq(gameKnowledgeBase.sourceType, 'wiki'));
    const [embeddedRow] = await db
      .select({ c: count() })
      .from(gameKnowledgeBase)
      .where(isNotNull(gameKnowledgeBase.embedding));

    const total = totalRow?.c ?? 0;
    const embedded = embeddedRow?.c ?? 0;

    return {
      total,
      tuning: tuningRow?.c ?? 0,
      wiki: wikiRow?.c ?? 0,
      embedded,
      unembedded: total - embedded,
    };
  } catch (error) {
    throw new DatabaseError('Failed to get game knowledge stats', error);
  }
}

/**
 * Processes a single batch of unembedded game knowledge base entries.
 * Used by the RAG sync UI to embed rows in chunks and stream progress.
 */
export async function processEmbeddingBatch(batchSize: number = 50): Promise<{
  processed: number;
  failed: number;
  message?: string;
}> {
  try {
    const rows = await db
      .select({
        id: gameKnowledgeBase.id,
        title: gameKnowledgeBase.title,
        summary: gameKnowledgeBase.summary,
        sourceType: gameKnowledgeBase.sourceType,
      })
      .from(gameKnowledgeBase)
      .where(isNull(gameKnowledgeBase.embedding))
      .orderBy(asc(gameKnowledgeBase.id))
      .limit(batchSize);

    if (rows.length === 0) {
      return { processed: 0, failed: 0, message: 'All entries are embedded.' };
    }

    const texts = rows.map((row) => `${row.title}\n${row.summary}`);
    let embeddings: number[][] = [];

    if (embedBatchWithOllama) {
      embeddings = await embedBatchWithOllama(texts);
    } else {
      embeddings = await Promise.all(texts.map(text => embedTextWithOllama(text)));
    }

    let processed = 0;
    let failed = 0;

    await Promise.all(
      rows.map(async (row, idx) => {
        const embedding = embeddings[idx];
        if (!embedding || embedding.length === 0) {
          failed++;
          return;
        }

        await db
          .update(gameKnowledgeBase)
          .set({
            embedding,
            embeddingModel: env.OLLAMA_EMBED_MODEL || 'qwen3-embedding:8b',
            updatedAt: new Date(),
          })
          .where(eq(gameKnowledgeBase.id, row.id));

        processed++;
      })
    );

    return { processed, failed };
  } catch (error) {
    console.error('Failed to process embedding batch:', error);
    throw new DatabaseError('Failed to process embedding batch', error);
  }
}
