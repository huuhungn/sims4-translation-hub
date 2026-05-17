ALTER TABLE "game_knowledge_base"
  ADD COLUMN IF NOT EXISTS "wiki_page_id" integer,
  ADD COLUMN IF NOT EXISTS "wiki_revision_id" integer,
  ADD COLUMN IF NOT EXISTS "wiki_revision_timestamp" timestamp with time zone,
  ADD COLUMN IF NOT EXISTS "wiki_revision_sha1" text,
  ADD COLUMN IF NOT EXISTS "source_url" text,
  ADD COLUMN IF NOT EXISTS "attribution" jsonb;

CREATE INDEX IF NOT EXISTS "idx_gkb_wiki_page_id"
  ON "game_knowledge_base" ("wiki_page_id");

CREATE INDEX IF NOT EXISTS "idx_gkb_wiki_revision_id"
  ON "game_knowledge_base" ("wiki_revision_id");
