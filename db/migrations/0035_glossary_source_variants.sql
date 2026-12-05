ALTER TABLE "glossary"
  ADD COLUMN IF NOT EXISTS "source_variants" text[] NOT NULL DEFAULT '{}';

UPDATE "glossary"
SET "exclude_pattern" = 'a lot|a lots|lot of|lots of',
    "source_variants" = CASE WHEN "source_variants" = '{}' THEN ARRAY['Lots'] ELSE "source_variants" END
WHERE lower(btrim("english_term")) = 'lot'
  AND "exclude_pattern" = '\ba\s+lots?\b|\blots?\s+of\b';
