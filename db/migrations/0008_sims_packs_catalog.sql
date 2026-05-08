DO $$
BEGIN
  CREATE TYPE "sims_pack_type" AS ENUM (
    'base_game',
    'expansion',
    'game_pack',
    'stuff_pack',
    'kit',
    'creator_kit',
    'free_pack',
    'unknown'
  );
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "sims_packs" (
  "id" serial PRIMARY KEY NOT NULL,
  "pack_code" text NOT NULL,
  "pack_type" "sims_pack_type" DEFAULT 'unknown' NOT NULL,
  "name" text NOT NULL,
  "slug" text NOT NULL,
  "steam_app_id" integer,
  "release_date" date,
  "header_image" text,
  "capsule_image" text,
  "description" text,
  "price_final" integer,
  "price_currency" text,
  "theme_color" text DEFAULT '#2563EB' NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "sync_source" text DEFAULT 'seed' NOT NULL,
  "raw_metadata" jsonb,
  "last_synced_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_sims_packs_pack_code"
  ON "sims_packs" USING btree ("pack_code");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_sims_packs_slug"
  ON "sims_packs" USING btree ("slug");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_sims_packs_steam_app_id"
  ON "sims_packs" USING btree ("steam_app_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_sims_packs_pack_type"
  ON "sims_packs" USING btree ("pack_type");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_sims_packs_release_date"
  ON "sims_packs" USING btree ("release_date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_sims_packs_is_active"
  ON "sims_packs" USING btree ("is_active");
