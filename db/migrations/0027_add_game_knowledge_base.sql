CREATE TABLE IF NOT EXISTS "game_knowledge_base" (
	"id" serial PRIMARY KEY NOT NULL,
	"source_type" text NOT NULL,
	"source_key" text NOT NULL,
	"pack" text,
	"tuning_type" text,
	"tuning_name" text,
	"tuning_class" text,
	"title" text NOT NULL,
	"summary" text NOT NULL,
	"linked_string_ids" jsonb,
	"linked_strings" jsonb,
	"wiki_categories" jsonb,
	"embedding" vector(4096),
	"embedding_model" text,
	"chunk_index" integer DEFAULT 0 NOT NULL,
	"total_chunks" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lot51_string_sources" DROP CONSTRAINT IF EXISTS "lot51_string_sources_last_import_run_id_source_import_runs_id_fk";
--> statement-breakpoint
ALTER TABLE "project_source_strings" DROP CONSTRAINT IF EXISTS "project_source_strings_last_import_run_id_source_import_runs_id_fk";
--> statement-breakpoint
ALTER TABLE "rag_evaluation_cases" DROP CONSTRAINT IF EXISTS "rag_evaluation_cases_expected_memory_id_semantic_translation_memory_id_fk";
--> statement-breakpoint
ALTER TABLE "lot51_string_sources" DROP CONSTRAINT IF EXISTS "fk_lot51_sources_last_import_run";
--> statement-breakpoint
ALTER TABLE "project_source_strings" DROP CONSTRAINT IF EXISTS "fk_proj_source_strings_last_import_run";
--> statement-breakpoint
ALTER TABLE "rag_evaluation_cases" DROP CONSTRAINT IF EXISTS "fk_rag_eval_cases_expected_memory";
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_gkb_source_key_chunk" ON "game_knowledge_base" USING btree ("source_key","chunk_index");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_gkb_source_type" ON "game_knowledge_base" USING btree ("source_type");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_gkb_pack" ON "game_knowledge_base" USING btree ("pack");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_gkb_tuning_type" ON "game_knowledge_base" USING btree ("tuning_type");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_gkb_tuning_name" ON "game_knowledge_base" USING btree ("tuning_name");--> statement-breakpoint
ALTER TABLE "lot51_string_sources" ADD CONSTRAINT "fk_lot51_sources_last_import_run" FOREIGN KEY ("last_import_run_id") REFERENCES "public"."source_import_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_source_strings" ADD CONSTRAINT "fk_proj_source_strings_last_import_run" FOREIGN KEY ("last_import_run_id") REFERENCES "public"."source_import_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rag_evaluation_cases" ADD CONSTRAINT "fk_rag_eval_cases_expected_memory" FOREIGN KEY ("expected_memory_id") REFERENCES "public"."semantic_translation_memory"("id") ON DELETE set null ON UPDATE no action;
