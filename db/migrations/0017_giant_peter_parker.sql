ALTER TABLE "dictionary_reference_embeddings" ADD COLUMN "embedding_input_version" text;--> statement-breakpoint
ALTER TABLE "dictionary_reference_embeddings" ADD COLUMN "embedding_text" text;--> statement-breakpoint
ALTER TABLE "dictionary_reference_embeddings" ADD COLUMN "embedding_text_hash" text;--> statement-breakpoint
ALTER TABLE "dictionary_reference_embeddings" ADD COLUMN "sanitizer_warnings" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "dictionary_reference_index_failures" ADD COLUMN "embedding_input_version" text;--> statement-breakpoint
ALTER TABLE "dictionary_reference_index_failures" ADD COLUMN "source_text_preview" text;--> statement-breakpoint
ALTER TABLE "dictionary_reference_index_failures" ADD COLUMN "embedding_text_preview" text;--> statement-breakpoint
ALTER TABLE "dictionary_reference_index_failures" ADD COLUMN "sanitizer_warnings" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_dictionary_reference_embeddings_input_version" ON "dictionary_reference_embeddings" USING btree ("embedding_input_version");--> statement-breakpoint
CREATE INDEX "idx_dictionary_reference_embeddings_model_version" ON "dictionary_reference_embeddings" USING btree ("embedding_model","embedding_input_version");--> statement-breakpoint
CREATE INDEX "idx_dictionary_reference_embeddings_text_hash" ON "dictionary_reference_embeddings" USING btree ("embedding_text_hash");--> statement-breakpoint
CREATE INDEX "idx_dictionary_reference_index_failures_input_version" ON "dictionary_reference_index_failures" USING btree ("embedding_input_version");