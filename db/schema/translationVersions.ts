import {
  pgTable,
  serial,
  integer,
  text,
  timestamp,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';
import { translations } from './translations';

export const translationVersions = pgTable(
  'translation_versions',
  {
    id: serial('id').primaryKey(),
    translationId: integer('translation_id')
      .notNull()
      .references(() => translations.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    vietnameseText: text('vietnamese_text').notNull(),
    editedBy: text('edited_by').notNull(),
    editSource: text('edit_source').notNull().default('manual'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_translation_versions_translation_version').on(table.translationId, table.version),
    index('idx_translation_versions_translation_id').on(table.translationId),
  ]
);

export type TranslationVersion = typeof translationVersions.$inferSelect;
export type NewTranslationVersion = typeof translationVersions.$inferInsert;
