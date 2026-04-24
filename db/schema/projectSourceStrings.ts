import { index, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { projectFiles, projects, sourceScopeKindEnum } from './projects';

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
  ]
);

export type ProjectSourceString = typeof projectSourceStrings.$inferSelect;
export type NewProjectSourceString = typeof projectSourceStrings.$inferInsert;
