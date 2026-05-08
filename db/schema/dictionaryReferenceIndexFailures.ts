import {
  boolean,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { lot51StringSources } from './lot51StringSources';

export const dictionaryReferenceIndexFailures = pgTable(
  'dictionary_reference_index_failures',
  {
    id: serial('id').primaryKey(),
    runId: text('run_id').notNull(),
    sourceId: uuid('source_id').notNull(),
    sourceHash: text('source_hash').notNull(),
    instanceId: text('instance_id').notNull(),
    instanceIdShort: text('instance_id_short').notNull(),
    pack: text('pack').notNull(),
    locale: text('locale').notNull(),
    embeddingModel: text('embedding_model').notNull(),
    embeddingInputVersion: text('embedding_input_version'),
    sourceTextPreview: text('source_text_preview'),
    embeddingTextPreview: text('embedding_text_preview'),
    sanitizerWarnings: jsonb('sanitizer_warnings').$type<string[]>().default([]).notNull(),
    errorCode: text('error_code').notNull(),
    errorMessage: text('error_message').notNull(),
    retryable: boolean('retryable').notNull().default(true),
    attempts: integer('attempts').notNull().default(1),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).defaultNow().notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdateFn(() => sql`now()`),
  },
  (table) => [
    foreignKey({
      name: 'fk_dict_ref_index_failures_source',
      columns: [table.sourceId],
      foreignColumns: [lot51StringSources.id],
    }).onDelete('cascade'),
    uniqueIndex('uq_dictionary_reference_index_failures_source_model_hash').on(
      table.sourceId,
      table.embeddingModel,
      table.sourceHash
    ),
    index('idx_dictionary_reference_index_failures_run_id').on(table.runId),
    index('idx_dictionary_reference_index_failures_source_id').on(table.sourceId),
    index('idx_dictionary_reference_index_failures_locale_pack').on(table.locale, table.pack),
    index('idx_dictionary_reference_index_failures_input_version').on(table.embeddingInputVersion),
    index('idx_dictionary_reference_index_failures_retryable').on(table.retryable),
    index('idx_dictionary_reference_index_failures_last_seen_at').on(table.lastSeenAt),
  ]
);

export type DictionaryReferenceIndexFailure = typeof dictionaryReferenceIndexFailures.$inferSelect;
export type NewDictionaryReferenceIndexFailure = typeof dictionaryReferenceIndexFailures.$inferInsert;
