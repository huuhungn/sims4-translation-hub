-- W4-04 snapshot rebaseline (audit/database.md H3): no schema change. The SQL of 0030-0037 was hand-written without
-- snapshots, and the GIN and HNSW indexes of 0006, 0020, 0039 and 0040 were not declared in db/schema. This entry
-- only carries meta/0041_snapshot.json, the full snapshot of db/schema as it now matches the migrated DB, so
-- `drizzle-kit generate` emits nothing.
SELECT 1;
