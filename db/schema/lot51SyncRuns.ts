import {
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export type Lot51SyncTriggerMode = 'manual' | 'scheduled';
export type Lot51SyncShardMode = 'locale_only' | 'locale_pack' | 'locale_prefix';
export type Lot51SyncRunStatus = 'queued' | 'running' | 'completed' | 'failed' | 'partial';

export const lot51SyncRuns = pgTable('lot51_sync_runs', {
  id: uuid('id').defaultRandom().primaryKey(),
  triggerMode: text('trigger_mode').$type<Lot51SyncTriggerMode>().notNull(),
  shardMode: text('shard_mode').$type<Lot51SyncShardMode>().notNull(),
  status: text('status').$type<Lot51SyncRunStatus>().notNull().default('queued'),
  totalShards: integer('total_shards').notNull().default(0),
  queuedJobs: integer('queued_jobs').notNull().default(0),
  completedJobs: integer('completed_jobs').notNull().default(0),
  failedJobs: integer('failed_jobs').notNull().default(0),
  insertedCount: integer('inserted_count').notNull().default(0),
  updatedCount: integer('updated_count').notNull().default(0),
  projectedCount: integer('projected_count').notNull().default(0),
  skippedCount: integer('skipped_count').notNull().default(0),
  lastError: text('last_error'),
  metadata: jsonb('metadata').$type<Record<string, unknown> | null>(),
  startedAt: timestamp('started_at', { withTimezone: true }).defaultNow().notNull(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .notNull()
    .$onUpdateFn(() => sql`now()`),
});

export type Lot51SyncRun = typeof lot51SyncRuns.$inferSelect;
export type NewLot51SyncRun = typeof lot51SyncRuns.$inferInsert;
