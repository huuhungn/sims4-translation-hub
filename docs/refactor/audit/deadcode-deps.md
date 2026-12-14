# Refactor audit: dead code and dependencies

Dimension: deadcode-deps. Read-only audit at `9d77e5c` (branch `docs/refactor-audit`), 2026-12-14.

## Context

How the evidence was gathered:

- **knip 5** (installed in a temp folder outside the repo, run with the repo as cwd, default config, JSON reporter). It flagged 20 unused files, 4 unused deps, 2 unused devDeps, 2 unlisted deps, 123 unused exports, 204 unused exported types and 1 duplicate export. Each finding below was checked again with grep. knip has no config here, so it gets three things wrong:
  - `mcp/sims4-hub-mcp-server` is a separate package with its own `package.json`, so knip lists it as two unused files.
  - Scripts started with `spawn` from `workers/knowledge-sync.worker.ts` look orphaned to knip, so it also marks `sax` as unused.
  - Tests that read source as text (`readFileSync` plus regex) hide real usage.
- **Exports.** Every export knip flagged was grouped by a word-boundary search across `app components hooks lib services workers scripts db tests mcp/src proxy.ts run-worker.ts`:
  - 23 are **dead**: the name appears only at its definition, about 794 lines.
  - 60 are used only inside their own file, so they only need the `export` removed.
  - 40 have the same name in another file and need a manual check.
- **`npm audit --json`** (read-only): 12 findings, 0 critical, 2 high, 10 moderate.
- **Typecheck of files the CI typecheck skips.** A temporary tsconfig in the scratchpad extends the repo config and includes `scripts/**`, `tests/**`, `proxy.ts` and `run-worker.ts`. It finds 27 errors, all in `scripts/`.
- No file in the repo was changed. The other files in `docs/refactor/` were written by the other audit agents.

## Findings

### F1. An unreferenced script deletes every Vietnamese translation in one step

- **Severity:** high | **Effort:** S
- **Evidence:**
  - `scripts/reset-vietnamese-targets.ts:4`: the only guard is the constant `CONFIRM_TOKEN = 'RESET_VIETNAMESE_TARGETS'`, and the error text at lines 11-17 prints the exact command that runs it.
  - `scripts/reset-vietnamese-targets.ts:25-55`: one CTE deletes every `translations` row with `target_locale = 'Vietnamese'`, together with their `translation_suggestions`, `translation_versions` and `semantic_translation_memory` rows.
  - No `package.json` script, doc or code refers to it; knip lists it as an unused file. Last touched 2026-05-08.
- **Why it matters:** this is the 167k approved translations. There is no backup step, no check of the database name or host, and no dry run. During a refactor, an agent that runs "every script" or follows the printed command would wipe the live data, and the only way back is a restore.
- **Recommended step:** delete the file. It stays in git history. If a reset is ever needed, it belongs in `scripts/ops/` with the same backup-first pattern as the `ops:*` scripts.
- **Verification:** confirmed. `scripts/reset-vietnamese-targets.ts:4-55` matches; no npm script, doc or code refers to it (only the generated `.understand-anything/` graph). The `--confirm=` token means it cannot run by accident, but the error text at `:14` prints the full command, so high stands given what it deletes.

### F2. CI typecheck skips `scripts/`, `mcp/`, `proxy.ts` and `run-worker.ts`, and 27 type errors already exist there

- **Severity:** high | **Effort:** M
- **Evidence:**
  - `tsconfig.json` `exclude` lists `"proxy.ts"`, `"run-worker.ts"`, `"scratch"`, `"scripts"` and `"mcp"`. CI only runs `npx tsc --noEmit` (`.github/workflows/ci.yml:68-69`).
  - A scratch tsconfig that adds them back gets 27 errors. 14 come from the ES2017 target, such as BigInt literals in `scripts/test-package-export.ts:8-83`. The other 13 are real drift:
    - `scripts/ops/reevaluate-fallback-scores.ts:148`: `score.blockedReason` is not a field of `CandidateScore`.
    - `scripts/ops/stale-score-reevaluation-run.ts:299`: compares against the risk flag `'glossary_locked_missing'`, which is not in `EvaluationRiskFlag` (`types/index.ts:31-39`), so that branch is probably dead.
    - `scripts/test-evaluation-guards.ts:1744-1746`: duplicate object keys.
    - `scripts/qa/bench-rag-retrieval.ts:108`: `RagTimedOutSource.source` does not exist.
    - `scripts/ops/quality-evaluation-run.ts:249`, `scripts/ops/translation-draft-model-ab.ts:429`, `scripts/live-evaluation-regression.ts:680`, `scripts/etl/import-glossary.ts:40-44`.
  - `proxy.ts` (the auth proxy) and `run-worker.ts` pass today, but nothing checks them.
