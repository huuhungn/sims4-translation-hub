# Refactor audit: database layer

Scope: `db/` (Drizzle schema, 37 SQL files in `db/migrations`, migration tooling), how `services/` and `scripts/` use
the database, pgvector usage, transactions around bulk approve/undo/delete, and the data-loss risks for the 167k
approved Vietnamese rows. Read-only audit on branch `docs/refactor-audit` (2026-12-14). No query was run against
Postgres: every claim about the live database is marked **(needs a read-only check)** and comes with the query to run.

## Context

- Stack: `drizzle-orm` 0.45.2 + `postgres` (postgres.js) 3.4, `drizzle-kit` 0.31, Postgres 16 + pgvector
  (`docker-compose.yml:19`, `pgvector/pgvector:pg16`). 29 tables in `db/schema/*.ts`, all of them also created by
  some migration (checked with a script: no table only in schema, none only in migrations).
- Migrations are applied by `db/migrate.ts`, which calls Drizzle's `migrate()`. In drizzle-orm 0.45.2 that function
  (`node_modules/drizzle-orm/pg-core/dialect.js:57-71`) reads **only the newest row** of
  `drizzle.__drizzle_migrations` (`order by created_at desc limit 1`). It applies a journal entry only when the entry's
  `when` is greater than that row's `created_at`. All pending migrations run in **one transaction**.
- The journal (`db/migrations/meta/_journal.json`) has 37 entries (idx 0-36). The folder has 37 `.sql` files plus
  one orphan (finding H2). Only 12 snapshots exist (`0000, 0012, 0014, 0016-0018, 0024-0029`).
- Embedding vectors are `vector(4096)` (`lib/embedding-config.ts:1-4`, `db/schema/vectorType.ts:7-21`). The only ANN
  index is a partial HNSW index on the first 512 dimensions of `dictionary_reference_embeddings`
  (`db/migrations/0020_dictionary_reference_subvector512_hnsw.sql:3-7`).
- Backups: `scripts/ops/backup-db.ps1` (pg_dump `-Fc`, TOC check, optional `-VerifyRestore` into a throwaway DB,
  `.sha256` written last, row-count check on `translations`, `project_files`, `lot51_string_sources`, `glossary`,
  `translation_versions`; see `scripts/ops/backup-db.ps1:69-72` and `docs/ops/db-backup-restore.md`). That script is
  the basis of the mandatory procedure at the end of this report.
- CI (`.github/workflows/ci.yml:71-79`) starts no database: migrations are never replayed in CI.

## Findings

### H1. The journal's `when` values go backwards, so the migrator can skip migrations forever

- Severity: **high** · Effort: **S** to verify, **M** to repair
- Evidence:
  - `db/migrations/meta/_journal.json`: idx 13 `0013_dictionary_reference_embeddings` when=1778084561758, then
    idx 14 `0014_motionless_vance_astro` when=1778073507731 (smaller); idx 15 when=1778160000000, then idx 16
    `0016_colorful_roxanne_simpson` when=1778097253446 (smaller); idx 23 `0023_rag_release_hardening`
    when=1778280000000, then idx 24 `0024_rare_korvac` when=1778180838548 (smaller).
  - `node_modules/drizzle-orm/pg-core/dialect.js:57` reads only `max(created_at)`; `:62` applies a migration only if
    `lastDbMigration.created_at < migration.folderMillis`.
  - All seven files (0012-0016, 0022-0024) were added in one commit (`eb7a9f3`, 2026-05-08), so git cannot tell in
    which order a given database applied them.
- Why it matters: on a database that had already applied 0013, 0015 or 0023 when 0014, 0016 or 0024 arrived, those
  three were skipped. They are not recorded and will never run. On a fresh database everything runs in order. So the
  live database and a freshly built one can differ. 0024 holds real DDL beyond the `IF NOT EXISTS` duplicates: 14 RAG
  indexes and FK rewrites (`0024_rare_korvac.sql:51-83`). The same trap also catches any future hand-written entry
  whose `when` is lower than the current maximum (0036, `1779458400000`).
- Recommended step:
  1. **Read-only check (needs a read-only check):**
     `select id, hash, created_at from drizzle.__drizzle_migrations order by id;` Expect 37 rows. Compare each
     `created_at` with the journal `when` values. A missing 1778073507731 / 1778097253446 / 1778180838548 row means
     that migration never ran.
  2. If rows are missing, list the objects from those files that are absent
     (`select indexname from pg_indexes where tablename in ('rag_evaluation_cases','rag_retrieval_traces','rag_evaluation_runs')`,
     `select conname from pg_constraint where conrelid = 'rag_evaluation_cases'::regclass`). Add **one new
     idempotent repair migration** (`IF NOT EXISTS`, `DO $$ ... IF NOT EXISTS (select from pg_constraint ...)`) with
     a `when` above the current maximum.
  3. Do **not** rewrite `when` or the SQL of applied entries. The hash and `created_at` of applied rows are the only
     record of what ran.
  4. Add a pure unit test (`scripts/test-migration-journal.ts`, no DB) that fails when the `when` values are not
     strictly increasing, when a `.sql` file has no journal entry, or when a journal entry has no file.
- **Verification:** confirmed, and understated. `node_modules/drizzle-orm/pg-core/dialect.js:56-57` (`order by created_at desc limit 1`) and `:62` (`created_at < folderMillis`) match, drizzle-orm is 0.45.2. Replaying the journal shows **five** backward entries, not three: 0014, 0016, 0024, and also 0025 (`1778266488672`) and 0026 (`1778269517710`), both below 0023 (`1778280000000`). 0025 and 0026 were added later than the rest (`62e583e`, `5db6797`, 2026-05-09) and hold real DDL/DML (`source_import_runs` table; `translations.source_text_at_last_review` plus a backfill `UPDATE`), so they are the likeliest skips. The app using those objects suggests they exist on live, maybe applied by hand; the read-only `__drizzle_migrations` check stays required. Note `eb7a9f3` is not the original history (the repo starts at `be14766`), so "one commit" says little about apply order.

### H2. Orphan migration `0012_rename_freepack.sql`: a fresh database gets the wrong enum value

- Severity: **high** · Effort: **S**
- Evidence: `db/migrations/0008_sims_packs_catalog.sql:10` creates enum value `'free_pack'`.
  `db/migrations/0012_rename_freepack.sql:1` renames it to `'extra_content'`, but the journal has only
  `0012_outgoing_wildside` at idx 12. `db/schema/simsPacks.ts:16-23` and every snapshot from `0012_snapshot.json:3307`
  on declare `'extra_content'`.
