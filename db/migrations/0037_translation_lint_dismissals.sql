CREATE TABLE IF NOT EXISTS "translation_lint_dismissals" (
  "translation_id" integer NOT NULL,
  "code" text NOT NULL,
  "text_hash" text NOT NULL,
  "dismissed_by" text NOT NULL,
  "dismissed_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "translation_lint_dismissals_translation_id_code_pk" PRIMARY KEY ("translation_id", "code"),
  CONSTRAINT "translation_lint_dismissals_translation_id_translations_id_fk" FOREIGN KEY ("translation_id") REFERENCES "translations"("id") ON DELETE CASCADE
);
