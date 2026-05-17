ALTER TABLE "source_import_runs"
  ALTER COLUMN "mode" SET DEFAULT 'merge';

ALTER TABLE "lot51_string_sources"
  ADD COLUMN IF NOT EXISTS "last_import_state" text NOT NULL DEFAULT 'unchanged',
  ADD COLUMN IF NOT EXISTS "last_changed_at" timestamp with time zone;

ALTER TABLE "project_source_strings"
  ADD COLUMN IF NOT EXISTS "last_import_state" text NOT NULL DEFAULT 'unchanged',
  ADD COLUMN IF NOT EXISTS "last_changed_at" timestamp with time zone;

ALTER TABLE "translations"
  ADD COLUMN IF NOT EXISTS "last_target_import_run_id" uuid,
  ADD COLUMN IF NOT EXISTS "last_target_import_state" text,
  ADD COLUMN IF NOT EXISTS "last_target_imported_at" timestamp with time zone;

ALTER TABLE "game_knowledge_base"
  ADD COLUMN IF NOT EXISTS "content_hash" text,
  ADD COLUMN IF NOT EXISTS "knowledge_lifecycle" text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS "last_import_run_id" uuid,
  ADD COLUMN IF NOT EXISTS "last_import_state" text NOT NULL DEFAULT 'unchanged',
  ADD COLUMN IF NOT EXISTS "missing_since" timestamp with time zone;

CREATE INDEX IF NOT EXISTS "idx_lot51_string_sources_last_import_state"
  ON "lot51_string_sources" ("last_import_state");
CREATE INDEX IF NOT EXISTS "idx_project_source_strings_last_import_state"
  ON "project_source_strings" ("last_import_state");
CREATE INDEX IF NOT EXISTS "idx_translations_last_target_import_run_id"
  ON "translations" ("last_target_import_run_id");
CREATE INDEX IF NOT EXISTS "idx_translations_last_target_import_state"
  ON "translations" ("last_target_import_state");
CREATE INDEX IF NOT EXISTS "idx_gkb_knowledge_lifecycle"
  ON "game_knowledge_base" ("knowledge_lifecycle");
CREATE INDEX IF NOT EXISTS "idx_gkb_last_import_run_id"
  ON "game_knowledge_base" ("last_import_run_id");
CREATE INDEX IF NOT EXISTS "idx_gkb_last_import_state"
  ON "game_knowledge_base" ("last_import_state");

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_translations_last_target_import_run'
  ) THEN
    ALTER TABLE "translations"
      ADD CONSTRAINT "fk_translations_last_target_import_run"
      FOREIGN KEY ("last_target_import_run_id")
      REFERENCES "source_import_runs"("id")
      ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_gkb_last_import_run'
  ) THEN
    ALTER TABLE "game_knowledge_base"
      ADD CONSTRAINT "fk_gkb_last_import_run"
      FOREIGN KEY ("last_import_run_id")
      REFERENCES "source_import_runs"("id")
      ON DELETE SET NULL;
  END IF;
END $$;
