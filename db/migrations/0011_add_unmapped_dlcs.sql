CREATE TABLE IF NOT EXISTS "sims_unmapped_dlcs" (
	"id" serial PRIMARY KEY NOT NULL,
	"steam_app_id" integer NOT NULL,
	"name" text NOT NULL,
	"release_date" date,
	"header_image" text,
	"last_seen_at" timestamp with time zone DEFAULT now(),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_sims_unmapped_dlcs_steam_app_id" ON "sims_unmapped_dlcs" USING btree ("steam_app_id");
