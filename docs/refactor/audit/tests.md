# Refactor audit: tests

Dimension: tests. Branch `docs/refactor-audit`, audited 2026-12-14. Read-only: no file other than this report was changed.

## Context

- **Inventory.** `package.json` has 49 `test:*` scripts, 1 `check:*` script (`check:review-signal-sql-parity`) and `lint`. Behind them: 37 `scripts/test-*.ts` files (36 wired), 11 `tests/*.ts` files plus 1 shared fixture module, 2 co-located `components/workspace/*.test.ts` files (1 wired), and 1 data fixture (`tests/fixtures/glossary-seed-expected.json`).
- **Runner.** Every test runs through `tsx`. 47 files are plain top-level `node:assert/strict` scripts: a failure is a thrown error or `process.exit(1)`. Only 2 files use `node:test`: `components/workspace/review-signals.test.ts` (run with `tsx --test`) and the unwired `components/workspace/source-diff.test.ts`. There is no `npm test`, no vitest or jest, and no coverage tool.
- **What CI runs** (`.github/workflows/ci.yml`). Tier 2 runs `tsc --noEmit`, `eslint .`, then a serial loop. The loop takes every `test:*` script except `test:rag-quality` and runs each one with `npm run -s` (ci.yml:77-82), with a dead `DATABASE_URL` (ci.yml:75-76). `check:*` never runs in CI.
- **Local measurement** (Node 24.22.3, DB, Redis and Ollama URLs pointed at closed ports):
  - All 48 CI tests passed.
  - The serial per-script loop took about 105 s; the slowest scripts were `test:export-mod-override-route` (6.1 s), `test:prompt-game-knowledge` (5.9 s) and `test:dictionary-import-hardening` (5.2 s).
  - One `npx tsx --test <48 files> components/workspace/source-diff.test.ts` run took **16 s wall time, 54/54 pass**. Each assert-style script counts as one file-level test, so no test needs rewriting.
- **Database use.** Every wired `test:*` except `test:rag-quality` is DB-free: none opens a Postgres, Redis or Ollama connection. `test:rag-quality` (`scripts/evaluate-rag-quality.ts`) and `check:review-signal-sql-parity` (`tests/review-signal-sql-parity.ts`) need Postgres. No test creates or migrates a database: no harness for an ephemeral DB exists.

### Map of test scripts

"Src%" is the share of assertions that regex-match the text of production files instead of calling code. It is measured by a heuristic: asserts whose subject is a variable filled by `readFileSync`.

