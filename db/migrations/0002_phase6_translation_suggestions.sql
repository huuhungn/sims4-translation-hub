DO $$
BEGIN
  CREATE TYPE translation_suggestion_source AS ENUM ('human', 'ai', 'tm');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE TABLE "translation_suggestions" (
  "id" serial PRIMARY KEY NOT NULL,
  "translation_id" integer NOT NULL,
  "suggested_text" text NOT NULL,
  "source" translation_suggestion_source NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "translation_suggestions"
  ADD CONSTRAINT "translation_suggestions_translation_id_translations_id_fk"
  FOREIGN KEY ("translation_id")
  REFERENCES "public"."translations"("id")
  ON DELETE cascade
  ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "uq_translation_suggestions_unique_source_text"
  ON "translation_suggestions" USING btree ("translation_id","suggested_text","source");
--> statement-breakpoint
CREATE INDEX "idx_translation_suggestions_translation_id"
  ON "translation_suggestions" USING btree ("translation_id");
--> statement-breakpoint
CREATE INDEX "idx_translation_suggestions_created_at"
  ON "translation_suggestions" USING btree ("created_at");
--> statement-breakpoint
INSERT INTO "translation_suggestions" ("translation_id", "suggested_text", "source", "created_at")
SELECT
  "id",
  "vietnamese_text",
  'human'::translation_suggestion_source,
  COALESCE("updated_at", "created_at", now())
FROM "translations"
WHERE
  "status" <> 'approved'
  AND COALESCE(btrim("vietnamese_text"), '') <> ''
ON CONFLICT ("translation_id","suggested_text","source") DO NOTHING;
--> statement-breakpoint
INSERT INTO "translation_suggestions" ("translation_id", "suggested_text", "source", "created_at")
SELECT
  "id",
  "ai_suggestion",
  'ai'::translation_suggestion_source,
  COALESCE("ai_suggested_at", "updated_at", "created_at", now())
FROM "translations"
WHERE
  COALESCE(btrim("ai_suggestion"), '') <> ''
  AND COALESCE(btrim("ai_suggestion"), '') <> COALESCE(btrim("vietnamese_text"), '')
ON CONFLICT ("translation_id","suggested_text","source") DO NOTHING;
