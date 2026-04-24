DO $$
BEGIN
  CREATE TYPE project_kind AS ENUM ('vanilla', 'mod');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  CREATE TYPE source_scope_kind AS ENUM ('pack', 'mod_file');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
DO $$
BEGIN
  CREATE TYPE project_source_format AS ENUM ('stbl', 'csv', 'xlsx', 'json', 'package_export');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
ALTER TABLE "projects"
  ADD COLUMN IF NOT EXISTS "kind" project_kind DEFAULT 'vanilla',
  ADD COLUMN IF NOT EXISTS "namespace" text,
  ADD COLUMN IF NOT EXISTS "author" text,
  ADD COLUMN IF NOT EXISTS "upstream_url" text,
  ADD COLUMN IF NOT EXISTS "is_archived" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
UPDATE "projects"
SET "kind" = 'vanilla'
WHERE "kind" IS NULL;
--> statement-breakpoint
ALTER TABLE "projects" ALTER COLUMN "kind" SET NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_projects_mod_namespace" ON "projects" USING btree ("namespace");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_projects_kind" ON "projects" USING btree ("kind");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_projects_archived" ON "projects" USING btree ("is_archived");
--> statement-breakpoint
ALTER TABLE "project_files"
  ADD COLUMN IF NOT EXISTS "source_format" project_source_format DEFAULT 'stbl',
  ADD COLUMN IF NOT EXISTS "source_scope_kind" source_scope_kind DEFAULT 'pack',
  ADD COLUMN IF NOT EXISTS "source_scope_key" text,
  ADD COLUMN IF NOT EXISTS "checksum" text,
  ADD COLUMN IF NOT EXISTS "imported_at" timestamp with time zone;
--> statement-breakpoint
UPDATE "project_files"
SET
  "source_format" = COALESCE("source_format", 'stbl'),
  "source_scope_kind" = COALESCE("source_scope_kind", 'pack'),
  "source_scope_key" = CASE
    WHEN "source_scope_key" IS NOT NULL AND btrim("source_scope_key") <> '' THEN "source_scope_key"
    ELSE CASE
      WHEN "slug" = 'base-game' THEN 'BASE_GAME'
      ELSE upper(replace("slug", '-', '_'))
    END
  END;