- **Why it matters:** the `ops:*` scripts write to live translations and run through `tsx`, which does not typecheck. A rename or move in `services/` will pass CI and then fail, or worse, behave differently, only when someone runs an ops script against production data. This is the main safety gap for a behavior-preserving refactor.
- **Recommended step (wave 0, before any refactor):**
  - Add `tsconfig.scripts.json`. It extends the root config, sets `target: ES2020`, and includes `scripts/**`, `tests/**`, `proxy.ts` and `run-worker.ts`.
  - Fix the 13 real errors in their own PR.
  - Add `npx tsc -p tsconfig.scripts.json --noEmit` to the CI `checks` job.
  - Typecheck `mcp/sims4-hub-mcp-server` with its own `tsc -p` (it already has a `build` script).
- **Verification:** confirmed. Reproduced with a scratch tsconfig (`scripts/**`, `tests/**`, `proxy.ts`, `run-worker.ts`): exactly 27 errors. 14 are target-related (13 TS2737 in `scripts/test-package-export.ts`, 1 TS1501 in `scripts/test-pack-sync-safety.ts`); the 13 real ones include `scripts/test-source-snapshot-sql.ts` (TS2352), which the list above omits. `tsconfig.json` exclude and `.github/workflows/ci.yml:68-69` match.

### F3. Three LangChain packages are never imported but ship in the runtime image

- **Severity:** medium | **Effort:** S
- **Evidence:**
  - `package.json:91` `@langchain/community`, `:94` `@langchain/openai` and `:104` `langchain` are imported nowhere in `app components hooks lib services workers db scripts mcp/src` (grep and knip agree).
  - `npm ls` shows they pull in `@langchain/classic`, `openai@7.69.0` and `langsmith@0.14.5`. On disk: `node_modules/@langchain` 57 MB, `openai` 31 MB, `langsmith` 7.1 MB, `langchain` 4.4 MB.
  - They are in `dependencies`, so `Dockerfile:35` (`npm ci --omit=dev`) installs them into the runtime image.
  - `docs/npm-audit-risk-register.md:27` records an earlier high advisory in `langsmith`.
- **Why it matters:** about 100 MB of image and install time, and extra vulnerability surface, for code that is never loaded.
- **Recommended step:** `npm uninstall @langchain/community @langchain/openai langchain`. Then check that `npm ls @langchain/core` still resolves, and run the typecheck, lint, all `test:*` and `npm run build`.
- **Verification:** confirmed, savings slightly overstated. No import of the three packages anywhere; `Dockerfile:35` is `npm ci --omit=dev`. `langsmith` (7.1 MB) stays because `@langchain/core` depends on it, and `@langchain/core`/`ollama` stay in the 57 MB folder; the real drop is about 80 MB (`classic` 12, `community` 18, `langgraph*` ~14, `@langchain/openai` 2.8, `langchain` 4.4, `openai` 31, which only `langsmith` lists as an optional peer).

### F4. `@langchain/ollama` (`ChatOllama`) is only used by tests

- **Severity:** medium | **Effort:** M
- **Evidence:**
  - `services/ollama.service.ts:10` imports `ChatOllama`.
  - It is built only in `getChatModel` (`:1082-1135`, with the `chatModelCache` at `:1065-1075`) and `getRerankModel` (`:1504-1529`, with `rerankModelCache`).
  - Outside the file, these two functions are called only from tests: `scripts/test-local-ai-optional.ts:29,32` and `scripts/test-ollama-think-default.ts:27-28`.
  - Real chat calls go through `invokeOllamaChatText` (`:1142`), which uses `fetch` on `/api/chat` directly (`:1159`).
  - The comment at `:1619` says reranking moved to `/api/embed`, away from `ChatOllama`.