- Why it matters: the Drizzle migrator reads only journal entries, so the rename never runs on a fresh database (a
  restore target built with `db:setup`, a new machine, a future CI DB). Pack sync writing `extra_content` then fails
  with `invalid input value for enum sims_pack_type`. The live DB was probably renamed by hand
  **(needs a read-only check:** `select enumlabel from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'sims_pack_type';`**)**.
- Recommended step: add a journaled migration that runs
  `DO $$ BEGIN IF EXISTS (select 1 from pg_enum e join pg_type t on t.oid=e.enumtypid where t.typname='sims_pack_type' and e.enumlabel='free_pack') THEN ALTER TYPE sims_pack_type RENAME VALUE 'free_pack' TO 'extra_content'; END IF; END $$;`
  On the live DB it does nothing. Then delete the orphan file in the same PR. The H1 journal test then keeps orphans
  from coming back.
- **Verification:** confirmed. 38 `.sql` files vs 37 journal entries; `0012_rename_freepack.sql:1` is the only place `free_pack` becomes `extra_content`, no other migration or `db/*.ts` adds or renames the value, and `services/pack-sync.service.ts:52,578-579` writes `extra_content`. Fresh-DB failure follows directly. Live enum state still needs the read-only `pg_enum` query.

### H3. Stale snapshot chain plus objects missing from the schema make `db:generate` and `db:push` unsafe

- Severity: **high** · Effort: **M**
- Evidence:
  - The newest snapshot is `db/migrations/meta/0029_snapshot.json`. Migrations 0030-0036 were hand-written with no
    snapshot: `0029_snapshot.json` has 0 mentions of `game_string_contexts`, `excluded_reason` or
    `game_knowledge_source_observations`, but the schema declares them (`db/schema/glossary.ts:24`,
    `db/migrations/0036_game_string_contexts.sql:1-8`).
  - Objects that exist only in SQL and not in `db/schema`: the `pg_trgm` GIN indexes
    (`0006_search_and_pagination_indexes.sql:15-34`), the partial HNSW expression index (`0020_...sql:3-7`) and three
    more trigram indexes that live **only** in an ops script (finding M7). `grep '.using(\|hnsw\|gin'` over
    `db/schema` returns nothing.
  - `package.json:15` `db:generate` and `package.json:17` `db:push` (`drizzle-kit push`) are exposed;
    `drizzle.config.ts` points both at the live `DATABASE_URL`.
- Why it matters: any schema-touching refactor step that runs `npm run db:generate` gets a migration that recreates
  all of 0030-0036, because drizzle-kit diffs against the 0029 snapshot. On the live DB those statements either fail
  or, worse, get "fixed" by hand. `db:push` diffs the live DB against `db/schema` and proposes dropping every trigram
  index and the HNSW index. Dropping them is not data loss, but search and RAG fall back to full scans over 167k
  rows plus the 4096-d tables.
