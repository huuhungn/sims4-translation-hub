CREATE EXTENSION IF NOT EXISTS pgcrypto;
--> statement-breakpoint
ALTER TABLE "lot51_string_sources" ADD COLUMN IF NOT EXISTS "content_hash" text;
--> statement-breakpoint
UPDATE "lot51_string_sources"
SET
  "pack" = CASE
    WHEN "pack" IS NULL OR btrim("pack") = '' THEN 'BASE_GAME'
    WHEN regexp_replace(lower("pack"), '[^a-z0-9]+', '', 'g') = 'basegame' THEN 'BASE_GAME'
    ELSE regexp_replace(
      regexp_replace(upper(btrim("pack")), '[^A-Z0-9]+', '_', 'g'),
      '(^_+|_+$)',
      '',
      'g'
    )
  END,
  "content_hash" = encode(digest(COALESCE("value", ''), 'sha256'), 'hex');
--> statement-breakpoint
ALTER TABLE "lot51_string_sources" ALTER COLUMN "content_hash" SET NOT NULL;
--> statement-breakpoint
UPDATE "translations"
SET "dlc_tag" = CASE
  WHEN "dlc_tag" IS NULL OR btrim("dlc_tag") = '' THEN 'BASE_GAME'
  WHEN regexp_replace(lower("dlc_tag"), '[^a-z0-9]+', '', 'g') = 'basegame' THEN 'BASE_GAME'
  ELSE regexp_replace(
    regexp_replace(upper(btrim("dlc_tag")), '[^A-Z0-9]+', '_', 'g'),
    '(^_+|_+$)',
    '',
    'g'
  )
END;
--> statement-breakpoint
ALTER TABLE "translations" ALTER COLUMN "dlc_tag" SET DEFAULT 'BASE_GAME';
--> statement-breakpoint
ALTER TABLE "translations" ALTER COLUMN "dlc_tag" SET NOT NULL;
--> statement-breakpoint
DROP INDEX IF EXISTS "uq_translations_instance_file";
--> statement-breakpoint
DROP INDEX IF EXISTS "idx_translations_instance_status";
--> statement-breakpoint
DROP INDEX IF EXISTS "idx_translations_file_status";
--> statement-breakpoint
DROP INDEX IF EXISTS "idx_translations_instance_file";
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_translations_instance_dlc_file" ON "translations" USING btree ("instance_id","dlc_tag","file_id");
--> statement-breakpoint
CREATE INDEX "idx_translations_instance_status" ON "translations" USING btree ("instance_id","dlc_tag","status");
--> statement-breakpoint
CREATE INDEX "idx_translations_file_status" ON "translations" USING btree ("file_id","dlc_tag","status");
--> statement-breakpoint
CREATE INDEX "idx_translations_instance_dlc_file" ON "translations" USING btree ("instance_id","dlc_tag","file_id");
