import {
  pgTable,
  serial,
  text,
  timestamp,
  jsonb,
  index,
  customType,
} from 'drizzle-orm/pg-core';

/**
 * Custom Drizzle type for PostgreSQL pgvector `vector` columns.
 * Handles serialization between JS number[] and pgvector wire format.
 *
 * Dimension is set to 1024 to match the bge-m3 embedding model
 * used by the Ollama instance.
 */
const vector1024 = customType<{ data: number[]; driverParam: string }>({
  dataType() {
    return 'vector(1024)';
  },
  toDriver(value: number[]): string {
    return `[${value.join(',')}]`;
  },
  fromDriver(value: unknown): number[] {
    const str = String(value);
    return str
      .replace(/[\[\]]/g, '')
      .split(',')
      .map(Number);
  },
});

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

    /** bge-m3 embedding vector (1024 dimensions) */
    embedding: vector1024('embedding'),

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
