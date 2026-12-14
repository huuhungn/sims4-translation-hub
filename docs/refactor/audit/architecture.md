# Architecture audit (refactor preparation)

Branch: `docs/refactor-audit` at `9d77e5c`. Read-only audit, 2026-12-14. Dimension: architecture and module boundaries.

## Context

- Layers today: `app/` (Next.js 16 pages + 110 `route.ts` files), `components/` + `hooks/` (client UI), `services/` (33 files, ~44k lines with `lib/` and `workers/`), `workers/` (7 BullMQ workers started by `run-worker.ts`), `lib/` (52 files: pure helpers mixed with env, Redis queue and session code), `db/` (Drizzle schema + SQL migrations), `scripts/` (ETL, ops runs, release tooling and most tests), `mcp/sims4-hub-mcp-server` (separate package).
- Method: a static import scan of every `.ts/.tsx` file (resolving `@/` and relative paths), Tarjan SCC for cycles, then reading the flagged files. `npx tsc --noEmit` passes on the repo config (exit 0). A scratch tsconfig that extends the repo config but includes `scripts/`, `run-worker.ts` and `proxy.ts` reports 51 errors in 11 files (see A2).
- Layer edge counts from the scan (import statements, type-only included): api->lib 165, api->services 105, services->lib 105, services->services 77, scripts->services 64, scripts->db 58, services->db 50, **api->db 32**, workers->services 18, **services->scripts 2**, **services->components 1**, **lib->services 1**, **api->scripts 1**, **scripts->api 3**.
- Things that are already right and should be kept: the MCP server is a thin HTTP client (`mcp/sims4-hub-mcp-server/src/http-client.ts:110` uses `fetch`; no import of `services/` or `db/`), and ops scripts that approve rows go through the guarded API, not SQL (`scripts/ops/approve-current-eligible-run.ts:209` posts to `/api/workspace/strings/bulk-approve-best`). Workers import no `db/` module directly.
- Churn since 2026-09-01 (commits touching the file): `app/workspace/page.tsx` 42, `lib/translation-lint.ts` 24, `services/workspace.service.ts` 17, `lib/protected-syntax.ts` 15, `lib/glossary-matching.ts` 12. Refactor value is highest where churn and size meet.

## Findings

### A1. Tests assert on source text, so moving code breaks them
- Severity: high. Effort: M.
- Evidence: `scripts/test-rag-quality-lab.ts:10-20` reads 11 source files (`app/workspace/page.tsx`, `services/rag-health.service.ts`, several routes) with `readFileSync` and checks them with 613 `assert.match(...Source...)` calls. `scripts/test-rag-quality-lab.ts:537` asserts the literal text `path.join('.omx', 'state', 'full-game-automation-runs')` inside `scripts/ops/full-game-automation-run.ts`. In total 17 test files in `scripts/` and `tests/` read 69 distinct source paths as text.
- Why it matters: a behavior-preserving move (extract a function, rename a file, split a god module) turns these tests red although nothing changed for users. During a large refactor that pushes people to edit the asserted strings by hand, which is how real regressions slip through.
- Refactor step: before any move, classify each source-text assertion as (a) a behavior check that can become a real unit test against an exported function, (b) a "UI wires X" check that can become a render or route test, or (c) obsolete. Convert (a) first, because those protect domain logic. Keep (b) as text checks but point them at the new paths in the same PR that moves the code. Add a rule to `AGENTS.md`: new tests do not read source files.
- Verification: confirmed. `scripts/test-rag-quality-lab.ts:10-22` reads 13 files with `readFileSync` (the report says 11 at :10-20, minor); the file has 633 `assert.match`/`doesNotMatch` calls; `:537` asserts the literal that sits at `scripts/ops/full-game-automation-run.ts:178`. 20 files in `scripts/test-*.ts` and `tests/*.ts` call `readFileSync` (some read fixtures), consistent with the ~17 cited.

