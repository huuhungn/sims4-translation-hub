import {
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

export const dictionaryReferenceIndexRuns = pgTable(
  'dictionary_reference_index_runs',
  {
    id: serial('id').primaryKey(),
    runId: text('run_id').notNull(),
    status: text('status').notNull().default('queued'),
    mode: text('mode').notNull().default('new'),
    localeScope: text('locale_scope').notNull().default('English'),
    packScope: text('pack_scope'),
    cursor: uuid('cursor'),
    currentSourceId: uuid('current_source_id'),
    batchSize: integer('batch_size').notNull().default(50),
    totalSources: integer('total_sources').notNull().default(0),
    fetched: integer('fetched').notNull().default(0),
    processed: integer('processed').notNull().default(0),
    indexed: integer('indexed').notNull().default(0),
    skipped: integer('skipped').notNull().default(0),
    removed: integer('removed').notNull().default(0),
    failed: integer('failed').notNull().default(0),
    lastError: text('last_error'),
    stoppedReason: text('stopped_reason'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdateFn(() => sql`now()`),
  },
  (table) => [
    uniqueIndex('uq_dictionary_reference_index_runs_run_id').on(table.runId),
    index('idx_dictionary_reference_index_runs_status').on(table.status),
    index('idx_dictionary_reference_index_runs_created_at').on(table.createdAt),
    index('idx_dictionary_reference_index_runs_cursor').on(table.cursor),
  ]
);

export type DictionaryReferenceIndexRun = typeof dictionaryReferenceIndexRuns.$inferSelect;
export type NewDictionaryReferenceIndexRun = typeof dictionaryReferenceIndexRuns.$inferInsert;
