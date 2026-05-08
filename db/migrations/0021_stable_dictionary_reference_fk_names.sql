DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'dictionary_reference_embeddings_source_id_lot51_string_sources_'
  ) THEN
    ALTER TABLE "dictionary_reference_embeddings"
      DROP CONSTRAINT "dictionary_reference_embeddings_source_id_lot51_string_sources_";
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_dict_ref_embeddings_source'
  ) THEN
    ALTER TABLE "dictionary_reference_embeddings"
      ADD CONSTRAINT "fk_dict_ref_embeddings_source"
      FOREIGN KEY ("source_id")
      REFERENCES "public"."lot51_string_sources"("id")
      ON DELETE cascade
      ON UPDATE no action;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'dictionary_reference_index_failures_source_id_lot51_string_sour'
  ) THEN
    ALTER TABLE "dictionary_reference_index_failures"
      DROP CONSTRAINT "dictionary_reference_index_failures_source_id_lot51_string_sour";
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_dict_ref_index_failures_source'
  ) THEN
    ALTER TABLE "dictionary_reference_index_failures"
      ADD CONSTRAINT "fk_dict_ref_index_failures_source"
      FOREIGN KEY ("source_id")
      REFERENCES "public"."lot51_string_sources"("id")
      ON DELETE cascade
      ON UPDATE no action;
  END IF;
END $$;
