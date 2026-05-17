import { index, pgTable, text, timestamp, uniqueIndex, uuid, foreignKey } from 'drizzle-orm/pg-core';
import { projectFiles, projects, sourceScopeKindEnum } from './projects';
import { sourceImportRuns } from './sourceImportRuns';

export const projectSourceStrings = pgTable(
  'project_source_strings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => projectFiles.id, { onDelete: 'cascade' }),
    instanceId: text('instance_id').notNull(),
    instanceIdShort: text('instance_id_short').notNull(),
    sourceLocale: text('source_locale').notNull(),
    text: text('text').notNull(),
    contentHash: text('content_hash').notNull(),
    sourceScopeKind: sourceScopeKindEnum('source_scope_kind').notNull(),
    sourceScopeKey: text('source_scope_key').notNull(),
    sourceLifecycle: text('source_lifecycle').default('active').notNull(),
    missingSince: timestamp('missing_since', { withTimezone: true }),
    lastImportRunId: uuid('last_import_run_id'),
    lastImportState: text('last_import_state').default('unchanged').notNull(),
    lastChangedAt: timestamp('last_changed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_project_source_strings_file_instance_scope_locale').on(
      table.fileId,
      table.instanceId,
      table.sourceScopeKey,
      table.sourceLocale
    ),
    index('idx_project_source_strings_project_id').on(table.projectId),
    index('idx_project_source_strings_file_id').on(table.fileId),
    index('idx_project_source_strings_scope').on(table.sourceScopeKind, table.sourceScopeKey),
    index('idx_project_source_strings_locale').on(table.sourceLocale),
    index('idx_project_source_strings_lifecycle').on(table.sourceLifecycle),
    index('idx_project_source_strings_last_import_run_id').on(table.lastImportRunId),
    index('idx_project_source_strings_last_import_state').on(table.lastImportState),
    foreignKey({
      name: 'fk_proj_source_strings_last_import_run',
      columns: [table.lastImportRunId],
      foreignColumns: [sourceImportRuns.id],
    }).onDelete('set null'),
  ]
);

export type ProjectSourceString = typeof projectSourceStrings.$inferSelect;
export type NewProjectSourceString = typeof projectSourceStrings.$inferInsert;
