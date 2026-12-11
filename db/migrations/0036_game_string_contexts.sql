CREATE TABLE IF NOT EXISTS "game_string_contexts" (
  "string_key" text PRIMARY KEY NOT NULL,
  "contexts" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "gender_slots" integer[] DEFAULT '{}' NOT NULL,
  "gender_locales" text[] DEFAULT '{}' NOT NULL,
  "game_version" text NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