- Recommended step:
  1. Rebaseline: in a scratch branch, run `drizzle-kit generate` against the current schema. Check that the generated
     SQL contains exactly the 0030-0036 deltas and nothing else. Then replace the SQL body with `SELECT 1;` (the
     repo's existing no-op pattern, `0019_dictionary_reference_subvector_hnsw.sql:1-4`) and keep the snapshot. From
     then on, `generate` emits only real changes.
  2. Declare the SQL-only indexes in the schema (`index(...).using('gin', sql\`... gin_trgm_ops\`)`,
     `index(...).using('hnsw', sql\`(subvector(embedding,1,512)::vector(512)) vector_cosine_ops\`).where(...)`; check
     the exact drizzle 0.45 API before writing). Generate must then emit nothing for them, which proves the
     declaration matches the live object.
  3. Remove the `db:push` script, or replace it with a script that refuses unless `DATABASE_URL` points at a
     throwaway DB. Nobody uses it: it appears in no doc, script or workflow in the repo.
- **Verification:** downgraded to medium (real hazard, but no data loss and not silent). Facts check out: newest snapshot is 0029, which has 0 mentions of `game_string_contexts`, `excluded_reason` and `game_knowledge_source_observations`; `db/schema` has no `.using(`/`hnsw` index (the literal grep for `gin` does match words like "original", so "returns nothing" is loose). But `drizzle.config.ts` sets `strict: true`, so `db:push` asks for confirmation before executing; a regenerated 0030-0036 migration uses plain `CREATE TABLE` and would fail and roll back inside the single migrator transaction; dropped indexes are rebuildable. Combined with M6 it is still worth wave 1.

### H4. Hard deletes cascade into version history and semantic memory, and one route can wipe a whole file

- Severity: **high** · Effort: **M** (behavior change, so a separate PR, not part of the refactor)
- Evidence:
  - `app/api/workspace/strings/bulk-delete/route.ts:17-27,42-48`: body `{"scope":"all"}` with no filters is valid
    and calls `bulkDeleteWorkspaceStringsByFilter`.
  - `services/workspace.service.ts:348-354`: no `fileId` means the default workspace file;
    `:3064-3085` deletes every row matching the scope (so the whole default file). `:3083-3084` keeps an
    unconditional `tx.delete(translations)` branch (it is currently unreachable because
    `buildWorkspaceScopeWhere`, `:398-405`, always returns a clause).
  - Cascades: `db/schema/translationVersions.ts:18` (`onDelete: 'cascade'`),
    `db/schema/semanticTranslationMemory.ts:22`, `db/migrations/0024_rare_korvac.sql:64` (`rag_retrieval_traces` …
    `ON DELETE cascade`). Other hard-delete paths: `services/workspace.service.ts:2957`, `:3025`,
    `services/project.service.ts:905` (`deleteProjectCascade`).
  - The only trace left is one `audit_log` row with a count (`services/workspace.service.ts:3087-3100`). The deleted
    text and its version history are gone.
- Why it matters: this is the single biggest data-loss path for approved translations. One request removes the rows
  **and** the history that could have rebuilt them. The only recovery is the last verified dump.
- Recommended step: (a) during the refactor, keep these functions byte-for-byte or covered by a test, and turn the dead
  unconditional branch into `throw` (no reachable behavior change). (b) In a separate PR, before the delete, copy the
  deleted rows plus their `translation_versions` into an archive table inside the same transaction (or switch to a
  soft-delete status). Then require an explicit count confirmation for `scope: 'all'`.
- **Verification:** confirmed. `app/api/workspace/strings/bulk-delete/route.ts:17-27,42-48` accepts `{"scope":"all"}` with empty filters; `services/workspace.service.ts:348-354` falls back to the default file, `:3082` deletes with the scope where, `:3084` is the unconditional `tx.delete(translations)` (unreachable because `buildWorkspaceWhereClause` at `:683` always pushes `buildWorkspaceScopeWhere`, `:398-405`). Cascades at `db/schema/translationVersions.ts:18`, `semanticTranslationMemory.ts:22`, `0024_rare_korvac.sql:64`; other deletes at `:2957`, `:3025`, `project.service.ts:905` match. It is a user-initiated feature, but high is fair because history goes with the rows.

### M1. Scripts write approved rows without versioning, audit or semantic-memory updates

- Severity: **medium** · Effort: **S**
- Evidence: `scripts/qa/check-glossary-violations.ts:63-73` (with `--apply`) sets `status = 'needs_review'` on rows
  that may be `approved`, one `db.update` per row. There is no transaction, no `version` bump, no
  `translation_versions` row, no `audit_log` row and no `scheduleSemanticRemoval`. The service path does all of that
  (`services/workspace.service.ts:3354-3409`). The search uses `ilike('%term%')` with the term not escaped
  (`:45-46`), so `%` or `_` in a glossary term widens the match.
- Why it matters: demoted rows keep feeding retrieval as approved memory, and the change cannot be traced or undone
  through version history.
- Recommended step: extract a shared `transitionTranslationStatus(tx, ids, nextStatus, editSource, editedBy)` from the
  three bulk functions (see M2). Make this script and the other direct writers (`app/api/debug/seed/route.ts:67-75`,
  `app/api/workspace/migrate-imports/route.ts:239`) call it, or at least write version and audit rows. Escape LIKE
  wildcards.
- **Verification:** confirmed, one example overstated. `scripts/qa/check-glossary-violations.ts:45-47,63-73` match (unescaped `ilike`, per-row update to `needs_review`, no transaction/version/audit/semantic removal; dry run unless `--apply`). The service path does write versions, audit and `scheduleSemanticRemoval` (`services/workspace.service.ts:3395-3408`). `app/api/debug/seed/route.ts:67-75` only reassigns `projectId`/`fileId` on orphans and does not change status or text, so it is not the same problem; `migrate-imports/route.ts:239` does write `vietnameseText`.

### M2. Bulk approve and unapprove read then write with no row lock or version guard, one UPDATE per row

- Severity: **medium** · Effort: **M**
- Evidence: `services/workspace.service.ts:3129-3169` (approve) and `:3328-3366` (unapprove) select the rows, compute
  `version + 1` in JS, then run `UPDATE ... WHERE id = $1` once per row (up to 1000 ids,
  `app/api/workspace/strings/bulk-approve/route.ts:9`). The undo path already does it right:
  `revertBulkApproval` guards with `status = 'approved' AND version = approvedVersion` in the `WHERE`
  (`:3252-3268`). Auto-approve is non-atomic across rows by design (`services/translation-suggestions.service.ts:2901-2950`).
- Why it matters: under READ COMMITTED, an editor save between the select and the update makes the bulk write a
  stale version. The unique `(translation_id, version)` (`db/schema/translationVersions.ts:26`) then aborts the
  **whole** batch, so nothing is corrupted, but a 1000-row approve fails intermittently. 1000 round trips inside one
  transaction also hold row locks for the whole loop.
- Recommended step (behavior-preserving): one set-based statement,
  `UPDATE translations SET status='approved', version=version+1, ... WHERE id = ANY($ids) AND status <> 'approved' RETURNING id, version, vietnamese_text, <old status via CTE>`,
  then insert versions and audit rows from `RETURNING`. Keep the output shape (`previousStatuses` comes from a CTE
  `SELECT ... FOR UPDATE`). Pin it first with a test that compares the version, audit and semantic-schedule rows
  before and after.
- **Verification:** confirmed. `services/workspace.service.ts:3129-3169` selects then runs one `UPDATE ... WHERE id` per row with `version + 1` computed in JS; `revertBulkApproval` guards on `eq(translations.version, entry.approvedVersion)` (`:3265`); the unique index is `db/schema/translationVersions.ts:26`; the route caps at 1000 ids (`bulk-approve/route.ts:9`). The "behavior-preserving" label on the recommended step conflicts with the wave table, which rightly puts M2 under behavior changes.

### M3. Semantic memory and context search has no ANN index, and vector SQL is copied around

- Severity: **medium** · Effort: **S** (centralize) / **L** (new ANN index)
- Evidence: `services/semantic-memory.service.ts:421` and `:673`, and `services/context.service.ts:359,362`
  hard-code `::vector(4096)`. `services/game-knowledge.service.ts:98` uses untyped `::vector` and a bare column
  name `embedding`. Only `services/dictionary-reference-memory.service.ts:3044-3054` uses the shared constants from
  `lib/embedding-config.ts`. `semantic_translation_memory`, `translation_contexts` and `game_knowledge_base` have no
  vector index (`db/schema/semanticTranslationMemory.ts:43-53`, `db/schema/contexts.ts:39`,
  `db/schema/gameKnowledgeBase.ts:126-137`). pgvector HNSW cannot index more than 2000 dimensions, which is why
  dictionary references use the 512-d subvector.
- Why it matters: every semantic-memory lookup is an exact scan over 4096-float rows. Its cost grows with the approved
  set, which is now about 167k rows. The copied casts mean a future dimension change has to touch five places, and the
  untyped one gives no error if dimensions drift.
- Recommended step: refactor wave: one `lib/vector-sql.ts` with `cosineDistance(column, vec)` and
  `annCosineDistance(column, vec)` built from `EMBEDDING_VECTOR_SQL_TYPE` / `EMBEDDING_VECTOR_ANN_SQL_TYPE`, used by
  all four services (pure, same SQL text, testable with `toSQL()`). A separate perf PR, measured with `EXPLAIN ANALYZE`
  first, could add the 512-d subvector HNSW index on `semantic_translation_memory`, the same way as 0020.
- **Verification:** confirmed. `services/semantic-memory.service.ts:421,673` and `services/context.service.ts:359,362` hard-code `::vector(4096)`; `services/game-knowledge.service.ts:98` uses bare `embedding` and untyped `::vector`; no `hnsw`/`ivfflat` index in any migration except 0019/0020 on `dictionary_reference_embeddings`; the semantic-memory schema indexes (`:43-53`) are all btree.

### M4. The HNSW partial index is tied to literals that the code reads from env and constants

- Severity: **medium** · Effort: **S**
- Evidence: `db/migrations/0020_dictionary_reference_subvector512_hnsw.sql:6-7` puts
  `embedding_model = 'qwen3-embedding:8b' AND embedding_input_version = 'dictionary-embedding-text-hygiene-v8-qwen3-4096'`
  in the index predicate. The queries filter on `env.OLLAMA_EMBED_MODEL`
  (`services/dictionary-reference-memory.service.ts:3076`) and `DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION`
  (`:48`, `:1229-1233`). Nothing in `services/` or `scripts/` checks index usage (no `EXPLAIN` anywhere).
- Why it matters: a model or input-version bump stops the planner from using the index, with no error, and RAG
  latency jumps.
- Recommended step: add a read-only check to `rag-health` that runs
  `EXPLAIN (FORMAT JSON)` on the ANN query and reports when the plan uses no `Index Scan using idx_dictionary_reference_embeddings_qwen3_v8_subvector512_hnsw`.
  Also add a code comment on the constant that names the migration.
- **Verification:** confirmed. `0020_...sql:6-7` hard-codes the model and input version; the query filters on `env.OLLAMA_EMBED_MODEL` (default `''`) and `DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION` (`services/dictionary-reference-memory.service.ts:48`, `:1229-1233`); no `EXPLAIN` in `services`, `scripts` or `lib`. Extra point: the model is sent as a bind parameter, so a generic plan cannot prove the partial-index predicate either, which makes the health check more useful.

### M5. Migrations are never replayed on a fresh database in CI

- Severity: **medium** · Effort: **M**
- Evidence: `.github/workflows/ci.yml:71-79`: the test step sets `DATABASE_URL` to a port where nothing listens
  ("the tests never connect"). There is no `services: postgres` job. H1 and H2 have gone unnoticed since 2026-05-08.
- Why it matters: the refactor will move code that the schema imports. Without a fresh-DB replay, nothing proves that
  `db/schema` and the migration chain still agree.
- Recommended step: add a CI job with `pgvector/pgvector:pg16` as a service that runs `npm run db:migrate` on an empty
  DB, then `drizzle-kit check`, then (after H3) `drizzle-kit generate` into a temp folder and assert that it is empty.
  It needs no live data and touches no live DB.
- **Verification:** confirmed. No `services:`, `postgres` image or `db:migrate` in any workflow; the only DB reference is the dummy `DATABASE_URL` at `.github/workflows/ci.yml:76`.

### M6. `docker compose up` applies pending migrations to the live database without a backup gate

- Severity: **medium** · Effort: **S**
- Evidence: `docker-compose.yml:37-50`: the `init-db` service runs `npm run db:setup` =
  `db:init && db:migrate && db:seed-prompts` (`package.json:13`) on every `compose up`. `db/migrate.ts:12-22` has no
  precondition. (The prompt seed is safe: it keeps existing rows unless `--force`, `db/seed-prompt-configs.ts:38-43`.)
- Why it matters: a refactor PR that adds a migration gets it applied to the 167k-row DB on the next local
  `compose up`, before anyone has taken a dump.
- Recommended step: `db/migrate.ts` should first compute the pending set (journal vs `__drizzle_migrations`). If any
  migration is pending, it refuses unless a verified dump (`*.dump` + `.sha256`, as written by `backup-db.ps1`)
  newer than N hours exists, or `MIGRATE_WITHOUT_BACKUP=1` is set. It should also print the pending list and exit 0
  when nothing is pending.
- **Verification:** confirmed. `docker-compose.yml:37-50` runs `npm run db:setup` against the compose `db` service, app and worker wait for `init-db` (`:133`, `:225`), and `db/migrate.ts:6-22` calls `migrate()` with no precondition. Prompt seed keeps existing rows (`db/seed-prompt-configs.ts:38-43`).

### M7. Three trigram indexes exist only in an ops script

- Severity: **medium** · Effort: **S**
- Evidence: `scripts/ops/ensure-workspace-performance.ts:5-30` creates `idx_translations_string_key_trgm`,
  `idx_translations_english_text_trgm`, `idx_translations_ai_suggestion_trgm` (and repeats two from 0006) with
  `CREATE INDEX CONCURRENTLY`. No migration has them.
- Why it matters: a restored or fresh DB lacks them, so workspace search there is slower than on the live DB and
  benchmarks are misleading. They are the indexes `db:push` would drop (H3).
- Recommended step: add a migration with the same three statements using `IF NOT EXISTS` (no `CONCURRENTLY`, because
  the migrator runs inside a transaction). On the live DB it does nothing. On a fresh DB it builds them. Keep the ops
  script for live rebuilds.
- **Verification:** downgraded to low (only fresh databases are affected). `scripts/ops/ensure-workspace-performance.ts:5-30` matches and no migration creates `idx_translations_string_key_trgm`, `_english_text_trgm` or `_ai_suggestion_trgm`. It repeats three 0006 indexes, not two. A restore from the verified `pg_dump` keeps these indexes, so the "restored DB lacks them" part is wrong; the gap is fresh and CI databases, and the `db:push` drop risk is already covered by H3.

### L1. Redundant indexes on hot tables

- Severity: **low** · Effort: **S**
- Evidence: `db/schema/translations.ts:131-136` `idx_translations_instance_scope_file` has exactly the columns of
  unique `uq_translations_instance_scope_file` (`:95-100`). `idx_translations_file_source_scope` (`:128`) is a prefix
  of `idx_translations_file_status` (`:119-124`). `idx_translations_target_locale` (`:109`) is on a column that
  defaults to one value. `db/schema/translationVersions.ts:27` is a prefix of the unique index at `:26`.
  `db/schema/semanticTranslationMemory.ts:47-48` puts btree indexes on unbounded text, which is subject to the
  btree row-size limit (about 2.7 kB). `translations` carries about 21 indexes counting the trigram ones.
- Why it matters: every bulk approve updates `status`, which is in several indexes, so no HOT updates and more write
  amplification and WAL. A very long string in memory can fail its insert.
- Recommended step: not during the refactor. Later, after `select indexrelname, idx_scan from pg_stat_user_indexes where relname in ('translations','translation_versions','semantic_translation_memory')`
  over a few weeks, drop only the exact duplicates with `DROP INDEX CONCURRENTLY` (an ops step, then a migration
  with `IF EXISTS`).

### L2. `translations.status` is free text with no CHECK constraint

- Severity: **low** · Effort: **S**
- Evidence: `db/schema/translations.ts:70` (`text('status').$type<TranslationStatus>()`). `grep CHECK db/migrations`
  returns nothing. The allowed values live only in `types/index.ts:2` (`TRANSLATION_STATUSES`).
- Why it matters: scripts and raw SQL (M1) can write any string. Approval logic compares with `'approved'`, so a typo
  silently drops rows out of export and memory.
- Recommended step: read-only `select status, count(*) from translations group by 1`. Then add a migration with
  `ADD CONSTRAINT ... CHECK (status IN (...)) NOT VALID; VALIDATE CONSTRAINT ...` built from the same list.

### L3. `project_id` and `file_id` are still nullable, and NULL `file_id` weakens two unique indexes

- Severity: **low** · Effort: **M**
- Evidence: `db/schema/translations.ts:18-23` ("Batch 1 keeps projectId/fileId nullable ... A later migration can
  harden these") and `:41-42`. The unique indexes at `:95-105` include `file_id`, and Postgres treats NULLs as
  distinct. `app/api/debug/seed/route.ts:61-75` still repairs orphan rows.
- Why it matters: rows with NULL `file_id` can duplicate the same `(instance_id, scope)` / `(source_id, locale)`.
- Recommended step: read-only `select count(*) from translations where project_id is null or file_id is null`. If the
  count is 0, add a later migration with `SET NOT NULL` (it takes a brief ACCESS EXCLUSIVE lock; run it with the
  backup procedure).

### L4. Raw SQL fragments hard-code table and column names

- Severity: **low** · Effort: **S**
- Evidence: `services/workspace.service.ts:408-412` (`from "translation_suggestions" ts where ts."translation_id"`),
  `services/dictionary-reference-memory.service.ts:3080` (`from "lot51_string_sources" lss`),
  `services/game-knowledge.service.ts:98` (bare `embedding`). There are about 180 `sql\`` templates in
  `dictionary.service.ts` (57), `dictionary-reference-memory.service.ts` (56), `workspace.service.ts` (46) and
  `pack-sync.service.ts` (22). `sql.raw` is used only with constants (`dictionary-reference-memory.service.ts:3045-3053`),
  so there is no injection.
- Why it matters: a column rename in the schema still typechecks and breaks these fragments only at runtime.
- Recommended step: while moving these files, interpolate `${table}` and `${table.column}` inside the `sql` templates
  (same SQL text). Do not convert the raw SQL to the query builder; keep its plans.

### L5. A read path holds a transaction and uses a second pool connection

- Severity: **low** · Effort: **S**
- Evidence: `services/workspace.service.ts:1871-1872` opens `db.transaction` only to run
  `set local max_parallel_workers_per_gather = 0`. Inside it, `resolveWorkspaceAssignment` queries through the global
  `db` (`:357`), not `tx`. The pool has 10 connections (`db/index.ts:36`).
- Why it matters: each workspace list request takes 2 connections. Under parallel workers it can exhaust the pool.
- Recommended step: pass `tx` into `resolveWorkspaceAssignment` (an optional executor parameter). The behavior stays
  the same.

## What NOT to touch during the refactor

- **Applied migration files and their journal entries** (0000-0036): no renames, no squash, no reformatting, no
  `when` edits. The hash of applied SQL is stored in `__drizzle_migrations`. Tests also read some files by name
  (`scripts/test-dictionary-import-hardening.ts:50-51`, `scripts/test-glossary-matching.ts:21`).
- **The `vector(4096)` type and `EMBEDDING_VECTOR_DIMENSIONS`**: a dimension change is a destructive migration. The
  precedent is `0018_qwen3_embedding_4096.sql:1-14`, which runs `DELETE FROM semantic_translation_memory` and three
  other tables before `ALTER TYPE`.
- **The HNSW predicate literals and `DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION`** (M4).
- **FK names declared with `foreignKey({ name })`** (`dictionaryReferenceEmbeddings.ts:40`,
  `dictionaryReferenceIndexFailures.ts:45`, `lot51StringSources.ts:37`, `projectSourceStrings.ts:44`,
  `ragEvaluationCases.ts:50`). Migrations 0021, 0024, 0025 and 0027 exist only to stop the drop/re-add churn that
  auto-generated names longer than 63 characters caused. Renaming them brings it back, with a full FK validation scan
  on `lot51_string_sources`.
- **`revertBulkApproval`** (`services/workspace.service.ts:3238-3309`): its guarded `WHERE` is the correct pattern.
  Copy it; do not "simplify" it.
- **Cascade rules** (`onDelete`): changing them is a behavior change for H4, not a refactor.
- **`db/index.ts` connection settings** and the module-level `db` singleton. Workers, routes and scripts all import it.
- No `db:push`, no `db:generate` against the live DB, and no `DROP INDEX` until H3 and the measurement in L1 are done.

## Mandatory backup and verify procedure before any schema change

Apply this to every PR that adds a migration or runs DDL/bulk DML on the live database:

1. **Freeze writers:** stop `worker` and any running `ops:*` run (`docker compose stop worker`). Record what was
   stopped. Make sure no bulk approve or import job is running (`sims4_ops_list_jobs` or the ops page).
2. **Full verified dump:** run
   `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\ops\backup-db.ps1 -VerifyRestore -Purpose PreMigration`.
   Use a **full** dump, not `-Slim`: it must include `semantic_translation_memory`. Accept it only if the
   `<file>.sha256` exists. That proves the TOC check and the throwaway restore with row-count comparison passed.
3. **Baseline snapshot (read-only):** save the output of
   `select status, count(*), md5(string_agg(id::text||':'||version||':'||md5(vietnamese_text), ',' order by id)) from translations group by status;`,
   `select count(*), max(id) from translation_versions;`, `select count(*) from semantic_translation_memory;` and
   `select id, created_at from drizzle.__drizzle_migrations order by id;` next to the dump.
4. **Rehearse on the restore:** restore the dump into a scratch database (same container, different DB name). Run
   `DATABASE_URL=<scratch> npm run db:migrate` there first, and time it (the migrator holds one transaction, so this
   is the lock window). Then run the queries from step 3 on the scratch DB: the approved-row checksum must be
   identical unless the migration is meant to change rows.
5. **Apply to live** only after step 4 passes, with writers still stopped. Run `npm run db:migrate` once. Do not let
   `compose up` apply it by side effect (M6).
6. **Read back:** rerun the step-3 queries on live and diff them against the baseline: same approved count and same
   checksum, `translation_versions` count not lower, and one new `__drizzle_migrations` row per new migration. Then
   run `npm run test:rag-quality` and open the workspace once.
7. **Keep the dump** until the next verified full dump exists (`-Keep` is never applied to `PreMigration`). Log the
   dump path in the PR.
8. **Rollback** = stop app and worker, `pg_restore` the step-2 dump into a fresh DB, swap `DATABASE_URL`. Never write
   hand-made "down" SQL against the live DB.

## Suggested refactor waves (database)

| Wave | Content | Risk to live data | Gate |
|---|---|---|---|
| 0. Facts | Read-only checks from H1, H2, L2, L3 (`__drizzle_migrations`, `pg_enum`, status and NULL counts, `pg_stat_user_indexes`). Record the results in this doc. | none | queries only |
| 1. Guard rails | H1 journal unit test (monotonic `when`, no orphan files); M5 CI job replaying migrations on empty pgvector; remove `db:push` (H3.3); M6 pending-migration + backup gate in `db/migrate.ts`. | none (no live DDL) | CI green on fresh DB |
| 2. Migration hygiene | H2 enum repair migration + delete orphan; H1 repair migration if wave 0 found skipped entries; M7 trigram migration; H3 rebaseline snapshot (no-op SQL) and declare GIN/HNSW indexes in the schema. | low: every statement idempotent, no-op on live | full backup procedure; `drizzle-kit generate` emits nothing afterwards |
| 3. Code-only refactor | M3 `lib/vector-sql.ts`; L4 interpolate table refs in raw SQL; L5 pass `tx`; extract `transitionTranslationStatus` shared by bulk approve, unapprove and undo with the current per-row semantics (tests pin versions, audit and semantic-schedule output); M1 scripts call it. | none (no schema change) | `npx tsc --noEmit` + unit tests + snapshot tests comparing generated SQL text (`.toSQL()`) before and after |
| 4. Behavior changes (separate PRs, not the refactor) | M2 set-based guarded bulk approve; H4 archive/soft-delete + confirmation for `scope: 'all'`; L2 status CHECK; L3 NOT NULL; M3 semantic-memory ANN index; M4 index-usage health check; L1 index drops after measurement. | medium | full backup procedure, rehearsal on restore, read-back diff |

## Verification summary

Adversarial pass on 2026-12-14 at the same commit, code and `node_modules` only (no database query was run, so every "(needs a read-only check)" item stays open). Every high and medium finding was reopened at its cited lines; the low findings were not rechecked.

| Finding | Original | Verdict |
|---|---|---|
| H1 | high | confirmed, understated: 5 backward journal entries (0014, 0016, 0024, 0025, 0026), not 3 |
| H2 | high | confirmed |
| H3 | high | downgraded to medium (`strict: true` prompts on push; a duplicate generated migration fails and rolls back) |
| H4 | high | confirmed |
| M1 | medium | confirmed (the debug seed route is not a status writer) |
| M2 | medium | confirmed |
| M3 | medium | confirmed |
| M4 | medium | confirmed |
| M5 | medium | confirmed |
| M6 | medium | confirmed |
| M7 | medium | downgraded to low (a `pg_dump` restore keeps the indexes; only fresh DBs lack them) |

Totals: 11 checked, 9 confirmed, 2 downgraded, 0 refuted, 0 unverified at code level. Wave 0 should add 0025 and 0026 to the H1 `__drizzle_migrations` comparison (expected `created_at` 1778266488672 and 1778269517710).

## Wave-0 facts

Recorded by W0-06 on 2026-12-14 (UTC 11:48) against `origin/main` `c85ffa1` (tag `refactor-base`). Every query ran in
one `BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY` session on the live `sims4_translation_hub` with no other session
connected (`pg_stat_activity` count 0 before the session and again before `sims4-db` was stopped). No row was written.
The raw output is kept next to the dump (`<dump>.w006-facts.txt`). No other wave edits this section, except additions to
its "FREEZE task inventory" subsection (W3-06, or a docs PR after `FREEZE` step 2 found a new task).

### Live stack and image

- Compose project name: `sims4-translation-hub` (`docker compose ls -a`; config files `docker-compose.yml` plus
  `docker-compose.override.yml` in the main checkout).
- State at the start of W0-06: all five containers (`sims4-db`, `sims4-redis`, `sims4-web`, `sims4-worker`,
  `sims4-init-db`) were already stopped. W0-06 started only `sims4-db` and stopped it again at the end.
- `sims4-translation-hub:local` is image `sha256:f60870879a9bff8080d79a2a75ce74f4f3536a05ea28f81bef84838a9ff1a71b`
  (built 2026-12-14 05:24 UTC, no `org.opencontainers.image.revision` label).
- The stopped `sims4-web`, `sims4-worker` and `sims4-init-db` containers were created from an older build,
  `sha256:f2c706cfcf8ff12f77817ed7c4ed712849149621662e5611dfaefbdb7bab7c34`, which is no longer in the image store
  (containerd snapshotter keeps the containers' layers). So `:local` has never run as web or worker. For D1,
  `DEPLOY` step 3's `pre-D1` tag captures `f60870879a9b`, not the image the containers last ran; an app rollback to
  the exact last-run image is only possible by `docker start` of the old containers before D1 recreates them.
- `sims4-init-db` last started 2026-12-14T03:27:13Z (`DEPLOY` step 1 compares against this).

### FREEZE task inventory

- Scheduled tasks matching `sims4|translation-hub|s4hub` in the action (and in the task name): one,
  `\Sims4Hub-DbBackup`, action `powershell.exe -NoProfile -ExecutionPolicy Bypass -File
  "C:\Users\User\dev\lab\sims4-translation-hub\scripts\ops\backup-db.ps1" -Slim -Keep 2 -StartDb -VerifyRestore`
  (next run 2026-12-21 12:15 local). It reads only, but `-StartDb` starts `sims4-db` with `docker compose up -d
  db`, so `FREEZE` disables it.
- Supervisor scripts under `Documents\ops` that name the hub URL or the repo path: none. Searched every
  `.ps1/.mjs/.js/.ts/.cmd/.bat/.py/.sh/.vbs` outside `Documents\ops\backups` for `sims4-translation-hub`,
  `SIMS4_HUB_URL`, `localhost:3000`, `127.0.0.1:3000`, `sims4-hub`, `s4hub`. The scripts under
  `Documents\ops\home-pc\sims4\` (`Pull-GameStrings.ps1`, `compare_game_strings.py`, `s4cl-override-test.ps1`,
  `Start-WithHome.ps1`, `remote-control\*`) work on the home game install, not the hub. The R3 night supervisor
  (`r3/night-screen.ps1`, started by hand, never a task) is not on disk any more; the R3 run closed 2026-12-13.
- Other callers seen running (not tasks): the MCP server `node mcp\sims4-hub-mcp-server\dist\index.js` from the main
  checkout. It reaches the DB only through web, so `FREEZE` step 4 (web stopped) covers it. No `ops:*` or
  `tsx scripts/` process was running.
- W3-06 outside-caller check (2026-12-16): the same filter and search, plus a read of every non-Microsoft task's
  action, find no new task and no supervisor: `\Sims4Hub-DbBackup` is still the only task, and no script under
  `Documents\ops` runs an ops CLI (`npm run ops:*` or `scripts/ops/*.ts`). The list, with the flags the task passes
  (`-Slim -Keep 2 -StartDb -VerifyRestore`, checked against the `backup-db.ps1` params by `tests/ops-cli-flags.test.ts`),
  is `outsideCallers` in `tests/fixtures/ops-cli/inventory.json`.

### Pinned baseline dump (RefactorBase)

- The pinned base is now `D:\dev-cold\Sims4Hub_PreDeploy_2026-12-16_v2.dump` (D2 pre-deploy dump, data of
  2026-12-16), 9,722,023,714 bytes, sha256 `b3f35c02811599e187b71af8b9c5869ed91c2cffe25993781b6f47bc3de18ff9`
  (`.sha256` present). Full dump, not slim; `-VerifyRestore` passed (TOC 385 entries, 31 with data; approved 167,546).
  Its step-3 result is next to it as `<dump>.baseline.txt`: approved 167,546, md5 `a7106a19cea6fdbae57b733a07a58cf9`;
  `translation_versions` 1,260,315, max id 1,260,453; `semantic_translation_memory` 167,543; 38 migration rows. The
  tables below are still the W0-06 facts of 2026-12-14.
- `Sims4Hub_PreDeploy_2026-12-16_v2.dump.pin` keeps the dump out of the `-Keep` and `-KeepTotal` rotation of
  `backup-db.ps1`. Delete the `.pin` file only after W10-01 merges; the next run then rotates the dump like any other.
- The original W0-06 dump below is lost: it is no longer in `D:\dev-cold` (cause unknown, the backup log shows no
  deletion). Its facts are kept as the record of what W0-06 measured.
- `D:\dev-cold\Sims4Hub_RefactorBase_2026-12-14_v1.dump` (lost), 9,720,311,753 bytes, sha256
  `248c2bfac5d520440d543c65065e0744a9ca8f47fda5373715c3aafca16afade`. Full dump, not slim;
  `-VerifyRestore` passed (TOC 381 entries, 30 with data; restore 447 s; row counts equal for `translations`
  167,546, `project_files` 114, `lot51_string_sources` 3,408,906, `glossary` 402, `translation_versions` 1,243,111,
  approved 167,546). Dump time 1,173 s.
- Full dumps are now about 9.7 GB, not the 7 GB `SPACE-CHECK` assumes; at the W0-06 check `D:` had 141.6 GB free
  (need at least 3 x 9.7 + 10 = 39 GB).

### Program baseline (`STEP3`)

| Query | Result |
|---|---|
| `translations` by status, approved checksum | `approved` 167,546, md5 `e2c17e1b1f2d21ffc087de721268191b` (no other status exists) |
| `translation_versions` count, max id | 1,243,111, 1,243,249 |
| `semantic_translation_memory` count | 167,543 |
| `drizzle.__drizzle_migrations` | 37 rows, ids 1-28 and 33-41 (29-32 are sequence gaps), last `created_at` 1779458400000 |

### H1: `__drizzle_migrations` versus the journal

- 37 rows for 37 journal entries; every journal `when` has exactly one row, including the five backward entries:
  0014 `1778073507731` (row 15), 0016 `1778097253446` (row 17), 0024 `1778180838548` (row 25), 0025
  `1778266488672` (row 26), 0026 `1778269517710` (row 27). Rows are in journal order, so each backward entry was
  applied in the same migrator run as its predecessor. So the migrator skipped no journal entry on live, and the H1
  journal order itself needs no repair. That does not mean every migration's objects are on live: five indexes from
  0006 and 0020 are absent (see "Objects from applied migrations that are absent on live"), so W4-03 does have work.
  The H1 risk stays for a future entry with a `when` below the maximum (W0-07 test).
- Hash check (sha256 of the file at `c85ffa1`, LF or CRLF line endings): 35 rows match (8 of them the CRLF form). Two
  do not match either form or any trailing-whitespace/BOM variant: 0028 `upload_upsert_knowledge_hardening` (row 33)
  and 0031 `game_knowledge_source_observations` (row 36). The SQL applied on live differs from the file in git; the
  origin is unknown (each file has one commit in the visible history, `ce82514` and `28c18be`, and the live FK names
  follow drizzle-kit naming, which points to generated SQL or `db:push` rather than an edit after apply). The migrator
  never rechecks hashes, so nothing fails today, but the applied SQL of those two is not in git:
  `tests/fixtures/db/live-schema-objects.json` (names, constraint definitions, column types, not-null and defaults) is
  the reference for what exists, and W0-08b's fresh-replay diff is where a difference would show.
- The four FKs that 0028 and 0031 create by name are not on live under those names. Live has the same columns covered
  by drizzle-kit-named FKs (names cut at 63 bytes), each `ON DELETE SET NULL` as the files intend:

  | Migration name (absent on live) | Live name | Live definition |
  |---|---|---|
  | `fk_translations_last_target_import_run` (0028) | `translations_last_target_import_run_id_source_import_runs_id_fk` | `FOREIGN KEY (last_target_import_run_id) REFERENCES source_import_runs(id) ON DELETE SET NULL` |
  | `fk_gkb_last_import_run` (0028) | `game_knowledge_base_last_import_run_id_source_import_runs_id_fk` | `FOREIGN KEY (last_import_run_id) REFERENCES source_import_runs(id) ON DELETE SET NULL` |
  | `fk_gkso_knowledge_id` (0031) | `game_knowledge_source_observations_knowledge_id_game_knowledge_` | `FOREIGN KEY (knowledge_id) REFERENCES game_knowledge_base(id) ON DELETE SET NULL` |
  | `fk_gkso_import_run_id` (0031) | `game_knowledge_source_observations_import_run_id_source_import_` | `FOREIGN KEY (import_run_id) REFERENCES source_import_runs(id) ON DELETE SET NULL` |

  Both files guard with `pg_constraint WHERE conname = 'fk_...'`, which does not match the live names. Replaying that
  SQL on a live-shaped database (for example a SCRATCH restore of the pinned dump) adds a second FK on each column.
  W0-08b and W4-03 treat these names as a known gap. The column defaults 0028 sets (`source_import_runs.mode` `'merge'`,
  `last_import_state` `'unchanged'`, `knowledge_lifecycle` `'active'`) are on live as written.

### Objects from applied migrations that are absent on live

Every `CREATE INDEX` and `ADD CONSTRAINT` name in the journaled migrations (minus later `DROP INDEX`/`DROP CONSTRAINT`
and renames) was diffed against the fixture: 145 index names, 5 absent; 17 named constraints, 4 absent (the FKs above).
The TOC of the pinned dump has none of the 5 indexes either, and no code outside `db/migrations` drops them.

| Index (absent on live) | Source migration | Impact |
|---|---|---|
| `idx_glossary_english_term_trgm` | 0006 `search_and_pagination_indexes` | glossary has 402 rows; trigram search there scans, cheap |
| `idx_glossary_vietnamese_term_trgm` | 0006 | same |
| `idx_semantic_translation_memory_english_text_trgm` | 0006 | 167,543 rows; `ILIKE`/similarity search scans; build likely tens of MB (the comparable `idx_translations_ai_suggestion_trgm` is 14 MB) |
| `idx_semantic_translation_memory_vietnamese_text_trgm` | 0006 | same |
| `idx_dictionary_reference_embeddings_qwen3_v8_subvector512_hnsw` | 0020 `dictionary_reference_subvector512_hnsw` | partial HNSW on `subvector(embedding, 1, 512)`; live has no ANN index on `dictionary_reference_embeddings` at all (only btree), so dictionary ANN queries scan the 4096-d table. Build cost not measured (row count under the predicate unknown) |

The other indexes from 0006 (`idx_lot51_string_sources_*_trgm`, `idx_translations_vietnamese_text_trgm`) exist, so
the four were removed or never built on live, not skipped with the whole migration. Decisions: W4-03 restores the four
0006 trigram indexes (`CREATE INDEX CONCURRENTLY IF NOT EXISTS`, cheap) and either rebuilds the HNSW index or records
an owner decision first, given its build time on the 4096-d table; W4-04 declares the HNSW index in `db/schema` from
the migration definition, not "the live definition", until live has it. The audit Context line "the only ANN index is
a partial HNSW index" describes the migrations, not live.

### H2: `sims_pack_type` labels

`base_game, expansion, game_pack, stuff_pack, kit, creator_kit, extra_content, unknown` (sort order 1-8). `free_pack`
is absent: the live enum was renamed by hand, so W4-01's guarded rename is a no-op on live. Rows by `pack_type`:
`base_game` 1, `expansion` 21, `extra_content` 7, `game_pack` 12, `kit` 60, `stuff_pack` 19.

### L2, L3: status and NULL counts

- `translations.status`: only `approved` (167,546 rows). A CHECK constraint built from `TRANSLATION_STATUSES` would
  validate.
- `project_id` NULL: 0; `file_id` NULL: 0; either NULL: 0. `SET NOT NULL` would succeed on live today.

### M7: trigram indexes from `ensure-workspace-performance.ts`

All six exist with `indisvalid = true` and `indisready = true`: `idx_translations_string_key_trgm`,
`idx_translations_english_text_trgm`, `idx_translations_ai_suggestion_trgm` (the three in no migration),
`idx_translations_vietnamese_text_trgm`, `idx_lot51_string_sources_value_trgm`,
`idx_lot51_string_sources_instance_id_trgm`. No invalid index exists anywhere in `public`. W4-02's `IF NOT EXISTS`
migration is a no-op on live, and W4-03 has no invalid index to repair. Not every trigram index is present: the four
from 0006 on `glossary` and `semantic_translation_memory` are absent (see "Objects from applied migrations that are
absent on live"); live has exactly these six `*_trgm` indexes.

### L1: index usage

`pg_stat_user_indexes` on the three hot tables (counts since the cluster's stats start; `stats_reset` is NULL, never
reset). `idx_scan = 0`: `idx_translations_instance_scope_file` (the duplicate of the unique index, 10 MB),
`idx_translations_ai_suggestion_trgm` (14 MB), `idx_translations_category_tag`,
`idx_translations_last_target_import_run_id`, `idx_translations_last_target_import_state`,
`translation_versions_pkey`, and six `semantic_translation_memory` indexes including
`idx_semantic_translation_memory_vietnamese_text` (29 MB). `idx_translations_dlc_tag` has 1. One snapshot is not the
few-weeks measurement L1 asks for; no index is dropped during the refactor.

### SPEC default 8: `glossary_locked_missing`

No persisted value carries it. Every `json`, `jsonb`, array, `text` and `varchar` column of every base table in `public`
(222 columns) was scanned with `col::text like '%glossary_locked_missing%'`: 0 rows in each. Risk flags are persisted
(`translations.candidate_scores` holds `riskFlags` in 9,553 rows), with the values `close_tie, english_dominant,
format_mismatch, grounding_hallucination, literal_mistranslation, mixed_language, source_copy`. So SPEC default 8
resolves to: remove `glossary_locked_missing` from the scripts.

### Catalog object list

`tests/fixtures/db/live-schema-objects.json`: 30 base tables in `public` and `drizzle` with columns (name,
`format_type`, not-null, default from `pg_get_expr`), 178 indexes with `pg_indexes.indexdef`, 5 enums with labels in
sort order, 59 constraints (name, table, `contype`, `pg_get_constraintdef`), 4 extensions with versions. Names, types
and index definitions come from the live session. Constraint definitions and column defaults were added later from a
schema-only restore (`pg_restore -s`) of the pinned dump into a throwaway container, after checking that its
constraint names, index names and column count equal the live ones; no live session was opened for them. W0-08b
compares the fresh replay against it.
