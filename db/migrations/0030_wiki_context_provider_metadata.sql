ALTER TABLE "game_knowledge_base"
  ADD COLUMN IF NOT EXISTS "context_kind" text,
  ADD COLUMN IF NOT EXISTS "context_tags" jsonb;

CREATE INDEX IF NOT EXISTS "idx_gkb_context_kind"
  ON "game_knowledge_base" ("context_kind");