--> statement-breakpoint
ALTER TABLE "project_files" ALTER COLUMN "source_format" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "project_files" ALTER COLUMN "source_scope_kind" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "project_files" ALTER COLUMN "source_scope_key" SET NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_project_files_project_scope"
  ON "project_files" USING btree ("project_id","source_scope_kind","source_scope_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_project_files_scope"
  ON "project_files" USING btree ("source_scope_kind","source_scope_key");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "project_source_strings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "project_id" uuid NOT NULL,
  "file_id" uuid NOT NULL,
  "instance_id" text NOT NULL,
  "instance_id_short" text NOT NULL,
  "source_locale" text NOT NULL,
  "text" text NOT NULL,
  "content_hash" text NOT NULL,
  "source_scope_kind" source_scope_kind NOT NULL,
  "source_scope_key" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "project_source_strings"
  ADD CONSTRAINT "project_source_strings_project_id_projects_id_fk"
  FOREIGN KEY ("project_id")
  REFERENCES "public"."projects"("id")
  ON DELETE cascade
  ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "project_source_strings"
  ADD CONSTRAINT "project_source_strings_file_id_project_files_id_fk"
  FOREIGN KEY ("file_id")
  REFERENCES "public"."project_files"("id")
  ON DELETE cascade
  ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_project_source_strings_file_instance_scope_locale"
  ON "project_source_strings" USING btree ("file_id","instance_id","source_scope_key","source_locale");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_project_source_strings_project_id"
  ON "project_source_strings" USING btree ("project_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_project_source_strings_file_id"
  ON "project_source_strings" USING btree ("file_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_project_source_strings_scope"
  ON "project_source_strings" USING btree ("source_scope_kind","source_scope_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_project_source_strings_locale"
  ON "project_source_strings" USING btree ("source_locale");
--> statement-breakpoint
ALTER TABLE "translations"
  ADD COLUMN IF NOT EXISTS "source_scope_kind" source_scope_kind DEFAULT 'pack',
  ADD COLUMN IF NOT EXISTS "source_scope_key" text,
  ADD COLUMN IF NOT EXISTS "source_label" text;
--> statement-breakpoint
UPDATE "translations"
SET
  "source_scope_kind" = COALESCE("source_scope_kind", 'pack'),
  "source_scope_key" = CASE
    WHEN "source_scope_key" IS NOT NULL AND btrim("source_scope_key") <> '' THEN "source_scope_key"
    ELSE COALESCE("dlc_tag", 'BASE_GAME')
  END,
  "source_label" = COALESCE("source_label", COALESCE("dlc_tag", 'BASE_GAME'));
--> statement-breakpoint
ALTER TABLE "translations" ALTER COLUMN "source_scope_kind" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "translations" ALTER COLUMN "source_scope_key" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "translations" ALTER COLUMN "dlc_tag" DROP NOT NULL;
--> statement-breakpoint
DROP INDEX IF EXISTS "uq_translations_instance_dlc_file";
--> statement-breakpoint
DROP INDEX IF EXISTS "idx_translations_instance_status";
--> statement-breakpoint
DROP INDEX IF EXISTS "idx_translations_file_status";
--> statement-breakpoint
DROP INDEX IF EXISTS "idx_translations_file_dlc_tag";
--> statement-breakpoint
DROP INDEX IF EXISTS "idx_translations_instance_dlc_file";
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_translations_instance_scope_file"
  ON "translations" USING btree ("instance_id","source_scope_kind","source_scope_key","file_id");
--> statement-breakpoint
CREATE INDEX "idx_translations_instance_status"
  ON "translations" USING btree ("instance_id","source_scope_kind","source_scope_key","status");
--> statement-breakpoint
CREATE INDEX "idx_translations_file_status"
  ON "translations" USING btree ("file_id","source_scope_kind","source_scope_key","status");
--> statement-breakpoint
CREATE INDEX "idx_translations_source_scope"
  ON "translations" USING btree ("source_scope_kind","source_scope_key");
--> statement-breakpoint
CREATE INDEX "idx_translations_file_source_scope"
  ON "translations" USING btree ("file_id","source_scope_kind","source_scope_key");
--> statement-breakpoint
CREATE INDEX "idx_translations_instance_scope_file"
  ON "translations" USING btree ("instance_id","source_scope_kind","source_scope_key","file_id");
--> statement-breakpoint
ALTER TABLE "semantic_translation_memory"
  ADD COLUMN IF NOT EXISTS "project_id" uuid,
  ADD COLUMN IF NOT EXISTS "file_id" uuid,
  ADD COLUMN IF NOT EXISTS "project_kind" project_kind DEFAULT 'vanilla',
  ADD COLUMN IF NOT EXISTS "source_scope_kind" source_scope_kind DEFAULT 'pack',
  ADD COLUMN IF NOT EXISTS "source_scope_key" text,
  ADD COLUMN IF NOT EXISTS "source_label" text;
--> statement-breakpoint
ALTER TABLE "semantic_translation_memory"
  ADD CONSTRAINT "semantic_translation_memory_project_id_projects_id_fk"
  FOREIGN KEY ("project_id")
  REFERENCES "public"."projects"("id")
  ON DELETE cascade
  ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "semantic_translation_memory"
  ADD CONSTRAINT "semantic_translation_memory_file_id_project_files_id_fk"
  FOREIGN KEY ("file_id")
  REFERENCES "public"."project_files"("id")
  ON DELETE cascade
  ON UPDATE no action;
--> statement-breakpoint
UPDATE "semantic_translation_memory" stm
SET
  "project_id" = t."project_id",
  "file_id" = t."file_id",
  "project_kind" = COALESCE(p."kind", 'vanilla'),
  "source_scope_kind" = COALESCE(t."source_scope_kind", 'pack'),
  "source_scope_key" = COALESCE(t."source_scope_key", COALESCE(t."dlc_tag", 'BASE_GAME')),
  "source_label" = COALESCE(t."source_label", COALESCE(t."dlc_tag", 'BASE_GAME'))
FROM "translations" t
LEFT JOIN "projects" p ON p."id" = t."project_id"
WHERE stm."translation_id" = t."id";
--> statement-breakpoint
UPDATE "semantic_translation_memory"
SET
  "project_kind" = COALESCE("project_kind", 'vanilla'),
  "source_scope_kind" = COALESCE("source_scope_kind", 'pack'),
  "source_scope_key" = COALESCE("source_scope_key", COALESCE("dlc_tag", 'BASE_GAME')),
  "source_label" = COALESCE("source_label", COALESCE("dlc_tag", 'BASE_GAME'));
--> statement-breakpoint
ALTER TABLE "semantic_translation_memory" ALTER COLUMN "project_kind" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "semantic_translation_memory" ALTER COLUMN "source_scope_kind" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "semantic_translation_memory" ALTER COLUMN "source_scope_key" SET NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_semantic_translation_memory_project_id"
  ON "semantic_translation_memory" USING btree ("project_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_semantic_translation_memory_file_id"
  ON "semantic_translation_memory" USING btree ("file_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_semantic_translation_memory_project_kind"
  ON "semantic_translation_memory" USING btree ("project_kind");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_semantic_translation_memory_scope"
  ON "semantic_translation_memory" USING btree ("source_scope_kind","source_scope_key");
