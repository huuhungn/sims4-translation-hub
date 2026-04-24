import {
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  index,
  integer,
} from 'drizzle-orm/pg-core';
import { translations } from './translations';

export const translationSuggestionSourceEnum = pgEnum('translation_suggestion_source', [
  'human',
  'ai',
  'tm',
]);

export const translationSuggestions = pgTable(
  'translation_suggestions',
  {
    id: serial('id').primaryKey(),
    translationId: integer('translation_id')
      .notNull()
      .references(() => translations.id, { onDelete: 'cascade' }),
    suggestedText: text('suggested_text').notNull(),
    source: translationSuggestionSourceEnum('source').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_translation_suggestions_unique_source_text').on(
      table.translationId,
      table.suggestedText,
      table.source
    ),
    index('idx_translation_suggestions_translation_id').on(table.translationId),
    index('idx_translation_suggestions_created_at').on(table.createdAt),
  ]
);

export type TranslationSuggestion = typeof translationSuggestions.$inferSelect;
export type NewTranslationSuggestion = typeof translationSuggestions.$inferInsert;
