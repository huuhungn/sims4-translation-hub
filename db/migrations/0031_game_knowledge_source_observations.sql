ALTER TABLE "game_knowledge_base"
  ADD COLUMN IF NOT EXISTS "canonical_source_label" text,
  ADD COLUMN IF NOT EXISTS "canonical_source_mode" text,
  ADD COLUMN IF NOT EXISTS "source_coverage" jsonb,
  ADD COLUMN IF NOT EXISTS "source_confidence" text;

CREATE INDEX IF NOT EXISTS "idx_gkb_canonical_source_label"
  ON "game_knowledge_base" ("canonical_source_label");
CREATE INDEX IF NOT EXISTS "idx_gkb_source_confidence"
  ON "game_knowledge_base" ("source_confidence");

CREATE TABLE IF NOT EXISTS "game_knowledge_source_observations" (
  "id" serial PRIMARY KEY NOT NULL,
  "knowledge_id" integer,
  "source_key" text NOT NULL,
  "chunk_index" integer DEFAULT 0 NOT NULL,
  "total_chunks" integer DEFAULT 1 NOT NULL,
  "source_label" text NOT NULL,
  "source_mode" text NOT NULL,
  "coverage_state" text DEFAULT 'observed' NOT NULL,
  "title" text NOT NULL,
  "summary" text NOT NULL,
  "content_hash" text,
  "embedding_text_hash" text,
  "wiki_categories" jsonb,
  "context_kind" text,
  "context_tags" jsonb,
  "wiki_page_id" integer,
  "wiki_revision_id" integer,
  "wiki_revision_timestamp" timestamp with time zone,
  "wiki_revision_sha1" text,
  "source_url" text,
  "attribution" jsonb,
  "import_run_id" uuid,
  "observed_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_gkso_source_key_chunk_label"
  ON "game_knowledge_source_observations" ("source_key", "chunk_index", "source_label");
CREATE INDEX IF NOT EXISTS "idx_gkso_knowledge_id"
  ON "game_knowledge_source_observations" ("knowledge_id");
CREATE INDEX IF NOT EXISTS "idx_gkso_source_key_chunk"
  ON "game_knowledge_source_observations" ("source_key", "chunk_index");
CREATE INDEX IF NOT EXISTS "idx_gkso_source_label"
  ON "game_knowledge_source_observations" ("source_label");
CREATE INDEX IF NOT EXISTS "idx_gkso_coverage_state"
  ON "game_knowledge_source_observations" ("coverage_state");
CREATE INDEX IF NOT EXISTS "idx_gkso_import_run_id"
  ON "game_knowledge_source_observations" ("import_run_id");
CREATE INDEX IF NOT EXISTS "idx_gkso_wiki_revision_timestamp"
  ON "game_knowledge_source_observations" ("wiki_revision_timestamp");

INSERT INTO "game_knowledge_source_observations" (
  "knowledge_id",
  "source_key",
  "chunk_index",
  "total_chunks",
  "source_label",
  "source_mode",
  "coverage_state",
  "title",
  "summary",
  "content_hash",
  "embedding_text_hash",
  "wiki_categories",
  "context_kind",
  "context_tags",
  "wiki_page_id",
  "wiki_revision_id",
  "wiki_revision_timestamp",
  "wiki_revision_sha1",
  "source_url",
  "attribution",
  "import_run_id",
  "observed_at",
  "updated_at"
)
SELECT
  gkb."id",
  gkb."source_key",
  gkb."chunk_index",
  gkb."total_chunks",
  COALESCE(
    gkb."canonical_source_label",
    sir."summary"->>'sourceLabel',
    'local_xml_dump'
  ) AS source_label,
  CASE
    WHEN COALESCE(gkb."canonical_source_label", sir."summary"->>'sourceLabel') = 'local_xml_dump' THEN 'dump'
    WHEN sir."summary"->>'apiMode' = 'full' THEN 'api_full'
    WHEN sir."summary"->>'apiMode' = 'delta' THEN 'api_delta'
    ELSE 'unknown'
  END AS source_mode,
  'observed',
  gkb."title",
  gkb."summary",
  gkb."content_hash",
  NULL,
  gkb."wiki_categories",
  gkb."context_kind",
  gkb."context_tags",
  gkb."wiki_page_id",
  gkb."wiki_revision_id",
  gkb."wiki_revision_timestamp",
  gkb."wiki_revision_sha1",
  gkb."source_url",
  gkb."attribution",
  gkb."last_import_run_id",
  COALESCE(gkb."updated_at", now()),
  now()
FROM "game_knowledge_base" gkb
LEFT JOIN "source_import_runs" sir
  ON sir."id" = gkb."last_import_run_id"
WHERE gkb."source_type" = 'wiki'
ON CONFLICT ("source_key", "chunk_index", "source_label") DO NOTHING;

UPDATE "game_knowledge_base" gkb
SET
  "canonical_source_label" = COALESCE(gkb."canonical_source_label", obs."source_label"),
  "canonical_source_mode" = COALESCE(gkb."canonical_source_mode", obs."source_mode"),
  "source_confidence" = COALESCE(
    gkb."source_confidence",
    CASE
      WHEN obs."source_label" = 'sims_fandom_api' THEN 'api_current'
      WHEN obs."source_label" = 'local_xml_dump' THEN 'dump_fallback'
      ELSE 'unknown'
    END
  ),
  "source_coverage" = COALESCE(
    gkb."source_coverage",
    jsonb_build_object(
      'canonical',
      jsonb_build_object(
        'sourceLabel', obs."source_label",
        'sourceMode', obs."source_mode",
        'sourceConfidence',
        CASE
          WHEN obs."source_label" = 'sims_fandom_api' THEN 'api_current'
          WHEN obs."source_label" = 'local_xml_dump' THEN 'dump_fallback'
          ELSE 'unknown'
        END
      ),
      'sources',
      jsonb_build_object(
        obs."source_label",
        jsonb_build_object(
          'sourceMode', obs."source_mode",
          'coverageState', obs."coverage_state",
          'revisionId', obs."wiki_revision_id",
          'revisionTimestamp', obs."wiki_revision_timestamp",
          'contentHash', obs."content_hash",
          'importRunId', obs."import_run_id",
          'observedAt', obs."observed_at"
        )
      )
    )
  )
FROM "game_knowledge_source_observations" obs
WHERE gkb."id" = obs."knowledge_id"
  AND gkb."source_type" = 'wiki';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_gkso_knowledge_id'
  ) THEN
    ALTER TABLE "game_knowledge_source_observations"
      ADD CONSTRAINT "fk_gkso_knowledge_id"
      FOREIGN KEY ("knowledge_id")
      REFERENCES "game_knowledge_base"("id")
      ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_gkso_import_run_id'
  ) THEN
    ALTER TABLE "game_knowledge_source_observations"
      ADD CONSTRAINT "fk_gkso_import_run_id"
      FOREIGN KEY ("import_run_id")
      REFERENCES "source_import_runs"("id")
      ON DELETE SET NULL;
  END IF;
END $$;