- **Why it matters:** this is dead code that looks like the main LLM entry point. The `think:false` test (`test-ollama-think-default.ts:27`) checks the dead `ChatOllama` object and not the `fetch` path that production uses, so it gives false confidence.
- **Recommended step:**
  - Delete `getChatModel`, `getRerankModel` and both caches.
  - Move the two assertions to the `fetch` path. `invokeOllamaChatText` is already imported at `test-ollama-think-default.ts:22`, and its `think: input.think ?? false` is at `:1169`.
  - Uninstall `@langchain/ollama`.
- **Verification:** confirmed. `services/ollama.service.ts:10,1065,1082,1142,1159,1169,1495,1504,1619` match; the only callers of `getChatModel`/`getRerankModel` outside the file are `scripts/test-local-ai-optional.ts:29,32` and `scripts/test-ollama-think-default.ts:27-28`, and nothing inside the file calls them. Note `test-local-ai-optional.ts:29,32` also needs a replacement assertion, not only the think test.

### F5. `@langchain/core` is only used to fill prompt templates and parse JSON with zod

- **Severity:** medium | **Effort:** M
- **Evidence:** `PromptTemplate.fromTemplate` and `StructuredOutputParser.fromZodSchema` are the only APIs used, in 7 prompt sites:
  - `services/batch-translation.service.ts:307,339,394-397,428`
  - `services/evaluation.service.ts:2452-2555`, `2743-2925` (two templates), `3263-3362` and `3431-3487`
  - `services/pronoun.service.ts:30-63`, reached through `buildPronounAdvisoryContext` (`:96`, `:115`)

  The same file uses a second JSON strategy: `services/evaluation.service.ts:302` (`extractBalancedJsonObject`) and `:341` (`parseWorkspaceOptionBatchJson` with `safeParse`). That gives two ways to extract JSON from LLM output.
- **Why it matters:**
  - A local helper of about 40 lines, `fillTemplate` plus `parseJsonOutput(schema, text)`, could replace a large package.
  - The risk is **prompt bytes**. `parser.getFormatInstructions()` writes LangChain's own JSON-schema wording into each prompt, and `PromptTemplate` handles `{{`/`}}` escaping. Any change to either one changes what the model sees and can move evaluation scores.
- **Recommended step:**
  1. Add a golden test that renders each of the 7 prompts with fixed inputs and snapshots the full string, format instructions included.
  2. Add a test that runs `parser.parse` on sample outputs: a fenced `json` block, bare JSON, and JSON with leading prose.
  3. Write the local helper with byte-identical output and switch all 7 sites to it. Merge `extractBalancedJsonObject` into the helper.
  4. Uninstall `@langchain/core`.

  Do this only after F3 and F4, and keep it as its own PR.
- **Verification:** confirmed. `@langchain/core` is imported only in `services/batch-translation.service.ts:3-4`, `services/evaluation.service.ts:10-11` and `services/pronoun.service.ts:2-3`; exactly 7 `PromptTemplate.fromTemplate` sites (batch :339, pronoun :32, evaluation :2458, :2745, :2805, :3265, :3439). `extractBalancedJsonObject` :302 and `parseWorkspaceOptionBatchJson` :341 match.

### F6. About 1,365 lines of unused UI code are still being maintained

- **Severity:** medium | **Effort:** S
- **Evidence:** knip, confirmed by grep (no imports anywhere):
  - `components/CsvUploadPage.tsx` (677 lines, default export at `:111`) and `lib/csv-upload.ts` (182 lines, used only by that page). It is replaced by `components/UploadCenterPage.tsx` with `lib/tabular-upload.ts`.
  - `components/editor/TokenMenu.tsx` (52), `components/editor/TokenProvider.tsx` (182) and `lib/tokens.ts` (80). `data/tokens.json` (1.5 KB) is read only by `lib/tokens.ts:1`.
  - `hooks/workspace/useWorkspaceInsights.ts` (147). Its only reference is a source-text regex: `scripts/test-glossary-status.ts:69`.
  - `lib/xml-dlc-parser.ts` (45).
  - `CsvUploadPage.tsx`, `TokenMenu.tsx` and `useWorkspaceInsights.ts` were all changed in `a0d8ee3` (2026-12-14, the UI-string translation sweep). Dead files are still costing edit time.
