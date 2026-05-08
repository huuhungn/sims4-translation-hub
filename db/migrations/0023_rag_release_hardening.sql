ALTER TABLE "rag_evaluation_cases"
  ADD COLUMN IF NOT EXISTS "instance_id" text,
  ADD COLUMN IF NOT EXISTS "source_id" uuid,
  ADD COLUMN IF NOT EXISTS "expected_translation_id" integer,
  ADD COLUMN IF NOT EXISTS "expected_memory_id" integer,
  ADD COLUMN IF NOT EXISTS "expected_evidence_tier" text DEFAULT 'approved_memory' NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'rag_evaluation_cases_expected_translation_id_translations_id_fk'
  ) THEN
    ALTER TABLE "rag_evaluation_cases"
      ADD CONSTRAINT "rag_evaluation_cases_expected_translation_id_translations_id_fk"
      FOREIGN KEY ("expected_translation_id") REFERENCES "public"."translations"("id")
      ON DELETE set null ON UPDATE no action;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'rag_evaluation_cases_expected_memory_id_semantic_translation_memory_id_fk'
  ) THEN
    ALTER TABLE "rag_evaluation_cases"
      ADD CONSTRAINT "rag_evaluation_cases_expected_memory_id_semantic_translation_memory_id_fk"
      FOREIGN KEY ("expected_memory_id") REFERENCES "public"."semantic_translation_memory"("id")
      ON DELETE set null ON UPDATE no action;
  END IF;
END $$;

UPDATE "rag_evaluation_cases" c
SET
  "instance_id" = COALESCE(c."instance_id", t."instance_id"),
  "source_id" = COALESCE(c."source_id", t."source_id"),
  "expected_translation_id" = COALESCE(c."expected_translation_id", t."id")
FROM "translations" t
WHERE c."translation_id" = t."id";

UPDATE "rag_evaluation_cases" c
SET "expected_memory_id" = COALESCE(c."expected_memory_id", m."id")
FROM "semantic_translation_memory" m
WHERE c."expected_translation_id" = m."translation_id";

CREATE TABLE IF NOT EXISTS "rag_evaluation_runs" (
  "id" serial PRIMARY KEY NOT NULL,
  "retrieval_version" text NOT NULL,
  "model_name" text,
  "embedding_model" text,
  "requested_limit" integer DEFAULT 0 NOT NULL,
  "evaluated_cases" integer DEFAULT 0 NOT NULL,
  "seeded_cases" integer DEFAULT 0 NOT NULL,
  "persisted_traces" integer DEFAULT 0 NOT NULL,
  "metrics" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "samples" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "idx_rag_evaluation_cases_expected_translation_id" ON "rag_evaluation_cases" USING btree ("expected_translation_id");
CREATE INDEX IF NOT EXISTS "idx_rag_evaluation_cases_expected_memory_id" ON "rag_evaluation_cases" USING btree ("expected_memory_id");
CREATE INDEX IF NOT EXISTS "idx_rag_evaluation_cases_source_id" ON "rag_evaluation_cases" USING btree ("source_id");
CREATE INDEX IF NOT EXISTS "idx_rag_evaluation_cases_instance_id" ON "rag_evaluation_cases" USING btree ("instance_id");
CREATE INDEX IF NOT EXISTS "idx_rag_evaluation_cases_expected_tier" ON "rag_evaluation_cases" USING btree ("expected_evidence_tier");
CREATE INDEX IF NOT EXISTS "idx_rag_evaluation_runs_version" ON "rag_evaluation_runs" USING btree ("retrieval_version");
CREATE INDEX IF NOT EXISTS "idx_rag_evaluation_runs_created_at" ON "rag_evaluation_runs" USING btree ("created_at");
