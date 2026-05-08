import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const simsPackTypeEnum = pgEnum('sims_pack_type', [
  'base_game',
  'expansion',
  'game_pack',
  'stuff_pack',
  'kit',
  'creator_kit',
  'extra_content',
  'unknown',
]);

export const simsPacks = pgTable(
  'sims_packs',
  {
    id: serial('id').primaryKey(),
    packCode: text('pack_code').notNull(),
    packType: simsPackTypeEnum('pack_type').notNull().default('unknown'),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    steamAppId: integer('steam_app_id'),
    releaseDate: date('release_date'),
    headerImage: text('header_image'),
    customStoreUrl: text('custom_store_url'),
    capsuleImage: text('capsule_image'),
    description: text('description'),
    priceFinal: integer('price_final'),
    priceCurrency: text('price_currency'),
    themeColor: text('theme_color').notNull().default('#2563EB'),
    isActive: boolean('is_active').notNull().default(true),
    syncSource: text('sync_source').notNull().default('seed'),
    rawMetadata: jsonb('raw_metadata').$type<Record<string, unknown> | null>(),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdateFn(() => sql`now()`),
  },
  (table) => [
    uniqueIndex('uq_sims_packs_pack_code').on(table.packCode),
    uniqueIndex('uq_sims_packs_slug').on(table.slug),
    uniqueIndex('uq_sims_packs_steam_app_id').on(table.steamAppId),
    index('idx_sims_packs_pack_type').on(table.packType),
    index('idx_sims_packs_release_date').on(table.releaseDate),
    index('idx_sims_packs_is_active').on(table.isActive),
  ]
);

export type SimsPack = typeof simsPacks.$inferSelect;
export type NewSimsPack = typeof simsPacks.$inferInsert;
export type SimsPackType = (typeof simsPackTypeEnum.enumValues)[number];
