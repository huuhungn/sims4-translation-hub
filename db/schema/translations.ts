import {
  pgTable,
  serial,
  text,
  integer,
  timestamp,
  index,
  uniqueIndex,
  uuid,
  jsonb,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { lot51StringSources } from './lot51StringSources';
import { projects, projectFiles, sourceScopeKindEnum } from './projects';
import { sourceImportRuns } from './sourceImportRuns';
import type { CandidateScore, TranslationStatus } from '@/types';

/**
 * Core translations table.
 *
 * Batch 1 keeps projectId/fileId nullable while migration backfills existing rows.
 * A later migration can harden these to NOT NULL once downstream APIs are fully updated.
 */
export const translations = pgTable(
  'translations',
  {
    id: serial('id').primaryKey(),

    /** Absolute key for STBL export generation */
    instanceId: text('instance_id').notNull(),

    /** Canonical English source row in lot51_string_sources. */
    sourceId: uuid('source_id').references(() => lot51StringSources.id),
    entryKey: text('entry_key'),
    entryPack: text('entry_pack'),
    targetLocale: text('target_locale').notNull().default('Vietnamese'),
    sourceContentHashAtLastEdit: text('source_content_hash_at_last_edit'),
    sourceTextAtLastReview: text('source_text_at_last_review'),

    /** Workspace grouping */
    projectId: uuid('project_id').references(() => projects.id),
    fileId: uuid('file_id').references(() => projectFiles.id),
    dlcTag: text('dlc_tag'),
    sourceScopeKind: sourceScopeKindEnum('source_scope_kind').notNull().default('pack'),
    sourceScopeKey: text('source_scope_key').notNull().default('BASE_GAME'),
    sourceLabel: text('source_label'),
    categoryTag: text('category_tag'),
    stringKey: text('string_key'),

    /** Original English source text */
    englishText: text('english_text').notNull(),

    /** Current editable Vietnamese text */
    vietnameseText: text('vietnamese_text').notNull(),

    /** AI proposed text preserved for audit/comparison */
    aiSuggestion: text('ai_suggestion'),
    aiSuggestedAt: timestamp('ai_suggested_at', { withTimezone: true }),

    /** Uploaded raw candidate strings awaiting manual AI evaluation trigger */
    candidates: jsonb('candidates').$type<string[]>().notNull().default(sql`'[]'::jsonb`),

    /** Ranked scored candidate metadata written later by the worker */
    candidateScores: jsonb('candidate_scores').$type<CandidateScore[] | null>(),

    /** Row number from the original import file (for traceability) */
    originalRow: integer('original_row'),

    /** Current lifecycle status */
    status: text('status').$type<TranslationStatus>().default('pending').notNull(),

    /** AI confidence score (1-10), null if not yet evaluated */
    confidenceScore: integer('confidence_score'),

    /** AI reasoning for its decision */
    evaluationReason: text('evaluation_reason'),

    /** When AI evaluation was performed */
    evaluatedAt: timestamp('evaluated_at', { withTimezone: true }),

    /** Lightweight version tracking on main row */
    version: integer('version').notNull().default(1),
    lastEditedBy: text('last_edited_by').notNull().default('system'),
    lastEditedAt: timestamp('last_edited_at', { withTimezone: true }),
    lastTargetImportRunId: uuid('last_target_import_run_id').references(() => sourceImportRuns.id, {
      onDelete: 'set null',
    }),
    lastTargetImportState: text('last_target_import_state'),
    lastTargetImportedAt: timestamp('last_target_imported_at', { withTimezone: true }),

    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_translations_instance_scope_file').on(
      table.instanceId,
      table.sourceScopeKind,
      table.sourceScopeKey,
      table.fileId
    ),
    uniqueIndex('uq_translations_source_file_locale').on(
      table.sourceId,
      table.fileId,
      table.targetLocale
    ),
    index('idx_translations_source_id').on(table.sourceId),
    index('idx_translations_file_locale_status_id').on(table.fileId, table.targetLocale, table.status, table.id),
    index('idx_translations_entry_key_pack').on(table.entryKey, table.entryPack),
    index('idx_translations_target_locale').on(table.targetLocale),
    // Critical export key index must remain stable.
    index('idx_translations_instance_id').on(table.instanceId),
    index('idx_translations_status').on(table.status),
    index('idx_translations_instance_status').on(
      table.instanceId,
      table.sourceScopeKind,
      table.sourceScopeKey,
      table.status
    ),
    index('idx_translations_file_status').on(
      table.fileId,
      table.sourceScopeKind,
      table.sourceScopeKey,
      table.status
    ),
    index('idx_translations_dlc_tag').on(table.dlcTag),
    index('idx_translations_source_scope').on(table.sourceScopeKind, table.sourceScopeKey),
    index('idx_translations_category_tag').on(table.categoryTag),
    index('idx_translations_file_source_scope').on(table.fileId, table.sourceScopeKind, table.sourceScopeKey),
    index('idx_translations_last_target_import_run_id').on(table.lastTargetImportRunId),
    index('idx_translations_last_target_import_state').on(table.lastTargetImportState),
    index('idx_translations_instance_scope_file').on(
      table.instanceId,
      table.sourceScopeKind,
      table.sourceScopeKey,
      table.fileId
    ),
    index('idx_translations_vietnamese_text_trgm').using('gin', table.vietnameseText.op('gin_trgm_ops')),
    index('idx_translations_string_key_trgm').using('gin', table.stringKey.op('gin_trgm_ops')),
    index('idx_translations_english_text_trgm').using('gin', table.englishText.op('gin_trgm_ops')),
    index('idx_translations_ai_suggestion_trgm').using('gin', table.aiSuggestion.op('gin_trgm_ops')),
  ]
);

export type Translation = typeof translations.$inferSelect;
export type NewTranslation = typeof translations.$inferInsert;
