-- W4-03: make the fresh replay and live agree on every object W0-06 and W0-08b recorded
-- (tests/db/fresh-replay-known-gaps.json, audit/database.md "Wave-0 facts"). Every statement is idempotent.
-- No-op on live except the five indexes from applied migrations 0006 and 0020 that live lacks; they are built here
-- with the same names and definitions. Plain CREATE INDEX (no CONCURRENTLY): the migrator runs in one transaction,
-- and live applies it in W4-05 with every writer frozen.

-- 0006 trigram indexes absent on live (live has the other three from 0006).
CREATE INDEX IF NOT EXISTS "idx_glossary_english_term_trgm"
  ON "glossary" USING gin ("english_term" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_glossary_vietnamese_term_trgm"
  ON "glossary" USING gin ("vietnamese_term" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_semantic_translation_memory_english_text_trgm"
  ON "semantic_translation_memory" USING gin ("english_text" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_semantic_translation_memory_vietnamese_text_trgm"
  ON "semantic_translation_memory" USING gin ("vietnamese_text" gin_trgm_ops);
--> statement-breakpoint
-- 0020 partial HNSW index absent on live (dictionary ANN queries scan without it). Same memory cap as 0020.
-- No current query uses it (their ORDER BY adds updated_at); a query that starts using it must SET LOCAL
-- hnsw.ef_search to at least its candidate limit (default 40) or enable hnsw.iterative_scan, or recall drops.
SET maintenance_work_mem = '32MB';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_dictionary_reference_embeddings_qwen3_v8_subvector512_hnsw"
  ON "dictionary_reference_embeddings"
  USING hnsw ((subvector("embedding", 1, 512)::vector(512)) vector_cosine_ops)
  WHERE "embedding_model" = 'qwen3-embedding:8b'
    AND "embedding_input_version" = 'dictionary-embedding-text-hygiene-v8-qwen3-4096';
--> statement-breakpoint
-- Declared in db/schema/semanticTranslationMemory.ts and present on live, but built by no migration.
CREATE INDEX IF NOT EXISTS "idx_semantic_translation_memory_english_text"
  ON "semantic_translation_memory" USING btree ("english_text");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_semantic_translation_memory_vietnamese_text"
  ON "semantic_translation_memory" USING btree ("vietnamese_text");
--> statement-breakpoint
-- 0028/0031 FKs: live has them under the drizzle-kit names (63-byte truncated where Postgres truncates).
-- Rename only where the migration name exists; on live it does not. A DB holding both names keeps the drizzle one.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('translations', 'fk_translations_last_target_import_run',
      'translations_last_target_import_run_id_source_import_runs_id_fk'),
    ('game_knowledge_base', 'fk_gkb_last_import_run',
      'game_knowledge_base_last_import_run_id_source_import_runs_id_fk'),
    ('game_knowledge_source_observations', 'fk_gkso_knowledge_id',
      'game_knowledge_source_observations_knowledge_id_game_knowledge_'),
    ('game_knowledge_source_observations', 'fk_gkso_import_run_id',
      'game_knowledge_source_observations_import_run_id_source_import_')
  ) AS t(table_name, old_name, new_name) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = r.table_name::regclass AND conname = r.old_name) THEN
      CONTINUE;
    ELSIF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = r.table_name::regclass AND conname = r.new_name) THEN
      EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', r.table_name, r.old_name);
    ELSE
      EXECUTE format('ALTER TABLE %I RENAME CONSTRAINT %I TO %I', r.table_name, r.old_name, r.new_name);
    END IF;
  END LOOP;
END $$;
--> statement-breakpoint
-- Redundant auto-named duplicates of fk_dict_ref_embeddings_source / fk_dict_ref_index_failures_source from the
-- inline REFERENCES of 0013/0015; live has only the named FKs.
ALTER TABLE "dictionary_reference_embeddings" DROP CONSTRAINT IF EXISTS "dictionary_reference_embeddings_source_id_fkey";
--> statement-breakpoint
ALTER TABLE "dictionary_reference_index_failures"
  DROP CONSTRAINT IF EXISTS "dictionary_reference_index_failures_source_id_fkey";
--> statement-breakpoint
-- Column defaults as on live and in db/schema (metadata only, no row rewrite).
ALTER TABLE "translations" ALTER COLUMN "source_scope_key" SET DEFAULT 'BASE_GAME';
--> statement-breakpoint
ALTER TABLE "semantic_translation_memory" ALTER COLUMN "source_scope_key" SET DEFAULT 'BASE_GAME';
--> statement-breakpoint
ALTER TABLE "translations" ALTER COLUMN "dlc_tag" DROP DEFAULT;
