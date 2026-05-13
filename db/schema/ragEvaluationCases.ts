import {
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uuid,
  foreignKey,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { projects, sourceScopeKindEnum } from './projects';
import { translations } from './translations';
import { semanticTranslationMemory } from './semanticTranslationMemory';

export const ragEvaluationCases = pgTable(
  'rag_evaluation_cases',
  {
    id: serial('id').primaryKey(),
    translationId: integer('translation_id').references(() => translations.id, { onDelete: 'set null' }),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
    instanceId: text('instance_id'),
    sourceId: uuid('source_id'),
    expectedTranslationId: integer('expected_translation_id').references(() => translations.id, { onDelete: 'set null' }),
    expectedMemoryId: integer('expected_memory_id'),
    expectedEvidenceTier: text('expected_evidence_tier').notNull().default('approved_memory'),
    caseType: text('case_type').notNull().default('approved_seed'),
    englishText: text('english_text').notNull(),
    expectedVietnameseText: text('expected_vietnamese_text').notNull(),
    dlcTag: text('dlc_tag'),
    sourceScopeKind: sourceScopeKindEnum('source_scope_kind').notNull().default('pack'),
    sourceScopeKey: text('source_scope_key').notNull().default('BASE_GAME'),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdateFn(() => sql`now()`),
  },
  (table) => [
    index('idx_rag_evaluation_cases_translation_id').on(table.translationId),
    index('idx_rag_evaluation_cases_expected_translation_id').on(table.expectedTranslationId),
    index('idx_rag_evaluation_cases_expected_memory_id').on(table.expectedMemoryId),
    index('idx_rag_evaluation_cases_source_id').on(table.sourceId),
    index('idx_rag_evaluation_cases_instance_id').on(table.instanceId),
    index('idx_rag_evaluation_cases_case_type').on(table.caseType),
    index('idx_rag_evaluation_cases_expected_tier').on(table.expectedEvidenceTier),
    index('idx_rag_evaluation_cases_scope').on(table.sourceScopeKind, table.sourceScopeKey),
    index('idx_rag_evaluation_cases_created_at').on(table.createdAt),
    foreignKey({
      name: 'fk_rag_eval_cases_expected_memory',
      columns: [table.expectedMemoryId],
      foreignColumns: [semanticTranslationMemory.id],
    }).onDelete('set null'),
  ]
);

export type RagEvaluationCase = typeof ragEvaluationCases.$inferSelect;
export type NewRagEvaluationCase = typeof ragEvaluationCases.$inferInsert;
