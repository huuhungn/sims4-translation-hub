import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../db';
import { gameKnowledgeBase } from '../db/schema';
import {
  buildGameKnowledgeEmbeddingText,
  classifyWikiContext,
  computeWikiChunkContentHash,
  type ContextKind,
} from '../lib/context-provider/wiki';

type Options = {
  dryRun: boolean;
  limit: number;
};

function parseArgs(argv: string[]): Options {
  const options: Options = {
    dryRun: true,
    limit: 0,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--write') {
      options.dryRun = false;
    } else if (arg === '--dry-run') {
      options.dryRun = true;
    } else if (arg === '--limit') {
      options.limit = Number(argv[++i] ?? 0);
    } else if (arg.startsWith('--limit=')) {
      options.limit = Number(arg.slice('--limit='.length));
    }
  }

  if (!Number.isFinite(options.limit) || options.limit < 0) {
    throw new Error('--limit must be a non-negative number.');
  }

  return options;
}

function normalizeCategories(value: unknown): string[] {
  return Array.isArray(value)
    ? value.map((item) => String(item ?? '').trim()).filter(Boolean)
    : [];
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const query = db
    .select({
      id: gameKnowledgeBase.id,
      title: gameKnowledgeBase.title,
      summary: gameKnowledgeBase.summary,
      contentHash: gameKnowledgeBase.contentHash,
      wikiCategories: gameKnowledgeBase.wikiCategories,
      chunkIndex: gameKnowledgeBase.chunkIndex,
      totalChunks: gameKnowledgeBase.totalChunks,
      contextKind: gameKnowledgeBase.contextKind,
      contextTags: gameKnowledgeBase.contextTags,
    })
    .from(gameKnowledgeBase)
    .where(and(eq(gameKnowledgeBase.sourceType, 'wiki'), isNull(gameKnowledgeBase.contextKind)));

  const rows = options.limit > 0 ? await query.limit(options.limit) : await query;
  const byKind = new Map<ContextKind, number>();
  let embeddingTextChanged = 0;
  let contentHashChanged = 0;
  let updated = 0;

  for (const row of rows) {
    const categories = normalizeCategories(row.wikiCategories);
    const classified = classifyWikiContext({
      title: row.title,
      rawWikitext: `${row.title}\n${categories.map((category) => `[[Category:${category}]]`).join('\n')}\n${row.summary}`,
      cleanText: row.summary,
      categories,
    });
    byKind.set(classified.contextKind, (byKind.get(classified.contextKind) ?? 0) + 1);

    const previousEmbeddingText = buildGameKnowledgeEmbeddingText({
      title: row.title,
      summary: row.summary,
      sourceType: 'wiki',
      contextKind: row.contextKind,
      contextTags: row.contextTags,
      wikiCategories: categories,
    });
    const nextEmbeddingText = buildGameKnowledgeEmbeddingText({
      title: row.title,
      summary: row.summary,
      sourceType: 'wiki',
      contextKind: classified.contextKind,
      contextTags: classified.contextTags,
      wikiCategories: categories,
    });
    const shouldResetEmbedding = previousEmbeddingText !== nextEmbeddingText;
    const nextContentHash = computeWikiChunkContentHash({
      title: row.title,
      summary: row.summary,
      wikiCategories: categories,
      contextKind: classified.contextKind,
      contextTags: classified.contextTags,
      chunkIndex: row.chunkIndex,
      totalChunks: row.totalChunks,
    });

    if (shouldResetEmbedding) embeddingTextChanged += 1;
    if (row.contentHash !== nextContentHash) contentHashChanged += 1;

    if (!options.dryRun) {
      await db
        .update(gameKnowledgeBase)
        .set({
          contextKind: classified.contextKind,
          contextTags: classified.contextTags,
          contentHash: nextContentHash,
          ...(shouldResetEmbedding
            ? {
                embedding: null,
                embeddingModel: null,
              }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(gameKnowledgeBase.id, row.id));
      updated += 1;
    }
  }

  console.log('=== Wiki Context Metadata Backfill ===');
  console.log(`Mode: ${options.dryRun ? 'dry-run' : 'write'}`);
  console.log(`Rows scanned: ${rows.length.toLocaleString()}`);
  console.log(`Rows ${options.dryRun ? 'that would be updated' : 'updated'}: ${options.dryRun ? rows.length.toLocaleString() : updated.toLocaleString()}`);
  console.log(`Embedding text changed: ${embeddingTextChanged.toLocaleString()}`);
  console.log(`Content hash changed: ${contentHashChanged.toLocaleString()}`);
  console.log('By context kind:');
  for (const [kind, count] of [...byKind.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    console.log(`  ${kind}: ${count.toLocaleString()}`);
  }
  if (options.dryRun) {
    console.log('Run again with --write to persist context_kind/context_tags and reset embeddings only when embedding text changes.');
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  main().catch((error) => {
    console.error('Fatal error:', error);
    process.exit(1);
  });
}