- **Why it matters:** these files make every sweep and refactor larger. Agents and graph tools also treat them as live paths.
- **Recommended step:** delete the 8 files plus `data/tokens.json`. Remove the regex assertion at `scripts/test-glossary-status.ts:69`; the same rule is already asserted on the live page at `:68`. Check `Dockerfile:45`, which copies `data/`.
- **Verification:** confirmed, with a count fix. No importer for any of the files (only intra-group imports: `TokenMenu`/`TokenProvider` -> `lib/tokens`, `CsvUploadPage` -> `lib/csv-upload`); total is 1,365 lines and all three named files were last touched in `a0d8ee3`. It is 7 files plus `data/tokens.json`, not 8. `Dockerfile:45` copies `data/`.

### F7. 23 exported functions are dead (794 lines), 4 of them write to translation tables

- **Severity:** medium | **Effort:** S
- **Evidence:** knip export list plus a repo-wide word search; only the definition matches.
  - Writers to the `translations` table in `services/translation.service.ts`:
    - `upsertLot51EnglishProjection` (`:319`, 125 lines)
    - `applyEvaluationResult` (`:824`, 100 lines)
    - `insertFallbackTranslation` (`:937`, 81 lines)
  - `recordSuggestionEvaluationScore` (`services/translation-suggestions.service.ts:1241`, 114 lines) writes suggestion scores.
  - Dead readers and helpers:
    - `getTranslationGroup` (`translation.service.ts:526`), `listTranslations` (`:1330`), `findDuplicateInstanceIds` (`:180`)
    - `getMemorySuggestionsForString` (`translation-suggestions.service.ts:2830`), `listTranslationSuggestions` (`:1129`)
    - `ingestDictionaryPayload` (`services/dictionary.service.ts:1747`), `formatHexDictionaryKey` (`:1969`)
    - `getTranslationContext` (`services/context.service.ts:343`)
    - `formatDebugErrorResponse` (`lib/errors.ts:105`, 56 lines)
    - `getPackOptionByTag` (`lib/sims-reference.ts:308`), `suggestTabularColumns` (`lib/tabular-upload.ts:124`)
    - `getRagTrustLevel` and `buildRagEvidenceSummary` (`services/rag-retrieval.service.ts:1453,1461`)
    - `scheduleDictionaryReferenceRemoval` (`services/dictionary-reference-memory.service.ts:1545`)
    - `getDefaultDictionaryFallbacks` (`lib/dictionary-import.ts:39`), `isDedicatedTranslationDraftModel` (`lib/translation-draft-model.ts:22`)
    - `previewPronounNormalization` (`services/pronoun.service.ts:66`), `MIN_VECTOR_SIMILARITY` (`lib/vector-thresholds.ts:1`), `vectorDimensions` (`db/schema/vectorType.ts:23`)
  - A further 60 exports are used only inside their own file, for example 15 in `app/api/workspace/full-translate/shared.ts:7-195`.
  - knip also reports 204 unused exported types; these were not checked one by one.
- **Why it matters:** dead writers to the live table are the worst kind of dead code. Their status logic is old, and the next agent that needs "apply an evaluation result" will find and call `applyEvaluationResult` without knowing it is out of date.
- **Recommended step:**
  - One PR per service file that deletes the dead functions. Gate each PR on typecheck plus F2's scripts typecheck plus all `test:*`.
  - Do a second, mechanical PR that removes the `export` from the 60 in-file-only names.
  - Leave the 40 names that also appear elsewhere for a manual pass. Several are copies; see F15.
- **Verification:** confirmed. A word-boundary grep over `app components hooks lib services workers scripts tests db mcp/sims4-hub-mcp-server/src proxy.ts run-worker.ts` finds each of the 23 names exactly once, at the cited definition line. The three `translation.service.ts` functions and `recordSuggestionEvaluationScore` do contain `.update(translations)`/`.insert(translations)`.

### F8. Orphaned ETL and manual scripts are not wired to anything

- **Severity:** low | **Effort:** S
- **Evidence:** knip lists 12 scripts as unused. What is actually going on with each:
  - **knip is wrong:** `scripts/etl/parse-wiki-dump.ts` is started by `workers/knowledge-sync.worker.ts:204`.
  - **Documented, but no npm script:** `scripts/qa/bench-rag-retrieval.ts`, run by hand (`docs/perf/2026-12-performance-notes.md:4,8`). `scripts/etl/load-string-contexts.ts` is named as the loader in `db/schema/gameStringContexts.ts:20`.
  - **Only read as text by a test, no runtime caller:**
    - `scripts/etl/embed-knowledge-base.ts`, `scripts/etl/extract-glossary-candidates.ts` (`scripts/test-knowledge-sync-progress.ts:13-14`)
    - `scripts/qa/check-glossary-violations.ts` (`scripts/test-glossary-status.ts:63`)
  - **No reference at all:**
    - `scripts/parse_ini.ts`, `scripts/etl/check-table.ts` (12 lines), `scripts/etl/load-locale-strings.ts`
    - `scripts/etl/import-glossary.ts`: it has 3 type errors (F2) and is the only user of `csv-parse` (`package.json:124`).
