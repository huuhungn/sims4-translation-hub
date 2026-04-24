CREATE TABLE "audit_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" integer,
	"details" jsonb,
	"performed_by" text DEFAULT 'system' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dlc_catalog" (
	"id" serial PRIMARY KEY NOT NULL,
	"tag" text NOT NULL,
	"display_name" text NOT NULL,
	"pack_type" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "evaluation_jobs" (
	"id" serial PRIMARY KEY NOT NULL,
	"instance_id" text NOT NULL,
	"batch_id" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"result" jsonb,
	"error" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "glossary" (
	"id" serial PRIMARY KEY NOT NULL,
	"project_id" uuid NOT NULL,
	"english_term" text NOT NULL,
	"vietnamese_term" text NOT NULL,
	"rules_context" text,
	"is_locked" boolean DEFAULT true NOT NULL,
	"created_by" text DEFAULT 'system' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lot51_string_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"instance_id" text NOT NULL,
	"instance_id_short" text NOT NULL,
	"value" text NOT NULL,
	"pack" text NOT NULL,
	"lang" text NOT NULL,
	"source_hash" text NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_sync_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lot51_sync_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"trigger_mode" text NOT NULL,
	"shard_mode" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"total_shards" integer DEFAULT 0 NOT NULL,
	"queued_jobs" integer DEFAULT 0 NOT NULL,
	"completed_jobs" integer DEFAULT 0 NOT NULL,
	"failed_jobs" integer DEFAULT 0 NOT NULL,
	"inserted_count" integer DEFAULT 0 NOT NULL,
	"updated_count" integer DEFAULT 0 NOT NULL,
	"projected_count" integer DEFAULT 0 NOT NULL,
	"skipped_count" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"metadata" jsonb,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"title" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"source_locale" varchar(10) DEFAULT 'en' NOT NULL,
	"target_locale" varchar(10) DEFAULT 'vi' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "prompt_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"model_name" varchar(255) NOT NULL,
	"evaluation_prompt" text NOT NULL,
	"fallback_prompt" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "prompt_templates_model_name_unique" UNIQUE("model_name")
);
--> statement-breakpoint
CREATE TABLE "semantic_translation_memory" (
	"id" serial PRIMARY KEY NOT NULL,
	"translation_id" integer NOT NULL,
	"instance_id" text NOT NULL,
	"english_text" text NOT NULL,
	"vietnamese_text" text NOT NULL,
	"dlc_tag" text,
	"category_tag" text,
	"embedding" vector(1024),
	"embedding_model" text NOT NULL,
	"source_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "translation_context_rules" (
	"id" serial PRIMARY KEY NOT NULL,
	"rule_type" text NOT NULL,
	"pattern" text NOT NULL,
	"dlc_tag" text,
	"category_tag" text,
	"priority" integer DEFAULT 100 NOT NULL,
	"provenance" text DEFAULT 'manual' NOT NULL,
	"source_label" text,
	"notes" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "translation_contexts" (
	"id" serial PRIMARY KEY NOT NULL,
	"instance_id" text NOT NULL,
	"english_text" text NOT NULL,
	"embedding" vector(1024),
	"metadata" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "translation_memory" (
	"id" serial PRIMARY KEY NOT NULL,
	"english_term" text NOT NULL,
	"vietnamese_term" text NOT NULL,
	"category" text DEFAULT 'general' NOT NULL,
	"is_approved" boolean DEFAULT false NOT NULL,
	"usage_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "translation_versions" (
	"id" serial PRIMARY KEY NOT NULL,
	"translation_id" integer NOT NULL,
	"version" integer NOT NULL,
	"vietnamese_text" text NOT NULL,
	"edited_by" text NOT NULL,
	"edit_source" text DEFAULT 'manual' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "translations" (
	"id" serial PRIMARY KEY NOT NULL,
	"instance_id" text NOT NULL,
	"project_id" uuid,
	"file_id" uuid,
	"dlc_tag" text,
	"category_tag" text,
	"string_key" text,
	"english_text" text NOT NULL,
	"vietnamese_text" text NOT NULL,
	"ai_suggestion" text,
	"ai_suggested_at" timestamp with time zone,
	"candidates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"candidate_scores" jsonb,
	"original_row" integer,
	"status" text DEFAULT 'pending' NOT NULL,
	"confidence_score" integer,
	"evaluation_reason" text,
	"evaluated_at" timestamp with time zone,
	"version" integer DEFAULT 1 NOT NULL,
	"last_edited_by" text DEFAULT 'system' NOT NULL,
	"last_edited_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "glossary" ADD CONSTRAINT "glossary_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lot51_string_sources" ADD CONSTRAINT "lot51_string_sources_last_sync_run_id_lot51_sync_runs_id_fk" FOREIGN KEY ("last_sync_run_id") REFERENCES "public"."lot51_sync_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_files" ADD CONSTRAINT "project_files_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "semantic_translation_memory" ADD CONSTRAINT "semantic_translation_memory_translation_id_translations_id_fk" FOREIGN KEY ("translation_id") REFERENCES "public"."translations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "translation_versions" ADD CONSTRAINT "translation_versions_translation_id_translations_id_fk" FOREIGN KEY ("translation_id") REFERENCES "public"."translations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "translations" ADD CONSTRAINT "translations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "translations" ADD CONSTRAINT "translations_file_id_project_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."project_files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_audit_entity" ON "audit_log" USING btree ("entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "idx_audit_action" ON "audit_log" USING btree ("action");--> statement-breakpoint
CREATE INDEX "idx_audit_created_at" ON "audit_log" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_dlc_catalog_tag" ON "dlc_catalog" USING btree ("tag");--> statement-breakpoint
CREATE INDEX "idx_jobs_batch_id" ON "evaluation_jobs" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "idx_jobs_status" ON "evaluation_jobs" USING btree ("status");--> statement-breakpoint
CREATE INDEX "idx_jobs_instance_id" ON "evaluation_jobs" USING btree ("instance_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_glossary_project_english" ON "glossary" USING btree ("project_id","english_term");--> statement-breakpoint
CREATE INDEX "idx_glossary_project_id" ON "glossary" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "idx_glossary_english_term" ON "glossary" USING btree ("english_term");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_lot51_string_sources_instance_pack_lang" ON "lot51_string_sources" USING btree ("instance_id","pack","lang");--> statement-breakpoint
CREATE INDEX "idx_lot51_string_sources_lang_pack" ON "lot51_string_sources" USING btree ("lang","pack");--> statement-breakpoint
CREATE INDEX "idx_lot51_string_sources_instance_id_short" ON "lot51_string_sources" USING btree ("instance_id_short");--> statement-breakpoint
CREATE INDEX "idx_lot51_string_sources_last_sync_run_id" ON "lot51_string_sources" USING btree ("last_sync_run_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_project_files_project_slug" ON "project_files" USING btree ("project_id","slug");--> statement-breakpoint
CREATE INDEX "idx_project_files_project_id" ON "project_files" USING btree ("project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_projects_key" ON "projects" USING btree ("key");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_semantic_translation_memory_translation_id" ON "semantic_translation_memory" USING btree ("translation_id");--> statement-breakpoint
CREATE INDEX "idx_semantic_translation_memory_dlc_tag" ON "semantic_translation_memory" USING btree ("dlc_tag");--> statement-breakpoint
CREATE INDEX "idx_semantic_translation_memory_instance_id" ON "semantic_translation_memory" USING btree ("instance_id");--> statement-breakpoint
CREATE INDEX "idx_translation_context_rules_type_priority" ON "translation_context_rules" USING btree ("rule_type","priority");--> statement-breakpoint
CREATE INDEX "idx_translation_context_rules_active" ON "translation_context_rules" USING btree ("is_active");--> statement-breakpoint
CREATE INDEX "idx_translation_context_rules_dlc_tag" ON "translation_context_rules" USING btree ("dlc_tag");--> statement-breakpoint
CREATE INDEX "idx_contexts_instance_id" ON "translation_contexts" USING btree ("instance_id");--> statement-breakpoint
CREATE INDEX "idx_memory_category" ON "translation_memory" USING btree ("category");--> statement-breakpoint
CREATE INDEX "idx_memory_english_term" ON "translation_memory" USING btree ("english_term");--> statement-breakpoint
CREATE UNIQUE INDEX "idx_memory_unique_pair" ON "translation_memory" USING btree ("english_term","vietnamese_term");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_translation_versions_translation_version" ON "translation_versions" USING btree ("translation_id","version");--> statement-breakpoint
CREATE INDEX "idx_translation_versions_translation_id" ON "translation_versions" USING btree ("translation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_translations_instance_file" ON "translations" USING btree ("instance_id","file_id");--> statement-breakpoint
CREATE INDEX "idx_translations_instance_id" ON "translations" USING btree ("instance_id");--> statement-breakpoint
CREATE INDEX "idx_translations_status" ON "translations" USING btree ("status");--> statement-breakpoint
CREATE INDEX "idx_translations_instance_status" ON "translations" USING btree ("instance_id","status");--> statement-breakpoint
CREATE INDEX "idx_translations_file_status" ON "translations" USING btree ("file_id","status");--> statement-breakpoint
CREATE INDEX "idx_translations_dlc_tag" ON "translations" USING btree ("dlc_tag");--> statement-breakpoint
CREATE INDEX "idx_translations_category_tag" ON "translations" USING btree ("category_tag");--> statement-breakpoint
CREATE INDEX "idx_translations_file_dlc_tag" ON "translations" USING btree ("file_id","dlc_tag");--> statement-breakpoint
CREATE INDEX "idx_translations_instance_file" ON "translations" USING btree ("instance_id","file_id");