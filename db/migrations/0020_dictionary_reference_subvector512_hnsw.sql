DROP INDEX IF EXISTS "idx_dictionary_reference_embeddings_qwen3_v8_subvector2000_hnsw";--> statement-breakpoint
SET maintenance_work_mem = '32MB';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_dictionary_reference_embeddings_qwen3_v8_subvector512_hnsw"
  ON "dictionary_reference_embeddings"
  USING hnsw ((subvector("embedding", 1, 512)::vector(512)) vector_cosine_ops)
  WHERE "embedding_model" = 'qwen3-embedding:8b'
    AND "embedding_input_version" = 'dictionary-embedding-text-hygiene-v8-qwen3-4096';
