import {
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import { translations } from './translations';

export const ragRetrievalTraces = pgTable(
  'rag_retrieval_traces',
  {
    id: serial('id').primaryKey(),
    action: text('action').notNull(),
    translationId: integer('translation_id').references(() => translations.id, { onDelete: 'cascade' }),
    retrievalVersion: text('retrieval_version').notNull(),
    modelName: text('model_name'),
    embeddingModel: text('embedding_model'),
    queryHash: text('query_hash').notNull(),
    selectedEvidence: jsonb('selected_evidence').$type<Record<string, unknown>[]>().notNull().default([]),
    rerankResult: jsonb('rerank_result').$type<Record<string, unknown> | null>(),
    latencyMs: integer('latency_ms').notNull().default(0),
    warnings: jsonb('warnings').$type<string[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_rag_retrieval_traces_translation_id').on(table.translationId),
    index('idx_rag_retrieval_traces_action').on(table.action),
    index('idx_rag_retrieval_traces_version').on(table.retrievalVersion),
    index('idx_rag_retrieval_traces_created_at').on(table.createdAt),
  ]
);

export type RagRetrievalTrace = typeof ragRetrievalTraces.$inferSelect;
export type NewRagRetrievalTrace = typeof ragRetrievalTraces.$inferInsert;