### A2. Typecheck does not cover scripts, the worker entry or `proxy.ts`
- Severity: high. Effort: S.
- Evidence: `tsconfig.json` `exclude` lists `proxy.ts`, `run-worker.ts`, `scripts`, `mcp`. CI runs only `npx tsc --noEmit` (`.github/workflows/ci.yml:69`). A scratch tsconfig extending the repo config with `scripts/**/*.ts`, `run-worker.ts` and `proxy.ts` included gives 51 `error TS` lines in 11 files (for example `scripts/etl/import-glossary.ts:40` "'record' is of type 'unknown'", 26 in `scripts/test-package-export.ts`, 6 in `scripts/test-evaluation-guards.ts`, 1 each in four `scripts/ops/*-run.ts`).
- Why it matters: `run-worker.ts` is the production worker entry and `proxy.ts` is the Next.js request proxy (auth gate). A rename or signature change in `services/` is caught for `app/` but not for the worker entry, ops runs or tests. The ops runs are the scripts that touch the 167k approved rows.
- Refactor step: add `tsconfig.scripts.json` (extends root, includes `scripts`, `run-worker.ts`, `proxy.ts`) and a CI step `npx tsc -p tsconfig.scripts.json --noEmit`. Fix or `// @ts-expect-error` the 51 errors first (separate PR, no behavior change), then make the step blocking. Give `mcp/sims4-hub-mcp-server` its own `tsc --noEmit` in CI.
- Verification: confirmed, error count corrected. `tsconfig.json` exclude and `ci.yml:69` verified. Re-running with a scratch tsconfig that adds `scripts/`, `run-worker.ts` and `proxy.ts` gives 27 `error TS` lines in 11 files, not 51 (13 in `scripts/test-package-export.ts`, 3 in `scripts/test-evaluation-guards.ts`, 3 in `scripts/etl/import-glossary.ts:40/43/44`); the cited per-file counts are exactly double, so the original run likely counted each error twice. `run-worker.ts` and `proxy.ts` compile clean today: the gap is coverage, not current breakage. High stays, because it is the safety net for the whole refactor.

### A3. Translation status policy is spread over four modules and a route
- Severity: high. Effort: M.
- Evidence: rows become `approved` in `services/workspace.service.ts:2781`, `:2804`, `:2811` (`approveWorkspaceString`), `:3162`, `:3173`, `:3192` (`bulkApproveTranslations`) and `services/translation-suggestions.service.ts:2721` (`approveTranslationSuggestion`). The "approved or human_edited is protected" rule is restated by hand at `services/translation.service.ts:388-419` (seven SQL `CASE` branches), `:745`, `:1051`, `:1235`. `app/api/workspace/migrate-imports/route.ts:238-252` updates `translations` directly in a route transaction and guards only `status <> 'approved'` (plus a `lastEditedBy`/version predicate), not `human_edited`. `lib/automation-approval-guards.ts` is used only by `translation-suggestions.service.ts:54` and `scripts/ops/full-game-automation-run.ts:12`, not by the workspace approval paths.
- Why it matters: this is the boundary that protects the live approved translations. With the rule copied into each writer, a refactor that moves one writer can drop or weaken the guard without any test noticing, and the migrate-imports route already uses a different predicate (it may be intentional; it needs an owner decision, not a silent copy).
- Refactor step: create `domain/translation-status.ts` with `PROTECTED_STATUSES`, `isProtectedStatus()`, `protectedStatusSql(column)` and an allowed-transition table. Replace each inline copy with the helper, one call site per commit, with a characterization test per site (input row status -> resulting status). Then move the `migrate-imports` write into `services/` (or `modules/workspace/`) so every write to `translations.status` sits behind one module. Add a grep-based CI check: `status: 'approved'` may appear only in the approval module.
- Verification: confirmed. All seven `status: 'approved'` lines match; `services/translation.service.ts:388-419` has seven `in ('approved', 'human_edited')` CASE branches, and `:745`, `:1051`, `:1235` match. `app/api/workspace/migrate-imports/route.ts:72` (`shouldRepairImportedActiveDraft`) and the SQL guard at `:251` both exclude only `approved`, so a `human_edited` row whose version and `lastEditedAt` are behind the import draft can be rewritten to `needs_review`. `lib/automation-approval-guards.ts` is imported only by `translation-suggestions.service.ts:54`, `scripts/ops/full-game-automation-run.ts` and a test.

