ALTER TABLE "glossary" ADD COLUMN IF NOT EXISTS "status" text DEFAULT 'accepted' NOT NULL;
