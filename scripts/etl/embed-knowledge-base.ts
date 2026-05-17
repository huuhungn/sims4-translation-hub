/**
 * embed-knowledge-base.ts
 *
 * Batch embedding script for game_knowledge_base entries.
 * Queries rows with NULL embeddings and embeds them through Ollama.
 *
 * Features:
 * - Resumable: only processes rows without embeddings
 * - Batch processing: configurable batch size
 * - Progress logging with ETA
 *
 * Usage:
 *   npx tsx scripts/etl/embed-knowledge-base.ts [--batch-size 50] [--limit 1000]
 */
import dotenv from 'dotenv';

// Load environment variables
dotenv.config();
dotenv.config({ path: '.env.local', override: true });

async function main() {
  const args = process.argv.slice(2);
  const batchSize = parseInt(args[args.indexOf('--batch-size') + 1] || '50', 10) || 50;
  const limit = parseInt(args[args.indexOf('--limit') + 1] || '0', 10) || 0;

  console.log('=== Game Knowledge Base Embedding ===');
  console.log(`  Batch size: ${batchSize}`);
  console.log(`  Limit: ${limit || 'unlimited'}`);
  console.log('');

  // Dynamic imports to load DB and services
  const { db } = await import('../../db');
  const { gameKnowledgeBase } = await import('../../db/schema');
  const { embedTextWithOllama, embedBatchWithOllama } = await import('../../services/context.service');
  const { buildGameKnowledgeEmbeddingText } = await import('../../lib/context-provider/wiki');
  const { and, isNull, count, eq, asc } = await import('drizzle-orm');
  const { env } = await import('../../lib/env');

  // Count pending
  const [{ total: totalPending }] = await db
    .select({ total: count() })
    .from(gameKnowledgeBase)
    .where(and(
      isNull(gameKnowledgeBase.embedding),
      eq(gameKnowledgeBase.knowledgeLifecycle, 'active')
    ));

  console.log(`  Pending embeddings: ${totalPending}`);
  const target = limit > 0 ? Math.min(limit, totalPending) : totalPending;
  console.log(`  Target: ${target}`);
  console.log('');

  if (target === 0) {
    console.log('Nothing to embed. All entries have embeddings.');
    return;
  }

  let embedded = 0;
  let failed = 0;
  const startTime = Date.now();

  while (embedded + failed < target) {
    // Fetch batch of unembedded rows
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
      .where(and(
        isNull(gameKnowledgeBase.embedding),
        eq(gameKnowledgeBase.knowledgeLifecycle, 'active')
      ))
      .orderBy(asc(gameKnowledgeBase.id))
      .limit(batchSize);

    if (rows.length === 0) break;

    try {
      const texts = rows.map((row) => buildGameKnowledgeEmbeddingText({
        title: row.title,
        summary: row.summary,
        sourceType: row.sourceType,
        tuningType: row.tuningType,
        contextKind: row.contextKind,
        contextTags: row.contextTags,
        wikiCategories: row.wikiCategories,
      }));
      let embeddings: number[][];

      // Use batch embedding if available
      if (embedBatchWithOllama) {
        embeddings = await embedBatchWithOllama(texts);
      } else {
        // Fallback for testing or older code
        embeddings = await Promise.all(texts.map(text => embedTextWithOllama(text)));
      }

      await Promise.all(
        rows.map(async (row, idx) => {
          const embedding = embeddings[idx];
          if (!embedding || embedding.length === 0) {
            console.warn(`  [SKIP] ${row.id}: empty embedding`);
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

          embedded++;
        })
      );

      const elapsed = (Date.now() - startTime) / 1000;
      const rate = embedded / elapsed;
      const remaining = ((target - embedded) / rate).toFixed(0);

      console.log(
        `  [${embedded}/${target}] batch processed ` +
          `(${rate.toFixed(1)}/s, ~${remaining}s remaining)`
      );
    } catch (err) {
      console.error(`  [ERROR] batch failed: ${err}`);
      failed += rows.length;
    }
  }

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log('');
  console.log('=== Results ===');
  console.log(`  Embedded: ${embedded}`);
  console.log(`  Failed: ${failed}`);
  console.log(`  Duration: ${elapsed}s`);
  console.log(`  Rate: ${(embedded / (parseFloat(elapsed) || 1)).toFixed(1)}/s`);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
