import {
  pgTable,
  serial,
  text,
  integer,
  timestamp,
  pgEnum,
  index,
} from 'drizzle-orm/pg-core';

/**
 * Enum for translation lifecycle status.
 *
 * - pending:      Newly imported, not yet evaluated
 * - approved:     Selected as best by AI or admin
 * - rejected:     Discarded (replaces the old "Cần xoá" marker)
 * - ai_generated: Created by the generative fallback when all options scored < 7
 * - needs_review: Flagged for human attention (low confidence or propagated suggestion)
 */
export const translationStatusEnum = pgEnum('translation_status', [
  'pending',
  'approved',
  'rejected',
  'ai_generated',
  'needs_review',
]);

/**
 * Core translations table — normalized replacement for the legacy
 * `original_translations` table. Each row represents one Vietnamese
 * translation candidate for a given English source string.
 *
 * Business rule: An InstanceID may have multiple rows (duplicates).
 * The AI evaluator picks the best one and marks the rest as 'rejected'.
 */
export const translations = pgTable(
  'translations',
  {
    id: serial('id').primaryKey(),

    /** The Sims 4 string identifier (e.g., "0x12345678") */
    instanceId: text('instance_id').notNull(),

    /** Original English source text */
    englishText: text('english_text').notNull(),

    /** Vietnamese translation candidate */
    vietnameseText: text('vietnamese_text').notNull(),

    /** Row number from the original import file (for traceability) */
    originalRow: integer('original_row'),

    /** Current lifecycle status */
    status: translationStatusEnum('status').default('pending').notNull(),

    /** AI confidence score (1-10), null if not yet evaluated */
    confidenceScore: integer('confidence_score'),

    /** AI reasoning for its decision */
    evaluationReason: text('evaluation_reason'),

    /** When the AI evaluation was performed */
    evaluatedAt: timestamp('evaluated_at', { withTimezone: true }),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_translations_instance_id').on(table.instanceId),
    index('idx_translations_status').on(table.status),
    index('idx_translations_instance_status').on(table.instanceId, table.status),
  ]
);

export type Translation = typeof translations.$inferSelect;
export type NewTranslation = typeof translations.$inferInsert;
