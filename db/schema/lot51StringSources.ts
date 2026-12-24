import { index, pgTable, text, timestamp, uniqueIndex, uuid, foreignKey } from 'drizzle-orm/pg-core';
import { lot51SyncRuns } from './lot51SyncRuns';
import { sourceImportRuns } from './sourceImportRuns';

export const lot51StringSources = pgTable(
  'lot51_string_sources',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    instanceId: text('instance_id').notNull(),
    instanceIdShort: text('instance_id_short').notNull(),
    value: text('value').notNull(),
    pack: text('pack').notNull(),
    lang: text('lang').notNull(),
    contentHash: text('content_hash').notNull(),
    sourceHash: text('source_hash').notNull(),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).defaultNow().notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow().notNull(),
    sourceLifecycle: text('source_lifecycle').default('active').notNull(),
    missingSince: timestamp('missing_since', { withTimezone: true }),
    lastImportRunId: uuid('last_import_run_id'),
    lastImportState: text('last_import_state').default('unchanged').notNull(),
    lastChangedAt: timestamp('last_changed_at', { withTimezone: true }),
    lastSyncRunId: uuid('last_sync_run_id').references(() => lot51SyncRuns.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_lot51_string_sources_instance_pack_lang').on(table.instanceId, table.pack, table.lang),
    index('idx_lot51_string_sources_lang_pack').on(table.lang, table.pack),
    index('idx_lot51_string_sources_pack_lang_instance').on(table.pack, table.lang, table.instanceId),
    index('idx_lot51_string_sources_lang_pack_instance').on(table.lang, table.pack, table.instanceId),
    index('idx_lot51_string_sources_instance_id_short').on(table.instanceIdShort),
    index('idx_lot51_string_sources_lifecycle').on(table.sourceLifecycle),
    index('idx_lot51_string_sources_last_import_run_id').on(table.lastImportRunId),
    index('idx_lot51_string_sources_last_import_state').on(table.lastImportState),
    index('idx_lot51_string_sources_last_sync_run_id').on(table.lastSyncRunId),
    index('idx_lot51_string_sources_value_trgm').using('gin', table.value.op('gin_trgm_ops')),
    index('idx_lot51_string_sources_instance_id_trgm').using('gin', table.instanceId.op('gin_trgm_ops')),
    foreignKey({
      name: 'fk_lot51_sources_last_import_run',
      columns: [table.lastImportRunId],
      foreignColumns: [sourceImportRuns.id],
    }).onDelete('set null'),
  ]
);

export type Lot51StringSource = typeof lot51StringSources.$inferSelect;
export type NewLot51StringSource = typeof lot51StringSources.$inferInsert;
