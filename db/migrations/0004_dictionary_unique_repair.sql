WITH ranked_sources AS (
  SELECT
    "id",
    row_number() OVER (
      PARTITION BY "instance_id", "pack", "lang"
      ORDER BY "updated_at" DESC, "last_seen_at" DESC, "created_at" DESC, "id" DESC
    ) AS duplicate_rank
  FROM "lot51_string_sources"
)
DELETE FROM "lot51_string_sources"
WHERE "id" IN (
  SELECT "id"
  FROM ranked_sources
  WHERE duplicate_rank > 1
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "uq_lot51_string_sources_instance_pack_lang"
  ON "lot51_string_sources" USING btree ("instance_id","pack","lang");
