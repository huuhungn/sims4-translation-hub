import { boolean, index, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { projectFiles, projects } from './projects';

export const sourceImportRuns = pgTable(
  'source_import_runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    sourceKind: text('source_kind').notNull(),
    mode: text('mode').default('merge_mark_missing').notNull(),
    scopeKey: text('scope_key').notNull(),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
    fileId: uuid('file_id').references(() => projectFiles.id, { onDelete: 'set null' }),
    pack: text('pack'),
    locale: text('locale'),
    receivedCount: integer('received_count').default(0).notNull(),
    processedCount: integer('processed_count').default(0).notNull(),
    insertedCount: integer('inserted_count').default(0).notNull(),
    changedCount: integer('changed_count').default(0).notNull(),
    unchangedCount: integer('unchanged_count').default(0).notNull(),
    missingCount: integer('missing_count').default(0).notNull(),
    staleTranslationsCount: integer('stale_translations_count').default(0).notNull(),
    orphanCount: integer('orphan_count').default(0).notNull(),
    pendingVectorRefresh: boolean('pending_vector_refresh').default(false).notNull(),
    summary: jsonb('summary').$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_source_import_runs_source_kind').on(table.sourceKind),
    index('idx_source_import_runs_scope_key').on(table.scopeKey),
    index('idx_source_import_runs_project_file').on(table.projectId, table.fileId),
    index('idx_source_import_runs_created_at').on(table.createdAt),
  ]
);

export type SourceImportRun = typeof sourceImportRuns.$inferSelect;
export type NewSourceImportRun = typeof sourceImportRuns.$inferInsert;
