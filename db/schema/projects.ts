import {
  pgTable,
  uuid,
  text,
  varchar,
  timestamp,
  uniqueIndex,
  index,
  boolean,
  pgEnum,
} from 'drizzle-orm/pg-core';

export const projectKindEnum = pgEnum('project_kind', ['vanilla', 'mod']);
export const sourceScopeKindEnum = pgEnum('source_scope_kind', ['pack', 'mod_file']);
export const projectSourceFormatEnum = pgEnum('project_source_format', [
  'stbl',
  'csv',
  'xlsx',
  'json',
  'package_export',
]);

export const projects = pgTable(
  'projects',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    key: text('key').notNull(),
    name: text('name').notNull(),
    kind: projectKindEnum('kind').notNull().default('vanilla'),
    namespace: text('namespace'),
    author: text('author'),
    upstreamUrl: text('upstream_url'),
    isArchived: boolean('is_archived').notNull().default(false),
    description: text('description'),
    sourceLocale: varchar('source_locale', { length: 10 }).notNull().default('en'),
    targetLocale: varchar('target_locale', { length: 10 }).notNull().default('vi'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_projects_key').on(table.key),
    uniqueIndex('uq_projects_mod_namespace').on(table.namespace),
    index('idx_projects_kind').on(table.kind),
    index('idx_projects_archived').on(table.isArchived),
  ]
);

export const projectFiles = pgTable(
  'project_files',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
    slug: text('slug').notNull(),
    title: text('title').notNull(),
    sourceFormat: projectSourceFormatEnum('source_format').notNull().default('stbl'),
    sourceScopeKind: sourceScopeKindEnum('source_scope_kind').notNull().default('pack'),
    sourceScopeKey: text('source_scope_key').notNull(),
    checksum: text('checksum'),
    importedAt: timestamp('imported_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_project_files_project_slug').on(table.projectId, table.slug),
    uniqueIndex('uq_project_files_project_scope').on(
      table.projectId,
      table.sourceScopeKind,
      table.sourceScopeKey
    ),
    index('idx_project_files_project_id').on(table.projectId),
    index('idx_project_files_scope').on(table.sourceScopeKind, table.sourceScopeKey),
  ]
);

export type Project = typeof projects.$inferSelect;
export type NewProject = typeof projects.$inferInsert;
export type ProjectFile = typeof projectFiles.$inferSelect;
export type NewProjectFile = typeof projectFiles.$inferInsert;