- **Why it matters:** nothing distinguishes a live loader from abandoned code, and the abandoned ones carry type drift.
- **Recommended step:**
  - Add npm scripts for the loaders that are kept (`etl:load-string-contexts`, `etl:load-locale-strings`, `qa:bench-rag`).
  - Ask the owner about `embed-knowledge-base` and `extract-glossary-candidates`.
  - Delete `parse_ini.ts`, `check-table.ts` and `import-glossary.ts`, then uninstall `csv-parse`.

### F9. Errors in how `package.json` declares dependencies

- **Severity:** low | **Effort:** S
- **Evidence:**
  - `app/api/packs/upload-image/route.ts:2` imports `sharp`, but it is not declared. It resolves only because `next` lists `sharp ^0.35.5` as an optional dependency.
  - `@types/papaparse` is in `dependencies` (`package.json:95`), so it ships in the runtime image.
  - `sax` (`:112`) and `@types/sax` (`:122`) are used, by `scripts/etl/parse-wiki-dump.ts:14` (started by the worker). knip is wrong to flag them; keep both.
  - `postcss` is unlisted for `postcss.config.mjs`. It comes in through `@tailwindcss/postcss`, so this is harmless.
- **Why it matters:** if Next ever drops `sharp` from its optional deps, or an `npm ci --omit=optional` is used, image upload breaks with no warning.
- **Recommended step:** `npm i sharp@^0.35` and move `@types/papaparse` to `devDependencies`. Both are lockfile-only changes.

### F10. The npm audit risk register is out of date: two new high findings in a production dependency

- **Severity:** medium | **Effort:** S (register) / M (fix)
- **Evidence:**
  - `npm audit` reports 12 findings: 2 high, 10 moderate.
  - `docs/npm-audit-risk-register.md:3-9` (reviewed 2026-05-19) lists only the moderate `drizzle-kit` → `esbuild` chain.
  - New findings:
    - `exceljs@4.4.0` → `unzipper@0.10.14`, "Zip Slip Arbitrary File Write" (high).
    - `exceljs` itself (high, through `archiver`, `unzipper` and `uuid`).
    - Moderates in `archiver`, `archiver-utils`, `zip-stream`, `glob`, `uuid` and `rimraf`.
  - The fix npm suggests is `exceljs@3.4.0`, a major downgrade. Do not take it.
  - `exceljs` runs on the server against uploaded files:
    - `lib/tabular-upload.ts:167-169` (`workbook.xlsx.load(buffer)`), reached from `app/api/projects/[projectId]/files/import/route.ts:4` and `app/api/converter/convert/route.ts:4`
    - Write-only use in `app/api/converter/convert/route.ts:134-148` and `app/api/dictionary/template/route.ts:12-61`
  - It also runs on the client: `components/UploadCenterPage.tsx:441-446,816`.
- **Why it matters:**
  - Zip Slip needs extraction to disk. The code here only uses in-memory `xlsx.load` and `writeBuffer`, so the real exposure is probably low. This is inferred, not verified: I did not trace whether `xlsx.load` goes through `unzipper`.
  - Even so, the register claims a clean production audit, which is no longer true.
- **Recommended step:**
  - Update the register now: findings, exposure reasoning, decision.
  - Separately, try `overrides` for `unzipper`, `uuid` and `archiver` at patched versions, guarded by the xlsx round-trip tests (`test:dictionary-import-hardening`, `test:community-tm-import`).
  - A longer-term option is to move the server-side read path to a smaller xlsx reader. Not part of this refactor.
- **Verification:** downgraded to low (the register is stale, but there is no reachable exposure). `npm audit` reproduces 12 findings (2 high, 10 moderate) and the register still says 2026-05-19 with only `drizzle-kit`. But `workbook.xlsx.load` uses JSZip (`node_modules/exceljs/lib/xlsx/xlsx.js:2,279`); `unzipper` is required only by the streaming reader `node_modules/exceljs/lib/stream/xlsx/workbook-reader.js`, and no app code uses `stream.xlsx`/`WorkbookReader`. This answers the first "Not verified" item.