### A4. Pure domain logic is reachable only through modules that open Postgres and Redis at import time
- Severity: high. Effort: M.
- Evidence: `db/index.ts:24-28` throws when `DATABASE_URL` is unset, at import time. CI works around it: `.github/workflows/ci.yml:74` "db/index.ts needs DATABASE_URL at import time; nothing listens there, the tests never connect". `scripts/test-evaluation-guards.ts:10-20` sets 11 `process.env` values (including `SKIP_ENV_VALIDATION`) and then `await import('../services/evaluation.service')` (line 28) to reach pure functions such as `inspectTranslationCandidate` (`services/evaluation.service.ts:1626`), `finalizeCandidateEvaluation` (`:1776`), `applyCandidateCloseTiePolicy` (`:2294`), `parseWorkspaceOptionBatchEvaluationOutput` (`:418`). Seven test files set `SKIP_ENV_VALIDATION = '1'`. `services/evaluation.service.ts` is 3,532 lines with no SQL but imports `ollama.service`, `ai-context-pack.service`, `rag-retrieval.service`; `scripts/ops/approved-quality-sweep.ts:10` imports `inspectTranslationCandidate` from it and so pulls the whole LLM/RAG graph.
- Why it matters: the scoring and safety rules that decide auto-approval are the most valuable thing to pin with tests during the refactor, and today each test must fake the environment. Any new import added to `evaluation.service.ts` can make those tests connect or hang.
- Refactor step: move the pure parts into `domain/evaluation/` (score parsing, safety inspection, verdict, tie policy, compact-source rules, `lib/evaluation-metadata.ts`), with no import of `db`, `env`, `ollama` or `queue`. Leave `services/evaluation.service.ts` as the IO orchestrator that re-exports the moved names for one release. Then delete the env stubs from the tests that only need pure code.
- Verification: confirmed, two anchors off. `db/index.ts:22-30` throws unless `SKIP_ENV_VALIDATION === '1'` or a build step. `scripts/test-evaluation-guards.ts:10-19` sets 10 env values (not 11) and the dynamic import is at `:36` (not `:28`). `services/evaluation.service.ts` has no `db`/drizzle import of its own, but imports `prompt.service` (which imports `@/db` at line 1), `ollama.service`, `rag-retrieval.service` and `ai-context-pack.service`. 8 test files set `SKIP_ENV_VALIDATION = '1'`.

### A5. Runtime and type-level cycles in the service graph
- Severity: medium. Effort: M.
- Evidence: SCC 1 (5 files): `services/translation-suggestions.service.ts:62` imports `getRagMemoryTrustReport` from `rag-health`; `services/rag-health.service.ts:29` imports `listOpsJobs` from `ops`; `services/ops.service.ts:39` imports `listWorkspaceOptions` from `translation-suggestions` (runtime cycle). `translation.service.ts:21` -> `translation-suggestions`, `translation-suggestions.service.ts:63` -> `evaluation` (`resolveTieWithLlmJudge`), `evaluation.service.ts:36-37` -> `translation` and `translation-suggestions` (type-only). SCC 2: `services/rag-retrieval.service.ts:33` imports a type from `ai-context-pack`, which imports runtime values from `rag-retrieval` (`ai-context-pack.service.ts:16`). `ai-context-pack.service.ts:322` uses `await import('./context.service')`, a pattern usually added to dodge load-order problems.
- Why it matters: cycles make the module load order matter, so moving a top-level constant or splitting a file can produce `undefined` at import time in the worker or route. They also block splitting into bounded contexts, because every context depends on every other.
- Refactor step: (1) move shared DTO types (`TranslationForEvaluation`, `WorkspaceOptionDto`, `AiContextTranslationInput`) into `contracts/` so type edges disappear; (2) break the runtime loop by having `ops.service` (a reporting module) receive workspace options as input or call a read-only query module, not `translation-suggestions`; (3) add `madge --circular` or an eslint `import/no-cycle` rule in warn mode, then error mode once the count is zero.
- Verification: confirmed. Every cited import line matches exactly. The runtime edges are used only inside functions (`ops.service.ts:647`, `:770`; `rag-health.service.ts:420`; `translation-suggestions.service.ts:2015`), so the cycle does not break module load today; the risk is a future top-level use or a split. Medium is right.

