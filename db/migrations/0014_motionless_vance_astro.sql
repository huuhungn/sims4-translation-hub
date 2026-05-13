CREATE TABLE IF NOT EXISTS "dictionary_reference_embeddings" (
	"id" serial PRIMARY KEY NOT NULL,
	"source_id" uuid NOT NULL,
	"instance_id" text NOT NULL,
	"instance_id_short" text NOT NULL,
	"pack" text NOT NULL,
	"locale" text NOT NULL,
	"text" text NOT NULL,
	"embedding" vector(1024),
	"embedding_model" text NOT NULL,
	"source_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "dictionary_reference_embeddings" DROP CONSTRAINT IF EXISTS "dictionary_reference_embeddings_source_id_lot51_string_sources_id_fk";
ALTER TABLE "dictionary_reference_embeddings" ADD CONSTRAINT "dictionary_reference_embeddings_source_id_lot51_string_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."lot51_string_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_dictionary_reference_embedding_source_model" ON "dictionary_reference_embeddings" USING btree ("source_id","embedding_model");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_dictionary_reference_embeddings_source_id" ON "dictionary_reference_embeddings" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_dictionary_reference_embeddings_instance" ON "dictionary_reference_embeddings" USING btree ("instance_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_dictionary_reference_embeddings_pack_locale" ON "dictionary_reference_embeddings" USING btree ("pack","locale");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_dictionary_reference_embeddings_locale" ON "dictionary_reference_embeddings" USING btree ("locale");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "idx_dictionary_reference_embeddings_source_hash" ON "dictionary_reference_embeddings" USING btree ("source_hash");