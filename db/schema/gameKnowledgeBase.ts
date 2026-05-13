import {
  pgTable,
  serial,
  text,
  integer,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { vector4096 } from './vectorType';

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

    /** Linked STBL hex string IDs (tuning only) */
    linkedStringIds: jsonb('linked_string_ids').$type<string[]>(),

    /** Linked string ID → English text map (tuning only) */
    linkedStrings: jsonb('linked_strings').$type<Record<string, string>>(),

    /** Wiki categories (wiki only) */
    wikiCategories: jsonb('wiki_categories').$type<string[]>(),

    /** Active Ollama embedding vector */
    embedding: vector4096('embedding'),

    /** Model used to generate embedding */
    embeddingModel: text('embedding_model'),

    /** Chunk index for multi-chunk articles */
    chunkIndex: integer('chunk_index').notNull().default(0),

    /** Total chunks for this source key */
    totalChunks: integer('total_chunks').notNull().default(1),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_gkb_source_key_chunk').on(table.sourceKey, table.chunkIndex),
    index('idx_gkb_source_type').on(table.sourceType),
    index('idx_gkb_pack').on(table.pack),
    index('idx_gkb_tuning_type').on(table.tuningType),
    index('idx_gkb_tuning_name').on(table.tuningName),
  ]
);

export type GameKnowledgeEntry = typeof gameKnowledgeBase.$inferSelect;
export type NewGameKnowledgeEntry = typeof gameKnowledgeBase.$inferInsert;