### A6. God modules that mix query, write, policy and report code
- Severity: medium. Effort: L.
- Evidence (lines / exports): `services/workspace.service.ts` 3,414 / 42 (list and count queries `:1442`, `:1859`; STBL/package export `:1242-1430`; dictionary sync `:1072`; approve/unapprove/delete/bulk `:2744-3311`); `services/evaluation.service.ts` 3,532 / 27; `services/dictionary-reference-memory.service.ts` 3,318 / 52 (pure embedding input `:610`, `:671`, `:959`; run state machine `:1337-1408`; queue scheduling `:1537-1766`; status reports `:1996`, `:2267`; retrieval `:2985`, `:3195`); `services/translation-suggestions.service.ts` 2,960 / 25; `services/dictionary.service.ts` 2,836 / 35 with 57 raw `sql` templates; `services/rag-health.service.ts` 2,038; `workers/evaluation.worker.ts` 1,248, where `processSingleEvaluation` alone spans `:507-1031`.
- Why it matters: every change to these files has a wide blast radius, reviews cannot isolate risk, and the approval writers (A3) sit in the same file as read-only list queries.
- Refactor step: split by responsibility behind the existing file as a facade (`export * from './workspace/queries'` and so on), so call sites and the source-text tests (after A1) do not change in the same PR. Suggested cuts: workspace -> `queries`, `approval`, `export`, `dictionary-sync`; dictionary-reference-memory -> `embedding-input` (pure), `index-runs`, `scheduling`, `status`, `retrieval`; evaluation worker -> move `processSingleEvaluation` into `modules/evaluation/run-row.ts` so the worker only wires BullMQ, concurrency slots and progress.
- Verification: confirmed. Line counts are exact (3,414 / 3,532 / 3,318 / 2,960 / 2,836 / 2,038 / 1,248), 42 `export` lines in `workspace.service.ts`, 57 `sql` templates in `dictionary.service.ts`, `processSingleEvaluation` at `workers/evaluation.worker.ts:507`; workspace anchors `:1442`, `:1859`, `:1242`, `:1430`, `:1072`, `:2744`, `:3311` match.

### A7. STBL/DBPF codec is split across lib, scripts and an API route; services import scripts
- Severity: medium. Effort: S.
- Evidence: writers in `lib/stbl-writer.ts:48`, `lib/package-writer.ts:48`, `lib/stbl-preflight.ts:29`; the reader and RefPack decompressor in `scripts/release/package-readback.ts:27`, `:98`, `:157`; mod override in `scripts/release/mod-override.ts:19-67`. Production code imports them: `services/workspace.service.ts:36-37`. The STBL XML codec lives inside a route: `app/api/converter/convert/route.ts:57` `buildStblXml`, `:83` `parseStblXml`, with its own key normalization `toHexInstanceId` (`:37`) next to `parseStblKey` in `lib/stbl-writer.ts:18`.
- Why it matters: the export path that ships approved text to players depends on files under `scripts/`, which are outside the typecheck (A2) and look like tooling to a reader. Two key normalizers can drift.
- Refactor step: create `domain/stbl/` with `binary-writer`, `binary-reader`, `refpack`, `dbpf-package`, `xml-codec`, `preflight`, `mod-override`, `instance-key`. Move files with `git mv` and leave one-line re-exports at the old paths until callers are updated. Byte-level characterization tests already exist (`test:package-export`, `test:package-readback`, `test:mod-override`); run them before and after.
- Verification: confirmed. All anchors match: `services/workspace.service.ts:36-37` import `@/scripts/release/mod-override` and `@/scripts/release/package-readback`; the converter route defines `toHexInstanceId` `:37`, `buildStblXml` `:57`, `parseStblXml` `:83`; `lib/stbl-writer.ts:18` is `parseStblKey`.

### A8. Prompt templates live inside services and are not part of the evaluation prompt hash
- Severity: medium. Effort: M.
- Evidence: `PromptTemplate.fromTemplate` blocks at `services/evaluation.service.ts:2458`, `:2745`, `:2805`, `:3265`, `:3439`, `services/batch-translation.service.ts:339`, `services/pronoun.service.ts:32`. The configurable part comes from `getActivePrompts()` (`evaluation.service.ts:2451`, `batch-translation.service.ts:306`). `lib/evaluation-metadata.ts:19-23` hashes only `EVALUATION_VERSION` (`'sims4-eval-v3.0'`, `:5`) and the configurable `evaluationPrompt`, not the wrapper template.
- Why it matters: freshness (which rows count as stale and which are eligible for auto-approve, see A9) depends on that hash. Moving or reformatting a wrapper template during a "pure" refactor changes what the model sees without changing the hash, so old scores keep counting as current.
- Refactor step: move every template string into `domain/prompts/` as named constants, include the wrapper text in `buildEvaluationPromptHash` only in a deliberate, separate PR (it will mark scores stale: an owner decision), and add a snapshot test that fails when a template changes, so a refactor cannot change one by accident.
- Verification: confirmed with a scope caveat. All seven `PromptTemplate.fromTemplate` sites match; `lib/evaluation-metadata.ts:19-23` hashes only `EVALUATION_VERSION` and `evaluationPrompt`. But `batch-translation.service.ts:339` and `pronoun.service.ts:32` are translation prompts, not evaluation prompts, so they do not feed score freshness; the freshness risk applies to the five `evaluation.service.ts` templates. Today's mitigation is a manual `EVALUATION_VERSION` bump.

