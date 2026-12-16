import { integer, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { translations } from './translations';

/**
 * A reviewer's "this lint warning is fine here" on one row. It holds only while text_hash still equals the hash of the
 * row's current source and Vietnamese text (lib/lint-dismissal.ts), so any edit on either side revives the warning.
 */
export const translationLintDismissals = pgTable(
  'translation_lint_dismissals',
  {
    translationId: integer('translation_id')
      .notNull()
      .references(() => translations.id, { onDelete: 'cascade' }),
    /** TranslationLintCode that was dismissed */
    code: text('code').notNull(),
    textHash: text('text_hash').notNull(),
    dismissedBy: text('dismissed_by').notNull(),
    dismissedAt: timestamp('dismissed_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.translationId, table.code] })]
);

export type TranslationLintDismissal = typeof translationLintDismissals.$inferSelect;
export type NewTranslationLintDismissal = typeof translationLintDismissals.$inferInsert;
