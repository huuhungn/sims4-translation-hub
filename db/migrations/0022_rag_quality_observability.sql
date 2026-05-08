CREATE TABLE IF NOT EXISTS "rag_retrieval_traces" (
  "id" serial PRIMARY KEY NOT NULL,
  "action" text NOT NULL,
  "translation_id" integer,
  "retrieval_version" text NOT NULL,
  "model_name" text,
  "embedding_model" text,
  "query_hash" text NOT NULL,
  "selected_evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "rerank_result" jsonb,
  "latency_ms" integer DEFAULT 0 NOT NULL,
  "warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "rag_evaluation_cases" (
  "id" serial PRIMARY KEY NOT NULL,
  "translation_id" integer,
  "project_id" uuid,
  "case_type" text DEFAULT 'approved_seed' NOT NULL,
  "english_text" text NOT NULL,
  "expected_vietnamese_text" text NOT NULL,
  "dlc_tag" text,
  "source_scope_kind" "source_scope_kind" DEFAULT 'pack' NOT NULL,
  "source_scope_key" text DEFAULT 'BASE_GAME' NOT NULL,
  "notes" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'rag_retrieval_traces_translation_id_translations_id_fk'
  ) THEN
    ALTER TABLE "rag_retrieval_traces"
      ADD CONSTRAINT "rag_retrieval_traces_translation_id_translations_id_fk"
      FOREIGN KEY ("translation_id") REFERENCES "public"."translations"("id")
      ON DELETE cascade ON UPDATE no action;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'rag_evaluation_cases_translation_id_translations_id_fk'
  ) THEN
    ALTER TABLE "rag_evaluation_cases"
      ADD CONSTRAINT "rag_evaluation_cases_translation_id_translations_id_fk"
      FOREIGN KEY ("translation_id") REFERENCES "public"."translations"("id")
      ON DELETE set null ON UPDATE no action;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'rag_evaluation_cases_project_id_projects_id_fk'
  ) THEN
    ALTER TABLE "rag_evaluation_cases"
      ADD CONSTRAINT "rag_evaluation_cases_project_id_projects_id_fk"
      FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id")
      ON DELETE set null ON UPDATE no action;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "idx_rag_retrieval_traces_translation_id" ON "rag_retrieval_traces" USING btree ("translation_id");
CREATE INDEX IF NOT EXISTS "idx_rag_retrieval_traces_action" ON "rag_retrieval_traces" USING btree ("action");
CREATE INDEX IF NOT EXISTS "idx_rag_retrieval_traces_version" ON "rag_retrieval_traces" USING btree ("retrieval_version");
CREATE INDEX IF NOT EXISTS "idx_rag_retrieval_traces_created_at" ON "rag_retrieval_traces" USING btree ("created_at");
CREATE INDEX IF NOT EXISTS "idx_rag_evaluation_cases_translation_id" ON "rag_evaluation_cases" USING btree ("translation_id");
CREATE INDEX IF NOT EXISTS "idx_rag_evaluation_cases_case_type" ON "rag_evaluation_cases" USING btree ("case_type");
CREATE INDEX IF NOT EXISTS "idx_rag_evaluation_cases_scope" ON "rag_evaluation_cases" USING btree ("source_scope_kind", "source_scope_key");
CREATE INDEX IF NOT EXISTS "idx_rag_evaluation_cases_created_at" ON "rag_evaluation_cases" USING btree ("created_at");