### A9. Score freshness rule implemented four times, with a divergence
- Severity: medium. Effort: S.
- Evidence: TS rule `lib/evaluation-metadata.ts:250-260` (`isCandidateScoreStale`: with `freshness === null` it ignores model name). SQL copies: `services/rag-health.service.ts:1924-1933` (when the prompt hash is unavailable it still compares `modelName`), `scripts/ops/full-game-readiness-report.ts:88-92`, `scripts/ops/approve-current-eligible-run.ts:175-178` (inverse form used to pick rows to approve).
- Why it matters: the row picker for approval and the health report can disagree with the in-app staleness badge, and a refactor of one copy will not update the others.
- Refactor step: add `freshScoreSql(scoreAlias, freshness)` / `staleScoreSql(...)` next to `isCandidateScoreStale` in `domain/evaluation/freshness.ts`, plus a parity test (like `tests/review-signal-sql-parity.ts`) that runs both against fixtures. Replace the three SQL copies.
- Verification: confirmed. `isCandidateScoreStale` (`lib/evaluation-metadata.ts:250-260`) returns not-stale when `freshness` is null; `rag-health.service.ts:1924-1933` falls back to version + `modelName` when the prompt hash cannot be loaded; `full-game-readiness-report.ts:88-92` and `approve-current-eligible-run.ts:175-178` match. The divergence shows only on the fallback path (prompt load failure), but the four copies are real.

### A10. Fat API routes with direct database access
- Severity: medium. Effort: M.
- Evidence: 17 route files import `@/db` or `@/db/schema` directly (32 import edges), including `app/api/knowledge/wiki-runs/route.ts` (522 lines; wiki freshness logic and outbound `fetch` to the Fandom API at `:167-219`, raw SQL at `:327-380`), `app/api/workspace/queue-status/route.ts` (508 lines; job collection and DB-backed suggestion reconciliation at `:172-379`), `app/api/workspace/migrate-imports/route.ts` (304 lines; a write transaction over `translations`, `translationSuggestions`, `translationVersions` at `:171`), `app/api/ai/debug-bundle`, `app/api/debug/seed`, `app/api/dictionary/*`, `app/api/packs/*`.
- Why it matters: logic in a route can only be reached over HTTP, cannot be reused by workers or MCP, and is invisible to service-level tests. The migrate-imports write is a data-mutating path outside the service layer (A3).
- Refactor step: route = parse input (zod) + call one service function + map errors. Move each route's private helpers into the matching module (`modules/knowledge/wiki-runs.ts`, `modules/workspace/queue-status.ts`, `modules/workspace/import-migration.ts`). Add an eslint `no-restricted-imports` rule for `app/api/**` banning `@/db` and `drizzle-orm`, warn first, with a short allowlist that shrinks each wave.
- Verification: confirmed. 17 route files with 32 import lines of `@/db` / `@/db/schema`; `wiki-runs/route.ts` is 522 lines with `fetch` at `:181` and raw SQL at `:327-397`; `queue-status/route.ts` 508 lines; `migrate-imports/route.ts` 304 lines with `db.transaction` at `:171`.

