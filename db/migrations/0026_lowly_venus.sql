ALTER TABLE "translations" ADD COLUMN IF NOT EXISTS "source_text_at_last_review" text;
UPDATE "translations"
SET "source_text_at_last_review" = "english_text"
WHERE "source_text_at_last_review" IS NULL;
