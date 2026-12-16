-- The three translations trigram indexes that live got from scripts/ops/ensure-workspace-performance.ts and no
-- migration created (audit/database.md M7). Same names and definitions as live, where they all exist and are valid,
-- so this is a no-op there. pg_trgm comes from 0006. IF NOT EXISTS keeps an invalid index as is (W4-03's job).
CREATE INDEX IF NOT EXISTS "idx_translations_string_key_trgm"
  ON "translations" USING gin ("string_key" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_translations_english_text_trgm"
  ON "translations" USING gin ("english_text" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_translations_ai_suggestion_trgm"
  ON "translations" USING gin ("ai_suggestion" gin_trgm_ops);
