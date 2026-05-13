CREATE TABLE IF NOT EXISTS "rag_evaluation_cases" (
	"id" serial PRIMARY KEY NOT NULL,
	"translation_id" integer,
	"project_id" uuid,
	"instance_id" text,
	"source_id" uuid,
	"expected_translation_id" integer,
	"expected_memory_id" integer,
	"expected_evidence_tier" text DEFAULT 'approved_memory' NOT NULL,
	"case_type" text DEFAULT 'approved_seed' NOT NULL,
	"english_text" text NOT NULL,
	"expected_vietnamese_text" text NOT NULL,
	"dlc_tag" text,
	"source_scope_kind" "source_scope_kind" DEFAULT 'pack' NOT NULL,
	"source_scope_key" text DEFAULT 'BASE_GAME' NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "rag_evaluation_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"retrieval_version" text NOT NULL,
	"model_name" text,
	"embedding_model" text,
	"requested_limit" integer DEFAULT 0 NOT NULL,
	"evaluated_cases" integer DEFAULT 0 NOT NULL,
	"seeded_cases" integer DEFAULT 0 NOT NULL,
	"persisted_traces" integer DEFAULT 0 NOT NULL,
	"metrics" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"samples" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "rag_retrieval_traces" (
	"id" serial PRIMARY KEY NOT NULL,
	"action" text NOT NULL,
	"translation_id" integer,
	"retrieval_version" text NOT NULL,
	"model_name" text,
	"embedding_model" text,
	"query_hash" text NOT NULL,
	"selected_evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"rerank_result" jsonb,
	"latency_ms" integer DEFAULT 0 NOT NULL,
	"warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "dictionary_reference_embeddings" DROP CONSTRAINT IF EXISTS "dictionary_reference_embeddings_source_id_lot51_string_sources_id_fk";
--> statement-breakpoint
ALTER TABLE "dictionary_reference_index_failures" DROP CONSTRAINT IF EXISTS "dictionary_reference_index_failures_source_id_lot51_string_sources_id_fk";
--> statement-breakpoint
ALTER TABLE "rag_evaluation_cases" DROP CONSTRAINT IF EXISTS "rag_evaluation_cases_translation_id_translations_id_fk";
ALTER TABLE "rag_evaluation_cases" ADD CONSTRAINT "rag_evaluation_cases_translation_id_translations_id_fk" FOREIGN KEY ("translation_id") REFERENCES "public"."translations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rag_evaluation_cases" DROP CONSTRAINT IF EXISTS "rag_evaluation_cases_project_id_projects_id_fk";
ALTER TABLE "rag_evaluation_cases" ADD CONSTRAINT "rag_evaluation_cases_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rag_evaluation_cases" DROP CONSTRAINT IF EXISTS "rag_evaluation_cases_expected_translation_id_translations_id_fk";
ALTER TABLE "rag_evaluation_cases" ADD CONSTRAINT "rag_evaluation_cases_expected_translation_id_translations_id_fk" FOREIGN KEY ("expected_translation_id") REFERENCES "public"."translations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rag_evaluation_cases" DROP CONSTRAINT IF EXISTS "rag_evaluation_cases_expected_memory_id_semantic_translation_memory_id_fk";
ALTER TABLE "rag_evaluation_cases" ADD CONSTRAINT "rag_evaluation_cases_expected_memory_id_semantic_translation_memory_id_fk" FOREIGN KEY ("expected_memory_id") REFERENCES "public"."semantic_translation_memory"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rag_retrieval_traces" DROP CONSTRAINT IF EXISTS "rag_retrieval_traces_translation_id_translations_id_fk";
ALTER TABLE "rag_retrieval_traces" ADD CONSTRAINT "rag_retrieval_traces_translation_id_translations_id_fk" FOREIGN KEY ("translation_id") REFERENCES "public"."translations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_rag_evaluation_cases_translation_id" ON "rag_evaluation_cases" USING btree ("translation_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_rag_evaluation_cases_expected_translation_id" ON "rag_evaluation_cases" USING btree ("expected_translation_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_rag_evaluation_cases_expected_memory_id" ON "rag_evaluation_cases" USING btree ("expected_memory_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_rag_evaluation_cases_source_id" ON "rag_evaluation_cases" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_rag_evaluation_cases_instance_id" ON "rag_evaluation_cases" USING btree ("instance_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_rag_evaluation_cases_case_type" ON "rag_evaluation_cases" USING btree ("case_type");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_rag_evaluation_cases_expected_tier" ON "rag_evaluation_cases" USING btree ("expected_evidence_tier");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_rag_evaluation_cases_scope" ON "rag_evaluation_cases" USING btree ("source_scope_kind","source_scope_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_rag_evaluation_cases_created_at" ON "rag_evaluation_cases" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_rag_evaluation_runs_version" ON "rag_evaluation_runs" USING btree ("retrieval_version");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_rag_evaluation_runs_created_at" ON "rag_evaluation_runs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_rag_retrieval_traces_translation_id" ON "rag_retrieval_traces" USING btree ("translation_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_rag_retrieval_traces_action" ON "rag_retrieval_traces" USING btree ("action");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_rag_retrieval_traces_version" ON "rag_retrieval_traces" USING btree ("retrieval_version");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_rag_retrieval_traces_created_at" ON "rag_retrieval_traces" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "dictionary_reference_embeddings" DROP CONSTRAINT IF EXISTS "fk_dict_ref_embeddings_source";
ALTER TABLE "dictionary_reference_embeddings" ADD CONSTRAINT "fk_dict_ref_embeddings_source" FOREIGN KEY ("source_id") REFERENCES "public"."lot51_string_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dictionary_reference_index_failures" DROP CONSTRAINT IF EXISTS "fk_dict_ref_index_failures_source";
ALTER TABLE "dictionary_reference_index_failures" ADD CONSTRAINT "fk_dict_ref_index_failures_source" FOREIGN KEY ("source_id") REFERENCES "public"."lot51_string_sources"("id") ON DELETE cascade ON UPDATE no action;