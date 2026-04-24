ALTER TABLE "translations" ADD COLUMN IF NOT EXISTS "source_id" uuid;
--> statement-breakpoint
ALTER TABLE "translations" ADD COLUMN IF NOT EXISTS "entry_key" text;
--> statement-breakpoint
ALTER TABLE "translations" ADD COLUMN IF NOT EXISTS "entry_pack" text;
--> statement-breakpoint
ALTER TABLE "translations" ADD COLUMN IF NOT EXISTS "target_locale" text DEFAULT 'Vietnamese' NOT NULL;
--> statement-breakpoint
ALTER TABLE "translations" ADD COLUMN IF NOT EXISTS "source_content_hash_at_last_edit" text;
--> statement-breakpoint
UPDATE "translations" AS t
SET
  "source_id" = s."id",
  "entry_key" = s."instance_id",
  "entry_pack" = s."pack",
  "target_locale" = COALESCE(NULLIF(t."target_locale", ''), 'Vietnamese'),
  "source_content_hash_at_last_edit" = COALESCE(t."source_content_hash_at_last_edit", s."content_hash")
FROM "lot51_string_sources" AS s
WHERE t."source_id" IS NULL
  AND s."instance_id" = t."instance_id"
  AND s."pack" = COALESCE(NULLIF(t."source_scope_key", ''), NULLIF(t."dlc_tag", ''), 'BASE_GAME')
  AND lower(s."lang") IN ('english', 'en', 'enus', 'en-us', 'en_us', '0');
--> statement-breakpoint
UPDATE "translations"
SET
  "entry_key" = COALESCE("entry_key", "instance_id"),
  "entry_pack" = COALESCE("entry_pack", NULLIF("source_scope_key", ''), NULLIF("dlc_tag", ''), 'BASE_GAME'),
  "target_locale" = COALESCE(NULLIF("target_locale", ''), 'Vietnamese');
--> statement-breakpoint
WITH duplicate_targets AS (
  SELECT
    "id",
    row_number() OVER (
      PARTITION BY "source_id", "file_id", "target_locale"
      ORDER BY "updated_at" DESC, "version" DESC, "id" DESC
    ) AS duplicate_rank
  FROM "translations"
  WHERE "source_id" IS NOT NULL
    AND "file_id" IS NOT NULL
)
DELETE FROM "translations"
WHERE "id" IN (
  SELECT "id"
  FROM duplicate_targets
  WHERE duplicate_rank > 1
);
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'translations_source_id_lot51_string_sources_id_fk'
  ) THEN
    ALTER TABLE "translations"
      ADD CONSTRAINT "translations_source_id_lot51_string_sources_id_fk"
      FOREIGN KEY ("source_id") REFERENCES "lot51_string_sources"("id") ON DELETE NO ACTION ON UPDATE NO ACTION;
  END IF;
END $$;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_translations_source_file_locale"
  ON "translations" USING btree ("source_id", "file_id", "target_locale");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_translations_source_id"
  ON "translations" USING btree ("source_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_translations_entry_key_pack"
  ON "translations" USING btree ("entry_key", "entry_pack");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_translations_target_locale"
  ON "translations" USING btree ("target_locale");
