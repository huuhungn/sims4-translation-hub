ALTER TABLE "translation_suggestions"
  ADD COLUMN IF NOT EXISTS "status" text NOT NULL DEFAULT 'ready',
  ADD COLUMN IF NOT EXISTS "error_message" text,
  ADD COLUMN IF NOT EXISTS "completed_at" timestamptz;

CREATE INDEX IF NOT EXISTS "idx_translation_suggestions_status_translation"
  ON "translation_suggestions" ("status", "translation_id");