### A11. Full Translate runs loop worker -> npm script -> HTTP API -> queue, with a file protocol copied in two places
- Severity: medium. Effort: M.
- Evidence: `workers/workspace-bulk-ai.worker.ts:231-252` spawns `npm` to run `scripts/ops/full-game-automation-run.ts`, passing `SIMS4_HUB_URL`; the script calls the hub API (`full-game-automation-run.ts:225`, `apiPost` at `:274`, approvals at `:721`). Run state and stop requests are JSON files: `STATE_DIR` and `stopRequestPath` are defined in `app/api/workspace/full-translate/shared.ts:7`, `:86` and again in `scripts/ops/full-game-automation-run.ts:178`, `:252`. `workers/knowledge-sync.worker.ts:42`, `:204-237` also spawns `npx tsx scripts/etl/*.ts`.
- Why it matters: the contract (paths, JSON shape, stop semantics) has two definitions and is checked by a source-regex test (A1). Moving either side silently breaks stop/resume. The child process also bypasses the worker's typed job data and the typecheck (A2).
- Refactor step: put the run-state contract (types, paths, read/write helpers) in one module, `modules/full-translate/run-state.ts`, imported by the route, the worker and the script. Later, consider running the orchestration in-process in the worker, calling services directly instead of HTTP, once A3 gives one approval entry point that both paths can share. Keep the HTTP path for remote runs.
- Verification: confirmed. `workers/workspace-bulk-ai.worker.ts:231` picks `npm`/`npm.cmd` and spawns it at `:252`; `STATE_DIR` and `stopRequestPath` exist in both `app/api/workspace/full-translate/shared.ts:7`, `:86` and `scripts/ops/full-game-automation-run.ts:178`, `:252`; `apiPost` `:274` and bulk-approve `:721` match; `workers/knowledge-sync.worker.ts:42` spawns `npx tsx` with `scripts/etl/*.ts` paths at `:204-237`.

### A12. API/UI contracts are declared three times
- Severity: medium. Effort: M.
- Evidence: `WorkspaceListItem` is declared in `services/workspace.service.ts:115`, again in `app/workspace/page.tsx:103`, and as `WorkspaceListItemHook` in `hooks/workspace/useWorkspaceList.ts:12`. `app/workspace/page.tsx` declares 37 local response types (`:103-624`), `app/ai-tasks/page.tsx` 33, `app/prompts/page.tsx` 31. Client components take types from server modules: `components/packs/PacksExplorer.tsx:20-21` (`services/pack-sync.service`, `db/schema`).
- Why it matters: a field renamed in a service compiles fine while the UI reads `undefined`. The MCP server has a fourth copy of the same shapes in its HTTP client.
- Refactor step: create `contracts/` (types and zod schemas only, no runtime imports of `db` or services) for each route group; services return these types, routes validate against them, pages and hooks import them. Start with workspace list/detail and the approval responses.
- Verification: confirmed, one sub-claim refuted. The three `WorkspaceListItem` declarations are at the cited lines; the type counts 37 / 33 / 31 match (per whole file). `PacksExplorer.tsx:20-21` are `import type`, so no server code is bundled, but the drift risk stands. Refuted: the MCP server has no fourth copy of these shapes; `mcp/sims4-hub-mcp-server/src/http-client.ts` declares only generic `QueryValue` / `ApiEnvelope` types.

### A13. Client page god components
- Severity: medium. Effort: L.
- Evidence: `app/workspace/page.tsx` is 8,358 lines with 61 `useState`, 32 `useEffect`, 26 `fetch(` calls and 68 top-level functions/components; it is also the most-changed file (42 commits since 2026-09-01). `app/ai-tasks/page.tsx` 4,049, `app/prompts/page.tsx` 3,844, `app/knowledge-base/page.tsx` 2,566. Some extraction has started (`hooks/workspace/useWorkspaceList.ts` 823, `useWorkspaceQueueState.ts` 553, `useWorkspaceScope.ts` 487).
- Why it matters: the reviewer approval UI lives here; a regression in save or approve state is a direct risk to translation quality, and the file is pinned by source-text tests (A1).
- Refactor step: continue the existing `hooks/workspace/*` pattern: one PR per concern (API client module with typed fetchers from `contracts/`, editor draft/history state, bulk actions, dialogs), keeping the page as the composition root. Do this after A1 and A12, not before.
- Verification: confirmed. 8,358 lines; 61 lines with `useState` (60 calls); 31 `useEffect(` calls (report says 32); 26 `fetch(`; 42 non-merge commits since 2026-09-01 with `git log --full-history --no-merges` (plain `git log` path simplification shows 14, so the count depends on the flag).