### F11. `.dockerignore` lets about 860 MB of local data into the build context

- **Severity:** medium | **Effort:** S
- **Evidence:**
  - `.dockerignore` has 28 lines and does not exclude:
    - `Sims4_XML/` (807 MB)
    - `.codegraph/` (35 MB), `graphify-out/` (18 MB), `.omc/` (2.1 MB)
    - `docs/`, `session_analysis_report.md`, `g_The Sims 4.ini`
  - The builder stage runs `COPY . .` (`Dockerfile:17`), and compose builds with `context: .` (`docker-compose.yml:38-39`).
  - `Sims4_XML` is mounted read-only at runtime (`docker-compose.yml:218`), so the image never needs it.
- **Why it matters:**
  - Every `docker compose build` uploads close to 1 GB of context and invalidates the builder layer cache whenever graph caches change.
  - Local scratch could end up in a builder layer.
- **Recommended step:** add `Sims4_XML`, `.codegraph`, `graphify-out`, `.omc`, `docs`, `session_analysis_report.md`, `g_The Sims 4.ini`, `tools` and `tests/fixtures` (if nothing at build time reads them) to `.dockerignore`. Check that `npm run build` inside Docker still passes.
- **Verification:** confirmed. `.dockerignore` (28 lines) has none of `Sims4_XML` (807 MB), `.codegraph` (35 MB), `graphify-out` (18 MB), `.omc` (2.1 MB) or `docs`; `Dockerfile:17` is `COPY . .`, `docker-compose.yml:38-39` builds with `context: .`, and `:218` mounts `Sims4_XML` read-only.

### F12. Tests that read source text keep dead code alive and block safe moves

- **Severity:** medium | **Effort:** M
- **Evidence:**
  - 16 test files read 75 distinct production source files as text and assert regexes on them. `scripts/test-*.ts` contain 1,605 `assert.match`/`assert.doesNotMatch` calls in total; not all of them target source.
  - Examples:
    - `scripts/test-glossary-status.ts:69` keeps the dead `useWorkspaceInsights.ts` alive (F6).
    - `scripts/test-knowledge-sync-progress.ts:8-24` pins the worker's source layout and the paths of two orphaned scripts (F8).
    - `hooks/workspace/useWorkspaceList.ts` is read 18 times.
  - CI runs every `test:*` except `test:rag-quality` (`.github/workflows/ci.yml:76-82`).
- **Why it matters:** a behavior-preserving extract or move turns these tests red even though behavior is the same. Under time pressure, people then delete or loosen assertions, which weakens the net exactly when it is needed. For this dimension, it also means a dead-code deletion can break CI.
- **Recommended step:** before moving a file, list the tests that `readFileSync` it:

  ```
  grep -lE "read(FileSync)?\(\s*['\"]<path>" scripts tests
  ```

  Rewrite the assertion against the new location in the same PR, or turn it into a behavior test. Never just delete it. The tests dimension owns the wider fix.
- **Verification:** confirmed. Reproduced: 16 test files read 75 distinct source paths as text, 1,605 `assert.match`/`doesNotMatch` calls in `scripts/test-*.ts`, `hooks/workspace/useWorkspaceList.ts` read 18 times, and `scripts/test-knowledge-sync-progress.ts:8-24` pins worker source and both orphan ETL script paths.

### F13. Only `.agent/` is actually tracked; the other "junk" files are local and ignored

- **Severity:** low | **Effort:** S
- **Evidence:**
  - These were never in git history (`git log --all` is empty for each) and are covered by `.gitignore:64-74,97-98`:
    - `fix.py`, `fix2.py`, `fix3.py`
    - `test_ws.ts`, `test_ws2.ts`, `test_ws3.ts`
    - `test-xml-builder.js`, `session_analysis_report.md`, `g_The Sims 4.ini`
    - `scratch/` (21 files), `Sims4_XML/` (807 MB)
  - `.agent/` is tracked: 199 files, 1.9 MB, about 38.5k lines. It is a generic "Antigravity" agent kit (20 agent personas, 36 skills, Python helper scripts, UI CSV data), added in `cfc4f41`. No app code uses it, and eslint ignores it (`eslint.config.mjs:15`).
  - `docs/mcp.md:11` says `.agent/mcp_config.json` "mirrors the same strict JSON" as `.mcp.json`. In fact it is a template with `"YOUR_API_KEY"` and a `//other mcp servers` comment (not valid JSON), and it lists different servers.
  - `AGENTS.md`, `CLAUDE.md` and `.agent/rules/GEMINI.md` are tracked but also listed in `.gitignore`, so the ignore lines do nothing.