| Script | File | DB | Covers (what is actually exercised) | Asserts | Src% |
|---|---|---|---|---|---|
| test:evaluation-guards | scripts/test-evaluation-guards.ts (2,420 L) | free | 13 pure helpers of evaluation.service (tie policy, batch output parse, reconcile, grounding), rag-retrieval breaker, workspace-queue-utils, protected-syntax, evaluation-metadata; plus text checks of 31 files | 835 | 44% |
| test:rag-quality-lab | scripts/test-rag-quality-lab.ts | free | prompt-defaults, prompt-diagnostics; the rest is text of 45 pages, routes and ops scripts | 643 | 98% |
| test:wiki-audit | scripts/test-wiki-audit.ts | free | sync-sims-fandom-api helpers; text of 13 files | 162 | 96% |
| test:ai-task-workspace-links | scripts/test-ai-task-workspace-links.ts | free | text only (workspace page, routes, workspace.service, ops.service) | 145 | 81%+ |
| test:translation-lint | scripts/test-translation-lint.ts | free | lib/translation-lint behaviour | 145 | 0% |
| test:approved-quality-sweep | scripts/test-approved-quality-sweep.ts | free | pure parts of scripts/ops/approved-quality-sweep, reevaluate-fallback-scores, approved-warning-review | 132 | 18% |
| test:glossary-matching | scripts/test-glossary-matching.ts | free | lib/glossary-matching, glossary-status, review-audit; migration 0035 text | 101 | 1% |
| test:dictionary-import-hardening | scripts/test-dictionary-import-hardening.ts | free | dictionary-import-validation, 4 pure dictionary.service helpers, ingest route input checks; text of migration 0028 and its snapshot | 95 | 19% |
| test:translation-standards | tests/translation-standards.test.ts | free | data/translation-standards.json against lint and glossary matching | 95 | 0% |
| test:knowledge-sync-progress | scripts/test-knowledge-sync-progress.ts | free | lib/knowledge-sync-progress; text of the worker, page and ETL | 93 | 80% |
| test:pack-sync-safety | scripts/test-pack-sync-safety.ts | free | 2 HTML parsers of pack-sync.service; merge rules checked only as text | 82 | 94% |
| test:wiki-delta-sync | scripts/test-wiki-delta-sync.ts | free | wiki-knowledge-utils delta logic | 82 | ~20% |
| test:dictionary-reindex | scripts/test-dictionary-reindex-classification.ts | free | dictionary-reference-memory failure classification | 72 | 28% |
| test:package-export | scripts/test-package-export.ts | free | stbl-writer and package-writer round trip, duplicate instance refusal | 59 | 0% |
| test:approved-consistency | scripts/test-approved-consistency.ts | free | lib/approved-consistency | 47 | 0% |
| test:stbl-preflight | scripts/test-stbl-preflight.ts | free | lib/stbl-preflight (duplicate key, too long, overwrite) | 30 | 0% |
| test:workspace-source-changed-filter | scripts/test-workspace-source-changed-filter.ts | free | text of workspace.service and the workspace page | 28 | 64% |
| test:glossary-status | scripts/test-glossary-status.ts | free | glossary-status, query-params; text of 8 files | 26 | ~30% |
| test:mod-override | scripts/test-mod-override.ts | free | scripts/release/mod-override against a built package | 25 | 0% |
| test:workspace-shortcuts | scripts/test-workspace-shortcuts.ts | free | lib/workspace-shortcuts | 24 | 0% |
| test:lint-encoding-damage, test:lint-syntax-mismatch | tests/*.test.ts | free | translation-lint rules | 24 / 23 | 0% |
| test:package-readback | scripts/test-package-readback.ts | free | scripts/release/package-readback | 22 | ~25% |
| test:review-signal-filters | tests/review-signal-filters.test.ts | free | review-signals vs buildReviewSignalWhere (SQL built, not run) | 20 | 20% |
| test:game-patch-delta | scripts/test-game-patch-delta.ts | free | scripts/release/game-patch-delta | 19 | 5% |
| test:focus-handoff | tests/focus-handoff.test.ts | free | hooks/workspace/focus-handoff; text of the workspace page | 17 | 41% |
| test:review-signals | components/workspace/review-signals.test.ts | free | review-signals (node:test) | 15 | 0% |
| test:stored-embedding-reuse | scripts/test-stored-embedding-reuse.ts | free | context.service with a stubbed fetch | 14 | 0% |
| test:prompt-game-knowledge | scripts/test-prompt-game-knowledge.ts | free | game-knowledge.service prompt block | 14 | 14% |
| test:workspace-save-text | tests/workspace-save-text.test.ts | free | lib/workspace-save-text | 14 | 0% |
| test:bulk-approval-undo | tests/bulk-approval-undo.test.ts | free | lib/bulk-approval-undo; text of workspace.service and page | 13 | 46% |
| test:rerank-vector-cache | scripts/test-rerank-vector-cache.ts | free | ollama.service rerank cache (stubbed fetch) | 13 | 0% |
| test:workspace-origin-labels | tests/workspace-origin-labels.test.ts | free | lib/workspace-origin-labels; text of 2 files | 13 | 23% |
| test:community-tm-import, test:fuzzy-match, test:game-string-context, test:prompt-tone-style, test:refresh-tuning-knowledge, test:thinking-budget | scripts/test-*.ts | free | single lib/ or ETL helper each | 3-12 | 0% |
| test:auth-guards | scripts/test-auth-guards.ts | free | safe-next-path; text of proxy.ts, debug seed route, login page | 9 | 44% |
| test:export-mod-override-route | scripts/test-export-mod-override-route.ts | free | POST /api/workspace/export input refusals before any query | 9 | 0% |
| test:local-ai-optional, test:local-ai-priority, test:ollama-think-default | scripts/test-*.ts | free | ollama.service with stubbed fetch | 4-9 | 0% |
| test:glossary-impact-source | scripts/test-glossary-impact-source.ts | free | glossary-impact-audit source helper | 7 | 0% |
| test:semantic-context-fallback | tests/semantic-context-fallback.test.ts | free | useWorkspaceSemanticContext fallback | 6 | 0% |
| test:source-snapshot-sql | scripts/test-source-snapshot-sql.ts | free | drizzle SQL rendered by source-snapshot.service (`toSQL`, no connection) | 3 | 0% |
| test:glossary-seed | tests/glossary-seed.test.ts | free | glossary seed list against a JSON fixture | 1 | 0% |
| test:rag-quality | scripts/evaluate-rag-quality.ts | **Postgres + Ollama** | live RAG recall; excluded from CI by name | - | - |
| check:review-signal-sql-parity | tests/review-signal-sql-parity.ts | **Postgres** (read-only transaction, VALUES fixtures, no tables) | server filter SQL vs client badges | 1 | 0% |
| (unwired) | components/workspace/source-diff.test.ts | free | source-diff (node:test, 3 tests) | 7 | 0% |

### Behavioural coverage of services

"Behavioural importers" counts test files that import and call the module. "Text-read by" counts test files that only read it as text.

| Service | Lines | Behavioural importers | Text-read by | Exercised |
|---|---|---|---|---|
| evaluation.service.ts | 3,533 | 1 | 2 | pure helpers only; `evaluateTranslationCandidates` (2442), `evaluateWorkspaceOptionsBatch` (2629) and `evaluateSingleTranslationText` (3228) are never called |
| workspace.service.ts | 3,415 | **0** | 6 | nothing runs. List, filter, approve, bulk, revert and export are text-checked only |
| dictionary-reference-memory.service.ts | 3,319 | 2 | 1 | failure classification only |
| translation-suggestions.service.ts | 2,961 | 1 | 3 | DTO types and URL helpers; approve paths are text-checked |
| dictionary.service.ts | 2,837 | 1 | 0 | 4 pure helpers; `upsertDictionaryRecords` (1133) and `ingest*` (1747-1863, 2212) never run |
| rag-health / rag-retrieval | 2,039 / 1,845 | 1 / 1 | 3 / 3 | trust report, circuit breaker |
| ollama.service.ts | 1,727 | 5 | 1 | good: fetch-stubbed behaviour tests |
| pack-sync.service.ts | 1,603 | 1 | 1 | HTML parsers; merge protection (1128-1160) text only |
| translation.service.ts | 1,428 | **0** | **0** | none |
| ops.service.ts | 1,260 | 1 | 2 | progress sanitiser |
| semantic-memory, project, dlc-context, project-source, feedback-loop, pronoun, approved-consistency, community-tm, dashboard services | 50-1,007 | 0 | 0-1 | none |
| workers/*.ts (7 files, 3,000+ L) | - | 0 | several | text only |
| mcp/sims4-hub-mcp-server/src/index.ts | 1,462 | 0 | 0 | none, and not typechecked in CI |

## Findings

### F1. About 1,550 of 3,270 assertions check the text of production files, not behaviour

- **Severity:** high. **Effort:** L.
- **Evidence:**
  - `scripts/test-evaluation-guards.ts:1843-1873` reads 31 production files; `:1874-1919` asserts regexes such as `/numPredict: numPredictWithThinking\(WORKSPACE_BATCH_EVAL_NUM_PREDICT, thinkingEnabled\)/` (1901) and `/approveTranslationSuggestion\(\{ suggestionId: optionRef\.rawId, approvedBy \}\)/` (1916).
  - `scripts/test-rag-quality-lab.ts:10-30` reads 45 files; 628 of its 643 asserts are text matches.
  - `scripts/test-pack-sync-safety.ts:38-62` asserts the literal merge lines of `applyPackSyncProtection`.
  - In total, 97 distinct production files are read this way. The heaviest targets are `app/workspace/page.tsx` (114+ asserts), `app/ai-tasks/page.tsx` (112), `app/knowledge-base/page.tsx` (102), `app/prompts/page.tsx` (86), `services/evaluation.service.ts` (61+), `services/rag-health.service.ts` (57) and `workers/evaluation.worker.ts` (39).
- **Why it matters:** a behaviour-preserving refactor (extract a function, move a file, rename a variable, split `app/workspace/page.tsx`) turns these red even though nothing changed. A real behaviour change that keeps the matched substring stays green. During the refactor they produce constant false failures. The temptation is then to edit the regexes to match the new code, and that edit proves nothing.
- **Recommended step:** before touching a file, triage every text assert that names it into three groups:
  - (a) behaviour that can be called today, or after exporting one pure function: rewrite as a real call. Examples: `applyPackSyncProtection`, the evaluation timeout getters `getEvaluationWorkspaceBatchLlmTimeoutMs` (503) and `getEvaluationWorkspaceRetryLlmTimeoutMs` (510), and the evaluation `numPredict` and think policy, checked with the fetch-stub pattern from `scripts/test-ollama-think-default.ts:12-20`.
  - (b) wiring facts worth keeping, such as "the env var is in docker-compose.yml" or "the route calls the guard": move them into one `tests/architecture/*.test.ts` that resolves files through one path map, so a file move is a one-line change.
  - (c) presence-only asserts (`/llmAttemptCount/`): delete them once a characterization test from the plan below covers the behaviour.
  - Track the count per wave and never let it grow.
- Verification: confirmed. A heuristic recount over `scripts/test-*.ts`, `tests/*.ts` and `components/workspace/*.test.ts` finds 3,266 `assert*(` calls, 1,632 `assert.match`/`doesNotMatch` calls, and 1,511 of those on a variable named `*Source`, `*Text` or `*Content`; 103 distinct literal `readFileSync` paths (this includes fixtures and docs, so 97 production files is plausible). `scripts/test-evaluation-guards.ts:1843-1873` holds 31 `readFileSync` calls, and `:1901` and `:1916` match the quoted regexes.

### F2. The approved-row protection invariant has no test, and it is duplicated in at least 5 places

- **Severity:** high. **Effort:** M.
- **Evidence:**
  - `services/translation.service.ts:387-422`: the ingest upsert keeps `vietnamese_text`, `status`, `candidates` and the other columns through SQL `CASE WHEN status IN ('approved','human_edited')`.
  - The same rule is coded again at `:745` (batch generated suggestion), `:1051` (`applyGeneratedFallbackResult`), `:1143` (`applyCandidateEvaluationResult`) and `:1225` (`markCandidateEvaluationFailure`). `:1312-1314` (`overrideTranslation`) changes approved state.
  - `translation.service.ts` has 20 exports and 0 test importers. `workspace.service.ts` exports `approveWorkspaceString` (2744), `unapproveWorkspaceString` (2861), `bulkApproveTranslations` (3111), `revertBulkApproval` (3238) and `bulkUnapproveTranslations` (3311), all with 0 behavioural tests.
- **Why it matters:** this is the only thing between a refactor and the 167k approved rows. Merging the five copies into one helper, an obvious refactor, is exactly where a dropped column or an inverted condition would quietly blank approved Vietnamese text. Today nothing would catch it.
- **Recommended step:** before any change to translation.service, workspace.service or the workers, add `tests/db/approved-protection.db.test.ts`. It runs against an ephemeral DB (see F3). It seeds one row in each status (`pending`, `ai_translated`, `approved`, `human_edited`), calls each writer listed above, and asserts:
  - approved and human_edited rows keep `vietnamese_text`, `status`, `last_edited_by` and `last_edited_at` byte for byte;
  - other rows change exactly as they do today; record the current values as the expected output.

  After that, the merge into one `protectApprovedColumns()` helper can be done safely.
- Verification: confirmed. `services/translation.service.ts:388-419` (seven `CASE WHEN status in ('approved','human_edited')` branches), `:745`, `:1051`, `:1143`, `:1225` and `:1312-1314` read as stated. No test file imports `translation.service` (grep hits are `batch-translation`/`translation-suggestions` only). The five `workspace.service.ts` exports are at the cited lines and are only text-read. No DB trigger backs the rule (the only trigger-bearing migration, `0000_skinny_alice.sql`, never mentions `approved`). Minor: the file has 26 `export` lines, not 20, if types are counted.

### F3. No test database harness, and local "DB-free" tests fall back to the live DB

- **Severity:** high. **Effort:** M.
- **Evidence:**
  - `db/index.ts:7-10`: when `DATABASE_URL` is unset it runs `dotenv.config()` and `.env.local`, and on this machine `.env` defines a `DATABASE_URL` (value not printed; it is the app's working DB).
  - CI sets a dead URL (`ci.yml:75-76`), but `npm run test:*` locally sets nothing.
  - `lib/queue.ts:263` defaults to `redis://127.0.0.1:6379`, the real local Redis.
  - `tests/review-signal-sql-parity.ts:6` imports `../db`, so it uses whatever URL is present; it protects itself only with `accessMode: 'read only'` (`:32`).
  - The gitignored, untracked `scripts/test_sync.ts` (`.gitignore:75`) runs `ALTER TYPE sims_pack_type ADD VALUE` and a full `syncSimsPacks()` against `loadEnvConfig` (`:1-17`). Its name matches the glob `scripts/test*.ts`.
- **Why it matters:** the refactor needs DB-backed characterization tests (F2, F5, F6, F7). Without a harness that refuses the live database, one wrong env var, or a test that starts querying after a refactor, writes to the production translations table.
- **Recommended step:**
  1. `tests/db/harness.ts` reads only `TEST_DATABASE_URL`. It refuses to run unless the database name ends in `_test` and the URL differs from `DATABASE_URL` and anything in `.env` or `.env.local`. It applies `db/migrations` with the drizzle migrator, wraps each test in a transaction that is rolled back, and exports small seed builders.
  2. The DB uses image `pgvector/pgvector:pg16`, the same as `docker-compose.yml:19`, in a separate compose project on a non-default port.
  3. The unit runner (F4) always forces `DATABASE_URL=postgres://ci:ci@127.0.0.1:1/ci` and `REDIS_URL=redis://127.0.0.1:1` before it spawns tests, so a stray query fails fast and never reaches live data.
  4. Rename or move `scripts/test_sync.ts` to `scripts/ops/` (the owner decides, since it is untracked).
- Verification: confirmed. `db/index.ts:7-10`, `.github/workflows/ci.yml:75-76`, `lib/queue.ts:263` and `tests/review-signal-sql-parity.ts:6,32` read as stated; `.env` defines `DATABASE_URL` (presence only). `scripts/test_sync.ts` exists, is untracked and ignored by `.gitignore:75`, and its lines 1-17 run `ALTER TYPE ... ADD VALUE` and `syncSimsPacks()` after `loadEnvConfig`. No wired test queries today; high is kept because the harness gates F2 and F5-F7.

### F4. No single `npm test`; CI spends about 6x longer in a serial npm loop

- **Severity:** medium. **Effort:** S.
- **Evidence:** `ci.yml:77-82` loops over 48 `npm run -s` calls. Measured locally: about 105 s serial against 16 s for one `tsx --test` run over the same files (54/54 pass). `package.json` has no `test` script.
- **Why it matters:** during a refactor of several waves, the full suite should run in seconds after every step. A missing gate cannot be justified by its cost.
- **Recommended step:** add `"test": "node scripts/run-tests.mjs"`, a runner of about 20 lines (see "Proposal 1").
- Verification: downgraded to low (`package.json` has no `test` script and `ci.yml:77-82` loops over 49 `test:*` keys minus one, as stated, but this is speed and ergonomics with no correctness or data risk; the safety half, forcing dead DB and Redis URLs, already belongs to F3). The 105 s versus 16 s timing was not re-measured.

### F5. STBL export row selection and output bytes are not characterized

- **Severity:** medium. **Effort:** M.
- **Evidence:**
  - `services/workspace.service.ts:1170-1202` (`loadStblExportRows`) picks rows with `status = 'approved'` and an active source lifecycle in either `lot51_string_sources` or `project_source_strings`, ordered by `instance_id, updated_at, id`.
  - The ordering matters: `lib/stbl-writer.ts:50-57` deduplicates by key so that the last entry wins, and the comment at 1201 depends on that.
  - `:1216` drops empty targets. `:1226-1231` applies the test marker after preflight.
  - Unit tests cover the writer, preflight, package and readback (`test-package-export`, `test-stbl-preflight`, `test-package-readback`, `test-mod-override`). No test runs the SQL, and there is no golden-byte fixture: the only assert near a hash is a comment (`scripts/test-package-export.ts:12`).
- **Why it matters:** the export is what players install. A refactor that changes the ORDER BY, the lifecycle `coalesce`, or the empty-row filter changes the shipped `.package` without any red test.
- **Recommended step:**
  - (a) DB-free: commit golden fixtures under `tests/fixtures/stbl/`, one `.stbl` and one `.package` with a recorded sha256. Build them from a fixed entry list that includes Vietnamese diacritics, `{M0.}{F0.}` branches, `\n`, a duplicate key and the test marker. Assert byte equality.
  - (b) DB-backed: seed approved, superseded, retired, empty and duplicate rows; call `exportWorkspaceStbl` and `exportWorkspacePackageBundle`; read the result back with `scripts/release/package-readback.ts`; compare against a committed expected `{instanceId: text}` JSON.
- Verification: confirmed. `services/workspace.service.ts:1175`, `:1183`, `:1195`, `:1202` (ORDER BY with the recency comment), `:1216` (empty-text filter) and `:1229` (test marker) read as stated; `lib/stbl-writer.ts:48-57` keeps the last entry per key. Nuance: `scripts/test-package-export.ts` does check package structure byte-wise and asserts determinism (`:61`, `:64`), so the golden-byte part (a) adds less than the DB-backed row-selection part (b), which nothing covers today.

### F6. Evaluation flows (the auto-approve decision) run only as pure fragments

- **Severity:** medium. **Effort:** M.
- **Evidence:**
  - `services/evaluation.service.ts:2629-2673`: `evaluateWorkspaceOptionsBatch` calls `buildAiContextPack` (database and RAG) with `persistTrace: true`, then the LLM.
  - The flow entry points `evaluateTranslationCandidates` (2442), `evaluateSingleTranslationText` (3228) and `resolveTieWithLlmJudge` (3516) are never called by a test.
  - `workers/evaluation.worker.ts` (1,248 L) appears only as text (`scripts/test-evaluation-guards.ts:1844`, `:1908-1910`).
  - The manual-review path builds its context without the database (`:2658-2663`), so part of the flow can be tested DB-free today.
- **Why it matters:** the evaluation service is the largest file (3,533 L) and the most likely to be split. Scores and verdicts decide auto-approval. A split that reorders retries or changes the fallback reason would change which rows get approved.
- **Recommended step:** add `tests/evaluation-flow.test.ts`.
  - Stub `globalThis.fetch` with recorded Ollama `/api/chat` JSON, the pattern already used in 5 tests. Store the recordings in `tests/fixtures/llm/eval-*.json`: one valid batch, one with a missing option, one malformed, one timeout.
  - Inject the context pack through the existing `forceManualReviewReason` path, or by exporting a seam for `buildAiContextPack`.
  - Snapshot the returned `WorkspaceOptionBatchEvaluation[]`, normalised to drop timings.
- Verification: confirmed. Entry points at `services/evaluation.service.ts:2442`, `:2629`, `:3228` and `:3516`; no test calls them outside regex asserts. `:2658-2676` read as stated. Caveat on the recommendation: `forceManualReviewReason` switches to `buildManualReviewOnlyContextPack`, which covers the fallback branch only; the LLM-scored branch needs a seam for `buildAiContextPack`. File sizes are 3,532 and 1,248 lines.

### F7. Dictionary ingest upsert and pack-sync merge are untested where they write

- **Severity:** medium. **Effort:** M.
- **Evidence:**
  - `services/dictionary.service.ts:1133` (`upsertDictionaryRecords`, about 600 L) and the `ingest*` entry points `:1747`, `:1821`, `:1842` and `:2212` are never called by a test. `scripts/test-dictionary-import-hardening.ts` calls only `shouldMarkMissingSources` (`:218-230`) and its other pure helpers, then reads migration 0028 as text.
  - `services/pack-sync.service.ts:1128-1138`: `preserveExistingWhenMissing`, `hasSteamMetadata` and `applyPackSyncProtection` are not exported. That is why `scripts/test-pack-sync-safety.ts:38-62` checks them as text.
- **Why it matters:** both are write paths into live tables (string sources, translations, sims packs). The "mark missing" mode can retire sources; a refactor bug there removes rows from the STBL export (F5).
- **Recommended step:**
  - Export the three pack-sync helpers and replace `:53-62` with table-driven calls of `applyPackSyncProtection(existing, next)`: a DB-free change of S size.
  - For the dictionary, add a DB-backed test that ingests a small CSV twice (merge, then `merge_mark_missing` over 2 chunks). Assert the lifecycle states and that approved translations survive (reuse the F2 asserts).
- Verification: confirmed. `services/dictionary.service.ts:1133`, `:1747`, `:1821`, `:1842` and `:2212` are the cited exports; `scripts/test-dictionary-import-hardening.ts:44-45` imports only pure helpers and `:218-230` calls `shouldMarkMissingSources`. `services/pack-sync.service.ts:1128`, `:1132` and `:1138` are unexported, and `scripts/test-pack-sync-safety.ts:53-62` asserts their literal lines.

### F8. Tests and ops scripts under `scripts/`, and the MCP server, are excluded from typecheck

- **Severity:** medium. **Effort:** S.
- **Evidence:**
  - `tsconfig.json` sets `exclude: [..., "scripts", "mcp"]`, so the 37 `scripts/test-*.ts` files and `scripts/release/*`, which the export tests import, are never typechecked.
  - `scripts/test-evaluation-guards.ts:3-8` uses `import type` from 6 services; a renamed type there fails nowhere.
  - `mcp/sims4-hub-mcp-server/package.json` has only `build`, `dev` and `start`. CI does not build it, yet `src/index.ts:47-48` and `:1261` expose bulk approve and unapprove write tools.
- **Why it matters:** a rename refactor relies on `tsc` to find every caller. Here it silently skips test code and a client that writes approvals.
- **Recommended step:** add `tsconfig.scripts.json` (extends the base, includes `scripts/**/*.ts` and `tests/**/*.ts`) and run `tsc -p tsconfig.scripts.json --noEmit` in CI. Fix whatever it reports before wave 1. Add `npm --prefix mcp/sims4-hub-mcp-server run build` to CI tier 2.
- Verification: confirmed. `tsconfig.json:33-43` excludes `scripts` and `mcp` (and also `proxy.ts`, see security M3); `scripts/test-evaluation-guards.ts:3-8` has the six `import type` lines; `mcp/sims4-hub-mcp-server/package.json` has only `build`, `dev`, `start`, and `ci.yml` never builds it. Note `tests/` is not excluded, so `tests/*.ts` is already typechecked; the gap is `scripts/`, `mcp/` and `proxy.ts`.

### F9. Only 1 of 110 API routes has a handler test

- **Severity:** low. **Effort:** M.
- **Evidence:** `find app/api -name route.ts` lists 110 routes. Only `scripts/test-export-mod-override-route.ts:16-23` calls a handler (`POST` with `NextRequest`, refusals only). The dictionary ingest routes are imported for input checks in `test-dictionary-import-hardening`.
- **Why it matters:** if the refactor moves logic out of routes into services, the request validation (zod) and the error-to-status mapping must stay the same.
- **Recommended step:** reuse the `NextRequest` pattern for refusal cases (400, 404) of the write routes the refactor touches: workspace strings, approve, bulk, evaluate and export. They need no DB.

### F10. Wiring gaps: an unwired test, mixed namespaces, and a narrow CI path filter

- **Severity:** low. **Effort:** S.
- **Evidence:**
  - `components/workspace/source-diff.test.ts` (node:test, 3 passing tests, added in 0ba3de1) has no script, so CI never runs it: CI only enumerates `package.json` (`ci.yml:78`).
  - `test:rag-quality` needs Postgres and Ollama but lives in the `test:` namespace, so CI excludes it by hard-coded name (`ci.yml:78`). `check:review-signal-sql-parity` needs Postgres but is named `check:`.
  - The CI filter only greps `scripts/` for readers of a changed `.md` or `.txt` file (`ci.yml:44`), so a `tests/*.ts` file that reads a doc would be skipped.
- **Why it matters:** new co-located tests are silently dead. A DB test added under `test:` would break CI or reach the database.
- **Recommended step:** the runner discovers tests by convention instead of the script list. Rename DB tests to `test:db:*` and move them under `tests/db/`. Extend the `ci.yml:44` grep to `scripts/ tests/`.

## Proposal 1: one `npm test` runner

**Choice: `node:test` through `tsx --test`. Do not use vitest.**

| | `tsx --test` (node:test) | vitest |
|---|---|---|
| New dependency | none (tsx 4.21 is installed; `test:review-signals` already uses it) | vitest, plus tsconfig-paths config for the `@/` alias |
| Migration of 48 existing files | none: each assert script is a file-level test (measured: 54/54 pass) | each file must be wrapped in `test()`; 10 files call `process.exit`, which vitest workers reject |
| Env-before-import pattern (`process.env.X=...; await import(service)`, used in about 15 files) | works: each file is its own child process | works only with per-file isolation; module cache needs care |
| Speed | 16 s for the whole suite | similar or slower (transform plus workers) |
| Watch, snapshots, mocks | `--watch`; `t.mock`; no built-in snapshots (`assert.snapshot` is experimental) | richer |

Snapshots are the only real gap. They are covered by committed JSON or byte fixtures compared with `assert.deepEqual` or a sha256, and an explicit file is easier to review than an auto-written snapshot for data this sensitive.

The runner is `scripts/run-tests.mjs`. Node 20, used by CI and the Dockerfile, does not expand globs for `--test`, and `npm run` uses cmd on Windows, so a small script is the portable option:

1. Collect `scripts/test-*.ts` (the hyphen excludes `test_sync.ts`), `tests/**/*.test.ts` excluding `tests/db/**`, and `components/**/*.test.ts`, `lib/**/*.test.ts` and `hooks/**/*.test.ts`.
2. Set `DATABASE_URL=postgres://ci:ci@127.0.0.1:1/ci`, `REDIS_URL=redis://127.0.0.1:1`, `OLLAMA_BASE_URL=http://127.0.0.1:1` and `SKIP_ENV_VALIDATION=1`. These are forced, not defaults.
3. Spawn `npx tsx --test --test-concurrency=<cpus> ...files`.
4. Add `"test": "node scripts/run-tests.mjs"` and `"test:db": "node scripts/run-tests.mjs --db"`. The `--db` mode requires `TEST_DATABASE_URL` and the F3 guard, and runs `tests/db/**`.
5. Keep the per-file `test:*` scripts for targeted runs. CI's loop becomes `npm test`.

