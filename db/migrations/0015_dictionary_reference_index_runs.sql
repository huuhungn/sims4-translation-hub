CREATE TABLE IF NOT EXISTS "dictionary_reference_index_runs" (
  "id" serial PRIMARY KEY NOT NULL,
  "run_id" text NOT NULL,
  "status" text DEFAULT 'queued' NOT NULL,
  "mode" text DEFAULT 'new' NOT NULL,
  "locale_scope" text DEFAULT 'English' NOT NULL,
  "pack_scope" text,
  "cursor" uuid,
  "current_source_id" uuid,
  "batch_size" integer DEFAULT 50 NOT NULL,
  "total_sources" integer DEFAULT 0 NOT NULL,
  "fetched" integer DEFAULT 0 NOT NULL,
  "processed" integer DEFAULT 0 NOT NULL,
  "indexed" integer DEFAULT 0 NOT NULL,
  "skipped" integer DEFAULT 0 NOT NULL,
  "removed" integer DEFAULT 0 NOT NULL,
  "failed" integer DEFAULT 0 NOT NULL,
  "last_error" text,
  "stopped_reason" text,
  "started_at" timestamp with time zone,
  "completed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_dictionary_reference_index_runs_run_id"
  ON "dictionary_reference_index_runs" ("run_id");
CREATE INDEX IF NOT EXISTS "idx_dictionary_reference_index_runs_status"
  ON "dictionary_reference_index_runs" ("status");
CREATE INDEX IF NOT EXISTS "idx_dictionary_reference_index_runs_created_at"
  ON "dictionary_reference_index_runs" ("created_at");
CREATE INDEX IF NOT EXISTS "idx_dictionary_reference_index_runs_cursor"
  ON "dictionary_reference_index_runs" ("cursor");

CREATE TABLE IF NOT EXISTS "dictionary_reference_index_failures" (
  "id" serial PRIMARY KEY NOT NULL,
  "run_id" text NOT NULL,
  "source_id" uuid NOT NULL REFERENCES "lot51_string_sources"("id") ON DELETE cascade,
  "source_hash" text NOT NULL,
  "instance_id" text NOT NULL,
  "instance_id_short" text NOT NULL,
  "pack" text NOT NULL,
  "locale" text NOT NULL,
  "embedding_model" text NOT NULL,
  "error_code" text NOT NULL,
  "error_message" text NOT NULL,
  "retryable" boolean DEFAULT true NOT NULL,
  "attempts" integer DEFAULT 1 NOT NULL,
  "first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "uq_dictionary_reference_index_failures_source_model_hash"
  ON "dictionary_reference_index_failures" ("source_id", "embedding_model", "source_hash");
CREATE INDEX IF NOT EXISTS "idx_dictionary_reference_index_failures_run_id"
  ON "dictionary_reference_index_failures" ("run_id");
CREATE INDEX IF NOT EXISTS "idx_dictionary_reference_index_failures_source_id"
  ON "dictionary_reference_index_failures" ("source_id");
CREATE INDEX IF NOT EXISTS "idx_dictionary_reference_index_failures_locale_pack"
  ON "dictionary_reference_index_failures" ("locale", "pack");
CREATE INDEX IF NOT EXISTS "idx_dictionary_reference_index_failures_retryable"
  ON "dictionary_reference_index_failures" ("retryable");
CREATE INDEX IF NOT EXISTS "idx_dictionary_reference_index_failures_last_seen_at"
  ON "dictionary_reference_index_failures" ("last_seen_at");
