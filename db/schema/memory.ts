import {
  pgTable,
  serial,
  text,
  boolean,
  integer,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

/**
 * Translation Memory (TM) table for storing approved term pairs.
 * Ensures terminology consistency across the localization project
 * by providing a glossary that the AI evaluator references.
 *
 * Usage flow:
 * 1. Admin manually adds key terms (e.g., "Plumbob" → "Kim cương xanh")
 * 2. Auto-extraction adds terms from high-confidence (≥9) approved translations
 * 3. Evaluator prompt includes relevant TM entries as a glossary section
 * 4. usage_count tracks how often each entry influenced evaluations
 */
export const translationMemory = pgTable(
  'translation_memory',
  {
    id: serial('id').primaryKey(),

    /** English term or phrase */
    englishTerm: text('english_term').notNull(),

    /** Approved Vietnamese translation */
    vietnameseTerm: text('vietnamese_term').notNull(),

    /** Classification: game_term, ui_label, dialogue, tutorial, general */
    category: text('category').notNull().default('general'),

    /** Whether an admin has verified this entry */
    isApproved: boolean('is_approved').default(false).notNull(),

    /** How many times this entry has been used in evaluations */
    usageCount: integer('usage_count').default(0).notNull(),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_memory_category').on(table.category),
    index('idx_memory_english_term').on(table.englishTerm),
    uniqueIndex('idx_memory_unique_pair').on(table.englishTerm, table.vietnameseTerm),
  ]
);

export type TranslationMemoryEntry = typeof translationMemory.$inferSelect;
export type NewTranslationMemoryEntry = typeof translationMemory.$inferInsert;
