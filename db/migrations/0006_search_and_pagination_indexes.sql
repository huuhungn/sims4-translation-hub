CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_lot51_string_sources_pack_lang_instance"
  ON "lot51_string_sources" USING btree ("pack", "lang", "instance_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_lot51_string_sources_lang_pack_instance"
  ON "lot51_string_sources" USING btree ("lang", "pack", "instance_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_translations_file_locale_status_id"
  ON "translations" USING btree ("file_id", "target_locale", "status", "id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_glossary_vietnamese_term"
  ON "glossary" USING btree ("vietnamese_term");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_lot51_string_sources_value_trgm"
  ON "lot51_string_sources" USING gin ("value" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_lot51_string_sources_instance_id_trgm"
  ON "lot51_string_sources" USING gin ("instance_id" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_translations_vietnamese_text_trgm"
  ON "translations" USING gin ("vietnamese_text" gin_trgm_ops);
--> statement-breakpoint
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
