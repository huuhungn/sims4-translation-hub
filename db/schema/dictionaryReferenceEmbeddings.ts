import {
  foreignKey,
  index,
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
import { vector4096 } from './vectorType';

export const dictionaryReferenceEmbeddings = pgTable(
  'dictionary_reference_embeddings',
  {
    id: serial('id').primaryKey(),
    sourceId: uuid('source_id').notNull(),
    instanceId: text('instance_id').notNull(),
    instanceIdShort: text('instance_id_short').notNull(),
    pack: text('pack').notNull(),
    locale: text('locale').notNull(),
    text: text('text').notNull(),
    embedding: vector4096('embedding'),
    embeddingModel: text('embedding_model').notNull(),
    embeddingInputVersion: text('embedding_input_version'),
    embeddingText: text('embedding_text'),
    embeddingTextHash: text('embedding_text_hash'),
    sanitizerWarnings: jsonb('sanitizer_warnings').$type<string[]>().default([]).notNull(),
    sourceHash: text('source_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull()
      .$onUpdateFn(() => sql`now()`),
  },
  (table) => [
    foreignKey({
      name: 'fk_dict_ref_embeddings_source',
      columns: [table.sourceId],
      foreignColumns: [lot51StringSources.id],
    }).onDelete('cascade'),
    uniqueIndex('uq_dictionary_reference_embedding_source_model').on(table.sourceId, table.embeddingModel),
    index('idx_dictionary_reference_embeddings_source_id').on(table.sourceId),
    index('idx_dictionary_reference_embeddings_instance').on(table.instanceId),
    index('idx_dictionary_reference_embeddings_pack_locale').on(table.pack, table.locale),
    index('idx_dictionary_reference_embeddings_locale').on(table.locale),
    index('idx_dictionary_reference_embeddings_source_hash').on(table.sourceHash),
    index('idx_dictionary_reference_embeddings_input_version').on(table.embeddingInputVersion),
    index('idx_dictionary_reference_embeddings_model_version').on(table.embeddingModel, table.embeddingInputVersion),
    index('idx_dictionary_reference_embeddings_text_hash').on(table.embeddingTextHash),
    // Partial expression HNSW index from 0020: same expression, operator class and WHERE as live.
    index('idx_dictionary_reference_embeddings_qwen3_v8_subvector512_hnsw')
      .using('hnsw', sql`(subvector(${table.embedding}, 1, 512)::vector(512)) vector_cosine_ops`)
      .where(
        sql`"embedding_model" = 'qwen3-embedding:8b' AND "embedding_input_version" = 'dictionary-embedding-text-hygiene-v8-qwen3-4096'`
      ),
  ]
);

export type DictionaryReferenceEmbedding = typeof dictionaryReferenceEmbeddings.$inferSelect;
export type NewDictionaryReferenceEmbedding = typeof dictionaryReferenceEmbeddings.$inferInsert;
