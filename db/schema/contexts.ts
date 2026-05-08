import {
  pgTable,
  serial,
  text,
  timestamp,
  jsonb,
  index,
} from 'drizzle-orm/pg-core';
import { vector4096 } from './vectorType';

/**
 * Translation context table with pgvector embeddings.
 * Stores English source text alongside its vector embedding for
 * semantic similarity retrieval during AI evaluation.
 *
 * This replaces the legacy `translation_context` table and uses
 * a proper custom type instead of raw SQL for the vector column.
 */
export const translationContexts = pgTable(
  'translation_contexts',
  {
    id: serial('id').primaryKey(),

    /** The Sims 4 InstanceID this context belongs to */
    instanceId: text('instance_id').notNull(),

    /** The English source text that was embedded */
    englishText: text('english_text').notNull(),

    /** Active Ollama embedding vector */
    embedding: vector4096('embedding'),

    /** Flexible metadata (game pack, category, etc.) */
    metadata: jsonb('metadata').$type<Record<string, unknown>>(),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_contexts_instance_id').on(table.instanceId),
  ]
);

export type TranslationContext = typeof translationContexts.$inferSelect;
export type NewTranslationContext = typeof translationContexts.$inferInsert;
