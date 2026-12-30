import { pgTable, serial, integer, text, jsonb, timestamp } from 'drizzle-orm/pg-core';

/**
 * Copy of every deleted `translations` row and its `translation_versions`, written by the delete transaction.
 *
 * The rows are stored as `to_jsonb(<row>)` with the DB column names, so a column added to `translations` later needs no
 * change here and `jsonb_populate_record` can restore a row. No foreign keys: the originals are gone.
 */
export const translationArchive = pgTable('translation_archive', {
  id: serial('id').primaryKey(),
  translationId: integer('translation_id').notNull(),
  translation: jsonb('translation').$type<Record<string, unknown>>().notNull(),
  versions: jsonb('versions').$type<Record<string, unknown>[]>().notNull(),
  deletedBy: text('deleted_by').notNull(),
  /** Transaction time, so all rows of one delete share it. */
  deletedAt: timestamp('deleted_at', { withTimezone: true }).defaultNow().notNull(),
});

export type TranslationArchiveEntry = typeof translationArchive.$inferSelect;
export type NewTranslationArchiveEntry = typeof translationArchive.$inferInsert;
