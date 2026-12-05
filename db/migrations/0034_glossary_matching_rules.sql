ALTER TABLE "glossary"
  ADD COLUMN IF NOT EXISTS "accept_variants" text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS "exclude_pattern" text,
  ADD COLUMN IF NOT EXISTS "case_sensitive" boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "ambiguous" boolean NOT NULL DEFAULT false;

UPDATE "glossary"
SET "exclude_pattern" = '\ba\s+lots?\b|\blots?\s+of\b'
WHERE lower(btrim("english_term")) = 'lot' AND "exclude_pattern" IS NULL;