## Proposal 2: characterization tests that must exist before each hotspot is refactored

Shared fixture rules:

- **Live data.** No test reads live data. DB fixtures are hand-built seed rows, at most 30 per test. Text comes from real Sims 4 strings with Vietnamese diacritics, `{0.SimFirstName}` tokens, `{M0.}{F0.}` branches and `\n`.
- **Recorded outputs.** Each expected output is recorded once from the current code and committed as JSON under `tests/fixtures/<hotspot>/`. A behaviour-preserving refactor must leave these files unchanged. Any diff in a fixture is a review item, never an automatic update.
- **Stubs.** LLM calls go through the `globalThis.fetch` stub with recorded responses. Time is fixed with `t.mock.timers` or by stripping timing fields before comparison.
- **DB tests.** DB tests use the F3 harness (migrated `_test` DB, a rolled-back transaction per test) and run with `npm run test:db`: locally before every wave, and in CI as a manual `workflow_dispatch` job with a `pgvector/pgvector:pg16` service container, to keep Actions minutes low.

| Hotspot | Must exist before refactor | Kind | Fixture |
|---|---|---|---|
| **workspace** (`workspace.service.ts`, `app/workspace/page.tsx`) | 1. `buildWorkspaceScopeWhere` (398) plus the list and count queries rendered with `.toSQL()`, like `test-source-snapshot-sql.ts:8-11`, for about 12 filter combinations, including the review-signal, source-changed and pack filters. 2. DB: `listWorkspaceStrings` and `countWorkspaceStrings` on seed rows, asserting row ids, order and `displayStatus`. 3. DB: approve, unapprove, bulk approve, `revertBulkApproval` and bulk unapprove round trips (F2). 4. Triage of the 114+ text asserts on `app/workspace/page.tsx` (F1) before the page is split. | DB-free SQL snapshot plus DB | `tests/fixtures/workspace/scope-sql.json`, `seed-workspace.ts` |
| **evaluation** (`evaluation.service.ts`, `evaluation.worker.ts`) | 1. Flow test of `evaluateWorkspaceOptionsBatch` and `evaluateTranslationCandidates` with recorded LLM replies (F6). 2. Keep the 13 helper tests in `test-evaluation-guards.ts`; convert the `:1874-1919` text asserts on timeouts, think and numPredict into fetch-body asserts. 3. Worker: extract the job handler, then call it with a fake job and stubbed services. Assert which translation writer is called and with what arguments. | DB-free with stubs | `tests/fixtures/llm/eval-*.json`, expected `eval-*.expected.json` |
| **dictionary** (`dictionary.service.ts`, `dictionary-reference-memory.service.ts`) | 1. `parseDictionaryUploadPayload` (1080) and `parseSimpleVietnameseRows` (2141) on 5 sample files: CSV, TSV, BOM, a broken row and hex keys. 2. DB: ingest twice in merge and then `merge_mark_missing` over 2 chunks; assert lifecycle states, `source_import_runs` and that approved rows survive (F7). | DB-free plus DB | `tests/fixtures/dictionary/*.csv` with expected JSON |
| **translation** (`translation.service.ts`, `batch-translation.service.ts`, `translation-suggestions.service.ts`) | 1. `normalizeIngestPayload` (117) table test. 2. DB: the approved-protection matrix over every writer (F2): `upsertIngestedTranslation`, `upsertLot51EnglishProjection`, `upsertProjectSourceProjection`, `applyBatchGeneratedSuggestion`, `applyEvaluationResult`, `applyGeneratedFallbackResult`, `applyCandidateEvaluationResult`, `markCandidateEvaluationFailure`, `overrideTranslation`. 3. DB: approving a suggestion through `translation-suggestions.service`, including the `alreadyApproved && !forceApprove` refusal that is text-checked today (`test-evaluation-guards.ts:1917`). | DB | `seed-translation-statuses.ts`, `approved-protection.expected.json` |
| **pack-sync** (`pack-sync.service.ts`) | 1. Export the merge helpers and add a table-driven `applyPackSyncProtection` test (F7). 2. Keep the HTML parser tests, but move their inline HTML into `tests/fixtures/pack-sync/*.html`. 3. `syncSimsPacks` with stubbed Steam, EA and modders fetches plus a DB: assert the upserted rows and that the Steam metadata is preserved when the new fetch has none. | DB-free plus DB | `tests/fixtures/pack-sync/` |
| **STBL export** (`workspace.service.ts:1160-1430`, `lib/stbl-writer`, `lib/package-writer`) | 1. Golden bytes and sha256 for `writeStbl` and `writeStblPackage` (F5a). 2. DB: an export of seed rows, read back and compared with the expected map (F5b), covering the approved-only rule, lifecycle, recency wins on duplicates, empty-text drop, test mode, and the bundle instance from `buildStblInstance`. 3. Keep `test-export-mod-override-route` and add a DB-backed success case for the mod override. | DB-free plus DB | `tests/fixtures/stbl/*.stbl`, `*.package`, `expected-export.json` |

