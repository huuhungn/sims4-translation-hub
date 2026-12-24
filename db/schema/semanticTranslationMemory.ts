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
import { translations } from './translations';
import { vector4096 } from './vectorType';
import { projects, projectFiles, projectKindEnum, sourceScopeKindEnum } from './projects';

export const semanticTranslationMemory = pgTable(
  'semantic_translation_memory',
  {
    id: serial('id').primaryKey(),
    translationId: integer('translation_id')
      .notNull()
      .references(() => translations.id, { onDelete: 'cascade' }),
    instanceId: text('instance_id').notNull(),
    englishText: text('english_text').notNull(),
    vietnameseText: text('vietnamese_text').notNull(),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id').references(() => projectFiles.id, { onDelete: 'cascade' }),
    projectKind: projectKindEnum('project_kind').notNull().default('vanilla'),
    dlcTag: text('dlc_tag'),
    sourceScopeKind: sourceScopeKindEnum('source_scope_kind').notNull().default('pack'),
    sourceScopeKey: text('source_scope_key').notNull().default('BASE_GAME'),
    sourceLabel: text('source_label'),
    categoryTag: text('category_tag'),
    embedding: vector4096('embedding'),
    embeddingModel: text('embedding_model').notNull(),
    sourceHash: text('source_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdateFn(() => sql`now()`),
  },
  (table) => [
    uniqueIndex('uq_semantic_translation_memory_translation_id').on(table.translationId),
    index('idx_semantic_translation_memory_dlc_tag').on(table.dlcTag),
    index('idx_semantic_translation_memory_instance_id').on(table.instanceId),
    index('idx_semantic_translation_memory_english_text').on(table.englishText),
    index('idx_semantic_translation_memory_vietnamese_text').on(table.vietnameseText),
    index('idx_semantic_translation_memory_project_id').on(table.projectId),
    index('idx_semantic_translation_memory_file_id').on(table.fileId),
    index('idx_semantic_translation_memory_project_kind').on(table.projectKind),
    index('idx_semantic_translation_memory_scope').on(table.sourceScopeKind, table.sourceScopeKey),
    index('idx_semantic_translation_memory_english_text_trgm').using('gin', table.englishText.op('gin_trgm_ops')),
    index('idx_semantic_translation_memory_vietnamese_text_trgm').using('gin', table.vietnameseText.op('gin_trgm_ops')),
  ]
);

export type SemanticTranslationMemoryEntry = typeof semanticTranslationMemory.$inferSelect;
export type NewSemanticTranslationMemoryEntry = typeof semanticTranslationMemory.$inferInsert;
