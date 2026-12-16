-- Repairs the sims_pack_type enum on databases built from the journal (fresh replay): 0008 creates the label
-- free_pack, and the rename to extra_content lived only in the orphan 0012_rename_freepack.sql, which never ran.
-- Live was renamed by hand, so there this is a no-op. If both labels exist the rename fails loudly.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname = 'public' AND t.typname = 'sims_pack_type' AND e.enumlabel = 'free_pack'
  ) THEN
    ALTER TYPE "public"."sims_pack_type" RENAME VALUE 'free_pack' TO 'extra_content';
  END IF;
END $$;