- **Why it matters:**
  - `.agent/` adds 38k lines of noise to repo search, graph builds (graphify and codegraph index it) and agent context.
  - The local junk does not affect the repo, but scripts in `scratch/` may still connect to the live DB, for example `scratch/apply_vietnamese_import.ts` and `cleanup_test.ts`.
- **Recommended step:**
  - `git rm -r --cached .agent` (keep the local copy) and add `.agent/` to `.gitignore`.
  - Fix `docs/mcp.md:11`.
  - Remove the dead `.gitignore` lines for tracked files, or keep them and add a comment explaining why.
  - Deleting local junk is the owner's decision and outside the refactor.

### F14. `framer-motion` is used in a narrow area

- **Severity:** low | **Effort:** S
- **Evidence:**
  - `components/AppShell.tsx:5,12` (`MotionConfig reducedMotion="user"`).
  - `app/workspace/page.tsx:6`, used at `:6263-6309`, `:6677-6807`, `:7181` and `:7414`. That file is 8,358 lines long.
- **Why it matters:** this is not dead. Keeping it is fine, but it needs to move with the workspace-page split that other dimensions propose.
- **Recommended step:** when `app/workspace/page.tsx` is split, move each `AnimatePresence` block into the component it animates. Keep `MotionConfig` at the shell so reduced-motion behavior stays the same. No dependency change.

### F15. Ops-run path constants and helpers are copied into 8 files

- **Severity:** low | **Effort:** S
- **Evidence:**
  - `STATE_DIR`, `REPORT_DIR`, `statePath`, `defaultReportPath` and `readStopRequest` are declared again in:
    - `scripts/ops/full-game-automation-run.ts:178-179,248,256,605`
    - `scripts/ops/quality-evaluation-run.ts:75-76,149,153`
    - `scripts/ops/quality-translate-evaluate-run.ts:167-168,231,235`
    - `scripts/ops/stale-score-reevaluation-run.ts:92-93`
    - `scripts/ops/approve-current-eligible-run.ts:58,89`
    - `scripts/ops/approved-memory-propagation-run.ts:65,98`
    - `scripts/ops/full-game-readiness-report.ts:57`
  - `app/api/workspace/full-translate/shared.ts:7-8` has its own copy. That API route reads the state files that `full-game-automation-run.ts` writes, so the path is a contract between processes, kept in two copies.
  - The stale risk flag `'glossary_locked_missing'` appears in 6 of these scripts (e.g. `full-game-automation-run.ts:197`) but is not in `EvaluationRiskFlag`.
- **Why it matters:** if a refactor changes one copy of `STATE_DIR`, the AI-tasks page stops seeing active runs, and no test fails.
- **Recommended step:**
  - Move the constants into `lib/ops-run-paths.ts` and import them from the API route and every ops script.
  - Settle the `glossary_locked_missing` question: either add it back to the type, if persisted rows still carry it, or remove it from the scripts.

### F16. Two env loaders that behave differently

- **Severity:** low | **Effort:** S
- **Evidence:**
  - `db/index.ts:4-10` calls `dotenv.config()` and then `.env.local` with `override: true`, but only when `DATABASE_URL` is not set.
  - `lib/load-local-env.ts:1-13` calls `process.loadEnvFile('.env')`. It does not read `.env.local`.
  - `dotenv` is imported in 27 files, `loadLocalEnvFile` in 22.
- **Why it matters:** a script that calls `loadLocalEnvFile()` first gets `DATABASE_URL` from `.env` only, and `db/index.ts` then skips `.env.local`. Which database a script hits therefore depends on import order. Merging the loaders naively could point scripts at a different database.
- **Recommended step:**
  - Record the current behavior in a test: write `.env` and `.env.local` to a temp cwd and assert the final `DATABASE_URL` for both entry styles.
  - Then make `loadLocalEnvFile` the single loader, with the `.env.local` precedence spelled out.
  - Leave `dotenv` in place until every caller has moved.

