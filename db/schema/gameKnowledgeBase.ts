import {
  pgTable,
  serial,
  text,
  integer,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { vector4096 } from './vectorType';
import { sourceImportRuns } from './sourceImportRuns';

/**
 * Unified game knowledge base for RAG context injection.
 *
 * Stores cleaned, chunked domain knowledge from:
 * - **tuning**: Sims 4 XML tuning data (buffs, traits, interactions, etc.)
 * - **wiki**: Sims Fandom Wiki articles filtered for Sims 4 relevance
 *
 * Each row represents a single knowledge chunk with optional pgvector embedding
 * for semantic similarity retrieval during AI translation evaluation.
 */
export const gameKnowledgeBase = pgTable(
  'game_knowledge_base',
  {
    id: serial('id').primaryKey(),

    /** Discriminator: 'tuning' | 'wiki' */
    sourceType: text('source_type').notNull(),

    /** Unique key per source: tuning filename or wiki page title */
    sourceKey: text('source_key').notNull(),

    /** DLC/pack identifier (e.g., 'BG', 'EP01', 'GP05') */
    pack: text('pack'),

    /** Tuning category (e.g., 'buff', 'trait', 'interaction', 'career') */
    tuningType: text('tuning_type'),

    /** Tuning name from XML (e.g., 'buff_Object_Bathtub-Play') */
    tuningName: text('tuning_name'),

    /** Tuning class from XML (e.g., 'Buff', 'Trait', 'SuperInteraction') */
    tuningClass: text('tuning_class'),

    /** Human-readable title */
    title: text('title').notNull(),

    /** Clean text summary for RAG injection and embedding */
    summary: text('summary').notNull(),

    /** Stable content hash used to avoid resetting embeddings for unchanged chunks. */
    contentHash: text('content_hash'),

    /** Linked STBL hex string IDs (tuning only) */
    linkedStringIds: jsonb('linked_string_ids').$type<string[]>(),

    /** Linked string ID → English text map (tuning only) */
    linkedStrings: jsonb('linked_strings').$type<Record<string, string>>(),

    /** Wiki categories (wiki only) */
    wikiCategories: jsonb('wiki_categories').$type<string[]>(),

    /** Context provider kind used for RAG routing (wiki only) */
    contextKind: text('context_kind'),

    /** Context provider tags used for lightweight RAG boosts (wiki only) */
    contextTags: jsonb('context_tags').$type<string[]>(),

    /** Fandom wiki page id for attribution/debugging (wiki only) */
    wikiPageId: integer('wiki_page_id'),

    /** Fandom wiki revision id for attribution/debugging (wiki only) */
    wikiRevisionId: integer('wiki_revision_id'),

    /** Fandom wiki revision timestamp for attribution/debugging (wiki only) */
    wikiRevisionTimestamp: timestamp('wiki_revision_timestamp', { withTimezone: true }),

    /** Fandom wiki revision SHA1 for delta/audit traceability (wiki only) */
    wikiRevisionSha1: text('wiki_revision_sha1'),

    /** Canonical source URL for attribution/debugging */
    sourceUrl: text('source_url'),

    /** Source license/attribution metadata kept with every synced wiki chunk */
    attribution: jsonb('attribution').$type<Record<string, unknown> | null>(),

    /** Source observation currently selected as canonical for RAG. */
    canonicalSourceLabel: text('canonical_source_label'),

    /** Import mode/source mode for the canonical observation. */
    canonicalSourceMode: text('canonical_source_mode'),

    /** Compact coverage state across dump/API observations for audit UI. */
    sourceCoverage: jsonb('source_coverage').$type<Record<string, unknown> | null>(),

    /** Retrieval confidence for the canonical source, e.g. api_current or dump_fallback. */
    sourceConfidence: text('source_confidence'),

    /** Active Ollama embedding vector */
    embedding: vector4096('embedding'),

    /** Model used to generate embedding */
    embeddingModel: text('embedding_model'),

    /** Chunk index for multi-chunk articles */
    chunkIndex: integer('chunk_index').notNull().default(0),

    /** Total chunks for this source key */
    totalChunks: integer('total_chunks').notNull().default(1),

    knowledgeLifecycle: text('knowledge_lifecycle').default('active').notNull(),
    lastImportRunId: uuid('last_import_run_id').references(() => sourceImportRuns.id, {
      onDelete: 'set null',
    }),
    lastImportState: text('last_import_state').default('unchanged').notNull(),
    missingSince: timestamp('missing_since', { withTimezone: true }),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_gkb_source_key_chunk').on(table.sourceKey, table.chunkIndex),
    index('idx_gkb_source_type').on(table.sourceType),
    index('idx_gkb_pack').on(table.pack),
    index('idx_gkb_tuning_type').on(table.tuningType),
    index('idx_gkb_tuning_name').on(table.tuningName),
    index('idx_gkb_context_kind').on(table.contextKind),
    index('idx_gkb_wiki_page_id').on(table.wikiPageId),
    index('idx_gkb_wiki_revision_id').on(table.wikiRevisionId),
    index('idx_gkb_canonical_source_label').on(table.canonicalSourceLabel),
    index('idx_gkb_source_confidence').on(table.sourceConfidence),
    index('idx_gkb_knowledge_lifecycle').on(table.knowledgeLifecycle),
    index('idx_gkb_last_import_run_id').on(table.lastImportRunId),
    index('idx_gkb_last_import_state').on(table.lastImportState),
  ]
);

export type GameKnowledgeEntry = typeof gameKnowledgeBase.$inferSelect;
export type NewGameKnowledgeEntry = typeof gameKnowledgeBase.$inferInsert;
