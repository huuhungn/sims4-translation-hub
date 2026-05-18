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
import { gameKnowledgeBase } from './gameKnowledgeBase';
import { sourceImportRuns } from './sourceImportRuns';

/**
 * Per-source wiki knowledge snapshots.
 *
 * game_knowledge_base remains the canonical RAG table; this ledger records which
 * upstream source saw each wiki chunk so dump/API imports can be merged without
 * losing fallback context.
 */
export const gameKnowledgeSourceObservations = pgTable(
  'game_knowledge_source_observations',
  {
    id: serial('id').primaryKey(),

    knowledgeId: integer('knowledge_id').references(() => gameKnowledgeBase.id, {
      onDelete: 'set null',
    }),

    sourceKey: text('source_key').notNull(),
    chunkIndex: integer('chunk_index').notNull().default(0),
    totalChunks: integer('total_chunks').notNull().default(1),

    /** local_xml_dump | sims_fandom_api */
    sourceLabel: text('source_label').notNull(),

    /** dump | api_full | api_delta */
    sourceMode: text('source_mode').notNull(),

    /** observed | absent_in_complete_source | incomplete_source */
    coverageState: text('coverage_state').default('observed').notNull(),

    title: text('title').notNull(),
    summary: text('summary').notNull(),
    contentHash: text('content_hash'),
    embeddingTextHash: text('embedding_text_hash'),
    wikiCategories: jsonb('wiki_categories').$type<string[]>(),
    contextKind: text('context_kind'),
    contextTags: jsonb('context_tags').$type<string[]>(),
    wikiPageId: integer('wiki_page_id'),
    wikiRevisionId: integer('wiki_revision_id'),
    wikiRevisionTimestamp: timestamp('wiki_revision_timestamp', { withTimezone: true }),
    wikiRevisionSha1: text('wiki_revision_sha1'),
    sourceUrl: text('source_url'),
    attribution: jsonb('attribution').$type<Record<string, unknown> | null>(),

    importRunId: uuid('import_run_id').references(() => sourceImportRuns.id, {
      onDelete: 'set null',
    }),
    observedAt: timestamp('observed_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_gkso_source_key_chunk_label').on(
      table.sourceKey,
      table.chunkIndex,
      table.sourceLabel
    ),
    index('idx_gkso_knowledge_id').on(table.knowledgeId),
    index('idx_gkso_source_key_chunk').on(table.sourceKey, table.chunkIndex),
    index('idx_gkso_source_label').on(table.sourceLabel),
    index('idx_gkso_coverage_state').on(table.coverageState),
    index('idx_gkso_import_run_id').on(table.importRunId),
    index('idx_gkso_wiki_revision_timestamp').on(table.wikiRevisionTimestamp),
  ]
);

export type GameKnowledgeSourceObservation =
  typeof gameKnowledgeSourceObservations.$inferSelect;
export type NewGameKnowledgeSourceObservation =
  typeof gameKnowledgeSourceObservations.$inferInsert;