### A14. Inverted dependencies between layers
- Severity: medium. Effort: S.
- Evidence: `services/workspace-review-signal-sql.ts:4` imports constants from `components/workspace/review-signals.ts` (a UI folder holding domain rules); `lib/knowledge-sync.manager.ts:1` imports from `services/game-knowledge.service.ts`; `app/api/workspace/approved-quality-audit/route.ts:3` imports `buildApprovedQualityAudit` from the 1,009-line `scripts/ops/approved-quality-sweep.ts`; `services/workspace.service.ts:36-37` imports `scripts/release/*` (A7).
- Why it matters: these edges make "lib is pure", "scripts are tooling" and "components are UI" untrue, so any boundary lint rule will start with exceptions, and moving `scripts/` or `components/` breaks production code.
- Refactor step: move `review-signals.ts` to `domain/review-signals/` (keep its test), move `knowledge-sync.manager.ts` into `services/` or `modules/knowledge/`, move `buildApprovedQualityAudit` and its helpers into `modules/quality/approved-audit.ts` with the script as a thin CLI over it.
- Verification: confirmed. All four imports are at the cited lines (`services/workspace-review-signal-sql.ts:4`, `lib/knowledge-sync.manager.ts:1`, `app/api/workspace/approved-quality-audit/route.ts:3`, `services/workspace.service.ts:36-37`); `scripts/ops/approved-quality-sweep.ts` is 1,009 lines.

### A15. Wiki run fingerprint duplicated with different fields
- Severity: low. Effort: S.
- Evidence: `app/api/knowledge/wiki-runs/route.ts:34-58` builds the fingerprint from sourceLabel, apiMode, **namespaceScope**, pageCount, chunkCount, maxRevisionId, timestamp; `services/wiki-run-archive.service.ts:76-92` builds it without namespaceScope. Bucket logic is also duplicated (`route.ts:82-89`, `wiki-run-archive.service.ts:94-102`; the route accepts any Fandom API label via `isSimsFandomApiSource`, the service only the literal `'sims_fandom_api'`).
- Why it matters: the UI groups runs one way and the archiver dedupes another way, so a run shown as distinct can be archived as a duplicate. Only knowledge-base runs are affected, not translations.
- Refactor step: export one `getWikiRunFingerprint`/`getWikiRunBucket` from `domain/knowledge/wiki-runs.ts`; decide (owner) whether namespaceScope belongs in the key; add a fixture test.
- Verification: unverified (low severity; this pass checked only high and medium findings)

### A16. Glossary QA script uses a different match rule from the app
- Severity: low. Effort: S.
- Evidence: `scripts/qa/check-glossary-violations.ts:45-46` uses `ilike('%term%')` / `notIlike`; the app matches with `sourceHasTerm` (word boundaries, `sourceVariants`, `excludePattern`, `caseSensitive`) in `services/glossary.service.ts:770` via `lib/glossary-matching.ts`.
- Why it matters: the QA report and the in-app glossary checks disagree, so the script cannot be used to verify that a glossary refactor preserved behavior.
- Refactor step: have the script load candidates by SQL and filter with `lib/glossary-matching.ts`, or delete it if `glossary-impact-audit` already covers the need.
- Verification: unverified (low severity; this pass checked only high and medium findings)

### A17. Indexes created outside migrations
- Severity: low. Effort: S.
- Evidence: `scripts/ops/ensure-workspace-performance.ts:8-28` creates six trigram indexes with `create index concurrently if not exists`, and `:46` creates `pg_trgm`; `db/init-extension.ts:8` creates `vector`. None of these are in `db/migrations/`.
- Why it matters: a fresh environment built from migrations is slower than production and differs from the schema the services assume; a schema refactor cannot see these objects.
- Refactor step: record them in a migration (`IF NOT EXISTS`, so it does nothing on production), keep the script for `CONCURRENTLY` builds on large tables, and note the split in the migration header.
- Verification: unverified (low severity; this pass checked only high and medium findings)

### A18. Tests are scattered and discovered by npm script name
- Severity: low. Effort: S.
- Evidence: unit tests live in `scripts/test-*.ts` (31 files next to ops scripts), `tests/*.test.ts` (12), and `components/workspace/review-signals.test.ts`; CI runs every `test:*` npm script (`.github/workflows/ci.yml:77-80`).
- Why it matters: a new test that is not wired into `package.json` never runs, and `scripts/` mixes tests with ops tools that write to the database.
- Refactor step: move tests to `tests/` (or co-locate as `*.test.ts`) and run them with `tsx --test` over a glob; keep the `test:*` names as aliases until CI is switched.
- Verification: unverified (low severity; this pass checked only high and medium findings)

## Target module layout