### F17. No knip config, so dead-code checks stay noisy

- **Severity:** low | **Effort:** S
- **Evidence:** default knip produced the three wrong results described in Context: the MCP package, spawned scripts with `sax`, and scripts that tests only read as text.
- **Why it matters:** without a config, nobody can run the dead-code check as a gate after each refactor wave.
- **Recommended step:** add `knip.json` with:
  - `workspaces` for `.` and `mcp/sims4-hub-mcp-server`
  - `entry` that adds `scripts/etl/*.ts`, `scripts/qa/*.ts`, `scripts/ops/*.ts` and `run-worker.ts`
  - `ignore` for `.agent/**`, `scratch/**` and `graphify-out/**`

  Run it in CI as information only, with no failure, until F6 and F7 have landed.

## Suggested refactor waves (dead code and dependencies)

Each wave is one or more small PRs. Every PR runs `npx tsc --noEmit`, the scripts typecheck from F2, `npx eslint .`, all `test:*` and `npm run build`. None of them touch the database.

| Wave | Content | Findings | Check |
|---|---|---|---|
| 0: safety net | Delete `reset-vietnamese-targets.ts`. Add `tsconfig.scripts.json` and its CI step, fix the 13 real type errors. Add `knip.json` (informational). | F1, F2, F17 | Scripts typecheck is green in CI on the head commit |
| 1: free removals | Uninstall `langchain`, `@langchain/community` and `@langchain/openai`. Declare `sharp` and move `@types/papaparse`. Update the `.dockerignore` lines. Untrack `.agent/` and fix `docs/mcp.md`. Update the npm audit register. | F3, F9, F11, F13, F10 (register) | `npm ls` is clean. Docker build context is below 50 MB. Audit register matches `npm audit` |
| 2: dead files | Delete the CSV upload page, Token* editor files, `useWorkspaceInsights`, `xml-dlc-parser` and the orphan scripts, with the matching test-assertion updates. Add npm scripts for the loaders that stay. | F6, F8, F12 (per-file greps) | knip unused files = 0 |
| 3: dead exports | Delete the 23 dead functions, the dead `translations` writers first, one PR per service. Remove `export` from the 60 in-file-only names. | F7 | knip unused exports drop by at least 83. No change in any `test:*` output |
| 4: LangChain exit | Remove `ChatOllama` and its tests, moving the tests to the `fetch` path. Add golden prompt snapshots, then the local template and parser helper, then uninstall `@langchain/core` and `@langchain/ollama`. | F4, F5 | The 7 prompt snapshots are byte-identical before and after. `npm ls @langchain` is empty |
| 5: shared helpers | `lib/ops-run-paths.ts`. Env-loader characterization test, then merge the loaders. Move `framer-motion` blocks as part of the workspace-page split. | F15, F16, F14 | The AI-tasks page still lists runs. The env test gives the same `DATABASE_URL` for both entry styles |

## Not verified

- Whether `exceljs` `xlsx.load` goes through `unzipper`, which decides the real F10 exposure.
- The 204 unused exported types and the 40 export names that also appear in another file.
- Whether persisted evaluation JSON still contains `glossary_locked_missing`, which would need a read-only DB query.
- Whether `embed-knowledge-base.ts` and `extract-glossary-candidates.ts` are still run by hand by the owner.

## Verification summary

Adversarial pass on 2026-12-14 at the same commit. Every high and medium finding was reopened at its cited lines; the low findings were not rechecked.

| Finding | Original | Verdict |
|---|---|---|
| F1 | high | confirmed |
| F2 | high | confirmed (27 errors reproduced; one real error missing from the list) |
| F3 | medium | confirmed (savings about 80 MB, not 100 MB) |
| F4 | medium | confirmed |
| F5 | medium | confirmed |
| F6 | medium | confirmed (7 files plus `data/tokens.json`, not 8) |
| F7 | medium | confirmed |
| F10 | medium | downgraded to low (`xlsx.load` uses JSZip, not `unzipper`) |
| F11 | medium | confirmed |
| F12 | medium | confirmed |

Totals: 10 checked, 9 confirmed, 1 downgraded, 0 refuted, 0 unverified. Wave plan is unchanged; F10's register update stays in wave 1 as documentation only.
