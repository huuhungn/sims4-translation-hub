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
import { sql } from 'drizzle-orm';
import { translations } from './translations';
import type { TranslationSuggestionStatus } from '@/types';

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
    status: text('status').$type<TranslationSuggestionStatus>().notNull().default('ready'),
    errorMessage: text('error_message'),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdBy: text('created_by').notNull().default('system'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_translation_suggestions_human_draft_user').on(
      table.translationId,
      table.source,
      table.createdBy
    ).where(sql`${table.source} = 'human'`),
    index('idx_translation_suggestions_translation_id').on(table.translationId),
    index('idx_translation_suggestions_status_translation').on(table.status, table.translationId),
    index('idx_translation_suggestions_created_at').on(table.createdAt),
  ]
);

export type TranslationSuggestion = typeof translationSuggestions.$inferSelect;
export type NewTranslationSuggestion = typeof translationSuggestions.$inferInsert;