```
domain/                 pure: no db, env, fetch, fs, queue, LLM
  stbl/                 binary + xml codec, refpack, dbpf, preflight, mod-override, instance-key
  text/                 textUtils, protected-syntax, workspace-text-utils, review-signals
  lint/                 translation-lint, translation-standards, translation-review-audit
  glossary/             glossary-matching, glossary-status, prompt formatting
  evaluation/           parsing, safety inspection, verdict, tie policy, freshness (TS + SQL fragment)
  prompts/              all prompt templates + defaults
  translation-status.ts protected statuses, allowed transitions, SQL guard
  knowledge/            wiki run fingerprint/bucket
contracts/              DTO types + zod schemas shared by routes, UI, MCP
infra/                  db client, queue (lib/queue), llm gateway (ollama.service split), env, cache
modules/<context>/      IO orchestration per bounded context:
  workspace/ (queries, approval, export, dictionary-sync, queue-status, import-migration)
  evaluation/ (run-row, batch, judge)   rag/ (retrieval, health, context-pack)
  dictionary/ (import, reference-index, retrieval)   knowledge/   packs/   glossary/   ops/   full-translate/
app/api/**              parse -> one module call -> response; no db/drizzle imports
workers/**              BullMQ wiring, concurrency, progress only
scripts/**              CLIs over modules or HTTP; no library code imported by app
mcp/                    unchanged: HTTP client, later typed by contracts/
```

Dependency rule: `domain` <- `infra` <- `modules` <- (`app/api`, `workers`, `scripts`); `contracts` may be imported by everyone and imports only `domain` types. Enforce with eslint `no-restricted-imports` per folder (warn, then error).

## Strangler path

Each move is `git mv` + a one-line re-export at the old path, the callers switch over in later PRs, and the shim is deleted when the grep is clean. No PR both moves code and changes behavior. Anything that writes `translations` gets a characterization test before it moves.

## Suggested refactor waves

1. **Wave 0: safety net (no production code moves).** A2 (typecheck scripts/worker/proxy, fix 51 errors), A1 (convert source-text assertions that guard behavior into real tests; re-point the rest), A18 test layout, eslint boundary rules in warn mode, cycle check in warn mode. Exit: CI typechecks every TS entry point, and no test reads a file that a later wave moves without a plan.
2. **Wave 1: domain core extraction.** A7 (`domain/stbl`), A4 (`domain/evaluation` pure parts), A9 (freshness helper + parity test), A14 (review-signals, knowledge-sync manager, approved-audit), A15, A16. Byte-level export tests and evaluation guard tests must pass unchanged before and after.
3. **Wave 2: status policy and contracts.** A3 (`domain/translation-status.ts`, one approval entry point, CI grep check), A12 (`contracts/` for workspace list/detail and approval responses), A5 (type edges removed through contracts, runtime cycle broken). Exit: zero cycles; `status: 'approved'` only in the approval module.
4. **Wave 3: split god modules behind facades.** A6 for workspace, dictionary-reference-memory, evaluation (IO part), translation-suggestions, dictionary; move `processSingleEvaluation` out of the worker. Facade files keep the old import paths stable.
5. **Wave 4: thin routes and one orchestration contract.** A10 (move route logic into modules; turn the no-db lint rule into an error), A11 (shared run-state module; in-process orchestration only after Wave 2's single approval path exists), A17 migration for the indexes.
6. **Wave 5: UI.** A13 split `app/workspace/page.tsx` and the other large pages into hooks and typed API clients built on `contracts/`. A8 prompt templates move into `domain/prompts/` with a snapshot test; changing the prompt hash inputs is a separate owner decision, because it marks existing scores stale.

## Verification summary

Adversarial pass on 2026-12-14 against `9d77e5c` (read-only; only this file was edited). Every cited file:line of the high and medium findings (A1-A14) was opened.

- Checked: 14 (4 high, 10 medium). Confirmed: 14. Refuted: 0. Downgraded: 0. Low findings A15-A18: not checked.
- Corrections inside confirmed findings: A2 has 27 typecheck errors in 11 files, not 51 (per-file counts were doubled). A4: 10 env stubs, dynamic import at `:36`. A12: the MCP server has no copy of the workspace DTOs (sub-claim refuted). A13: 31 `useEffect` calls; the 42-commit figure needs `--full-history --no-merges`.
- Caveats for the refactor plan: A5's runtime cycle is only reached inside functions today. A8's freshness risk applies to the five evaluation templates, not the translation and pronoun prompts. A9's divergence only shows when the prompt hash cannot be loaded.
- Commands run: `npx tsc -p <scratch tsconfig including scripts, run-worker.ts, proxy.ts>` (exit 2, 27 errors), plus `sed`/`grep`/`git log` reads.
