DELETE FROM "dictionary_reference_embeddings";--> statement-breakpoint
DELETE FROM "dictionary_reference_index_failures";--> statement-breakpoint
DELETE FROM "dictionary_reference_index_runs";--> statement-breakpoint
DELETE FROM "semantic_translation_memory";--> statement-breakpoint
DELETE FROM "translation_contexts";--> statement-breakpoint
ALTER TABLE "dictionary_reference_embeddings"
  ALTER COLUMN "embedding" TYPE vector(4096)
  USING NULL::vector(4096);--> statement-breakpoint
ALTER TABLE "semantic_translation_memory"
  ALTER COLUMN "embedding" TYPE vector(4096)
  USING NULL::vector(4096);--> statement-breakpoint
ALTER TABLE "translation_contexts"
  ALTER COLUMN "embedding" TYPE vector(4096)
  USING NULL::vector(4096);
