import {
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  date,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const simsUnmappedDlcs = pgTable(
  'sims_unmapped_dlcs',
  {
    id: serial('id').primaryKey(),
    steamAppId: integer('steam_app_id').notNull(),
    name: text('name').notNull(),
    releaseDate: date('release_date'),
    headerImage: text('header_image'),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdateFn(() => sql`now()`),
  },
  (table) => [
    uniqueIndex('uq_sims_unmapped_dlcs_steam_app_id').on(table.steamAppId),
  ]
);

export type SimsUnmappedDlc = typeof simsUnmappedDlcs.$inferSelect;
export type NewSimsUnmappedDlc = typeof simsUnmappedDlcs.$inferInsert;
