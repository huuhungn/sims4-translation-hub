ALTER TABLE "translation_suggestions" ADD COLUMN IF NOT EXISTS "created_by" text DEFAULT 'system' NOT NULL;
--> statement-breakpoint
ALTER TABLE "translation_suggestions" ADD COLUMN IF NOT EXISTS "updated_at" timestamp with time zone DEFAULT now() NOT NULL;
--> statement-breakpoint
UPDATE "translation_suggestions"
SET "updated_at" = COALESCE("updated_at", "created_at", now()),
    "created_by" = COALESCE(NULLIF("created_by", ''), 'system');
--> statement-breakpoint
WITH duplicate_human_drafts AS (
  SELECT
    "id",
    row_number() OVER (
      PARTITION BY "translation_id", "source", "created_by"
      ORDER BY "updated_at" DESC, "created_at" DESC, "id" DESC
    ) AS duplicate_rank
  FROM "translation_suggestions"
  WHERE "source" = 'human'
)
DELETE FROM "translation_suggestions"
WHERE "id" IN (
  SELECT "id"
  FROM duplicate_human_drafts
  WHERE duplicate_rank > 1
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_translation_suggestions_human_draft_user"
  ON "translation_suggestions" USING btree ("translation_id", "source", "created_by")
  WHERE "source" = 'human';
