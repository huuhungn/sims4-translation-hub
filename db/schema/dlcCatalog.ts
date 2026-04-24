import { pgTable, serial, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const dlcCatalog = pgTable(
  'dlc_catalog',
  {
    id: serial('id').primaryKey(),
    tag: text('tag').notNull(),
    displayName: text('display_name').notNull(),
    packType: text('pack_type'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdateFn(() => sql`now()`),
  },
  (table) => [uniqueIndex('uq_dlc_catalog_tag').on(table.tag)]
);

export type DlcCatalogEntry = typeof dlcCatalog.$inferSelect;
export type NewDlcCatalogEntry = typeof dlcCatalog.$inferInsert;