## Suggested refactor waves (tests dimension)

1. **Wave 0: safety rails, no product code change, effort S.**
   - Add `scripts/run-tests.mjs` and `npm test` with the forced dead DB and Redis URLs (F3 step 3, F4), and make CI run `npm test`.
   - Wire `source-diff.test.ts` and extend the CI path grep (F10).
   - Add `tsconfig.scripts.json` to CI and build the MCP server (F8).
   - Move or rename the untracked `scripts/test_sync.ts`.
   - Exit check: `npm test` is green in under 30 s and `tsc -p tsconfig.scripts.json` is clean.
2. **Wave 1: DB harness and the invariant, effort M.**
   - Build `tests/db/harness.ts` with the `_test` guard, migrations and rollback (F3).
   - Add the approved-protection matrix (F2) and `npm run test:db`.
   - Exit check: the matrix is green against the unchanged code, and its expected JSON is committed.
3. **Wave 2: golden characterization per hotspot, effort M-L.**
   - Add the Proposal 2 tests in risk order: STBL export (F5), translation writers, workspace queries (SQL snapshot plus DB), evaluation flow with LLM replay (F6), then dictionary and pack-sync (F7).
   - Each hotspot's tests merge before its refactor PR, never in the same PR.
4. **Wave 3: retire text asserts, file by file, effort L.**
   - Run this alongside the refactor of each file: triage that file's text asserts (F1) into behaviour calls, the architecture test, or deletion.
   - Ratchet the count of text asserts in CI with a small script that counts `assert.match(*Source` and fails if the number rises.
5. **Wave 4: after the refactor, effort M.**
   - Add route refusal tests for the moved write routes (F9).
   - Add a manual `workflow_dispatch` CI job that runs `test:db` on the pgvector service container.
   - Consider coverage reporting with `--experimental-test-coverage` once the suite is behavioural.

## Verification summary

Adversarial pass on 2026-12-14 over every high and medium finding (8). Each cited file:line was opened; no file other than this report was changed and no test or DB command was run.

| Finding | Result |
|---|---|
| F1 | confirmed (recount: 1,632 regex asserts of 3,266) |
| F2 | confirmed |
| F3 | confirmed |
| F4 | downgraded to low (speed only; timing not re-measured) |
| F5 | confirmed (writer already has structural byte checks) |
| F6 | confirmed (manual-review seam covers only the fallback branch) |
| F7 | confirmed |
| F8 | confirmed (`tests/` is already typechecked; `proxy.ts` is not) |

Counts: 8 checked, 7 confirmed, 1 downgraded, 0 refuted, 0 unverified. Low findings (F9, F10) were not re-verified.
