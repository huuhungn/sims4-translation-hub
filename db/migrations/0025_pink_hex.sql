CREATE TABLE IF NOT EXISTS "source_import_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_kind" text NOT NULL,
	"mode" text DEFAULT 'merge_mark_missing' NOT NULL,
	"scope_key" text NOT NULL,
	"project_id" uuid,
	"file_id" uuid,
	"pack" text,
	"locale" text,
	"received_count" integer DEFAULT 0 NOT NULL,
	"processed_count" integer DEFAULT 0 NOT NULL,
	"inserted_count" integer DEFAULT 0 NOT NULL,
	"changed_count" integer DEFAULT 0 NOT NULL,
	"unchanged_count" integer DEFAULT 0 NOT NULL,
	"missing_count" integer DEFAULT 0 NOT NULL,
	"stale_translations_count" integer DEFAULT 0 NOT NULL,
	"orphan_count" integer DEFAULT 0 NOT NULL,
	"pending_vector_refresh" boolean DEFAULT false NOT NULL,
	"summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lot51_string_sources" ADD COLUMN IF NOT EXISTS "source_lifecycle" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "lot51_string_sources" ADD COLUMN IF NOT EXISTS "missing_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "lot51_string_sources" ADD COLUMN IF NOT EXISTS "last_import_run_id" uuid;--> statement-breakpoint
ALTER TABLE "project_source_strings" ADD COLUMN IF NOT EXISTS "source_lifecycle" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_source_strings" ADD COLUMN IF NOT EXISTS "missing_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_source_strings" ADD COLUMN IF NOT EXISTS "last_import_run_id" uuid;--> statement-breakpoint
ALTER TABLE "source_import_runs" DROP CONSTRAINT IF EXISTS "source_import_runs_project_id_projects_id_fk";
ALTER TABLE "source_import_runs" ADD CONSTRAINT "source_import_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "source_import_runs" DROP CONSTRAINT IF EXISTS "source_import_runs_file_id_project_files_id_fk";
ALTER TABLE "source_import_runs" ADD CONSTRAINT "source_import_runs_file_id_project_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."project_files"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_source_import_runs_source_kind" ON "source_import_runs" USING btree ("source_kind");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_source_import_runs_scope_key" ON "source_import_runs" USING btree ("scope_key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_source_import_runs_project_file" ON "source_import_runs" USING btree ("project_id","file_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_source_import_runs_created_at" ON "source_import_runs" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "lot51_string_sources" DROP CONSTRAINT IF EXISTS "lot51_string_sources_last_import_run_id_source_import_runs_id_fk";
ALTER TABLE "lot51_string_sources" ADD CONSTRAINT "lot51_string_sources_last_import_run_id_source_import_runs_id_fk" FOREIGN KEY ("last_import_run_id") REFERENCES "public"."source_import_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_source_strings" DROP CONSTRAINT IF EXISTS "project_source_strings_last_import_run_id_source_import_runs_id_fk";
ALTER TABLE "project_source_strings" ADD CONSTRAINT "project_source_strings_last_import_run_id_source_import_runs_id_fk" FOREIGN KEY ("last_import_run_id") REFERENCES "public"."source_import_runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_lot51_string_sources_lifecycle" ON "lot51_string_sources" USING btree ("source_lifecycle");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_lot51_string_sources_last_import_run_id" ON "lot51_string_sources" USING btree ("last_import_run_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_project_source_strings_lifecycle" ON "project_source_strings" USING btree ("source_lifecycle");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_project_source_strings_last_import_run_id" ON "project_source_strings" USING btree ("last_import_run_id");