# Refactor audit: ops and repo hygiene

Branch `docs/refactor-audit`, audited 2026-12-14. Read-only: no DB, Redis, Docker or git state was changed.

## Context

- Ops surface: 15 `ops:*` npm scripts plus `audit:*`, `backfill:*`, `archive:*`, `export:*`, `delta:*` (package.json:60-85), 16 files in `scripts/ops/` (one is the PowerShell backup, one is the graphify refresh), 4 in `scripts/release/`, 3 in `scripts/qa/`, 16 in `scripts/etl/`. The TypeScript ops and release scripts total about 9.5k lines. The three biggest are `quality-translate-evaluate-run.ts` (1,253), `full-game-automation-run.ts` (1,142) and `approved-quality-sweep.ts` (1,009).
- Runtime: one image `sims4-translation-hub:local` serves `init-db` (`npm run db:setup` on every `up`), `web` (`node server.js`) and `worker` (`npm run worker` -> `tsx run-worker.ts`). Redis 7, pgvector pg16 and cloudflared complete the stack (docker-compose.yml).
- Config: `lib/env.ts` holds one zod schema with 87 keys. `docker-compose.yml` restates 66 of them for each app service. `.env.example` has 91 keys.
- Generated tool folders (`.understand-anything`, `graphify-out`, `.codegraph`, `.omx`, `.omc`) are not tracked: `git ls-files` returns 0 files for them, and `.gitignore:51-69` ignores them. This was a concern in the old cleanup audit, and it is already fixed.
- Methods used: grep and awk over tracked files, md5 of function bodies to spot drifted copies, and a scratch `tsc --noEmit` over the files that `tsconfig.json` excludes (27 errors, see F3). No DB-touching command was run.

What to keep as is: `scripts/ops/backup-db.ps1`. It validates its parameters (lines 56-61), guards the Slim series (106-110), verifies the restore and is documented in `docs/ops/db-backup-restore.md`. It is the model the other ops tools should follow.

---

## Findings

### F1. Ops CLIs parse flags by hand, silently ignore unknown or `--x=y` flags, and write by default
- **Severity:** high | **Effort:** M
- **Evidence:**
  - 11 identical `readValue` copies, e.g. `scripts/ops/quality-evaluation-run.ts:92-95`, `scripts/ops/approve-current-eligible-run.ts:61`, `scripts/ops/approved-quality-sweep.ts:148`, `scripts/ops/translation-draft-model-ab.ts:91`. There are 10 `readNumber` copies (`approve-current-eligible-run.ts:66`, `quality-evaluation-run.ts:97-102`, ...) and 14 `parseArgs` copies.
  - `readValue` matches only `--name value` (`args.indexOf(name)`). `scripts/evaluate-rag-quality.ts:13-18` and the `test:rag-quality` script (package.json:65) use `--limit=50`, and `scripts/reset-vietnamese-targets.ts:7` uses `--confirm=`. Both styles live in the same repo.
  - No ops script rejects unknown flags (grep for `Unknown (arg|option|flag)` finds nothing).
  - The safety default is not the same across scripts. `approve-current-eligible-run.ts:78` and `approved-memory-propagation-run.ts:87` write unless `--dry-run` is given. `archive-superseded-wiki-runs.ts:15` and `backfill-wiki-context-metadata.ts:30` are dry-run unless `--write` is given.
- **Why it matters:** `npm run ops:approve-current-eligible-run -- --limit=50 --dryrun` is a typo and a different flag style. It ignores both flags and approves up to 500 rows (`limit ... ?? 500`, line 76) against the live hub. The approved Vietnamese data is the asset the refactor must protect.
- **Refactor step:** Add `scripts/ops/_lib/cli.ts` on top of `node:util` `parseArgs` (`strict: true`, typed options, both `--x y` and `--x=y`, unknown flags throw). Move each script's `parseArgs` to it one script at a time and keep every flag name and default as it is (behavior-preserving). Make an unknown flag exit 2. Do not flip write-by-default in this refactor. Record it as a follow-up owner decision: an `--apply` opt-in for the two approval scripts.
- **Verification:** downgraded to medium (facts hold: `readValue` at `approve-current-eligible-run.ts:61-64` is `indexOf`-only, `--limit=50` falls back to 500 at `:76`, `--dryrun` is ignored at `:78`, no script rejects unknown flags, and the two dry-run conventions differ. But the approval itself is posted to `/api/workspace/strings/bulk-approve-best` (`:209`), and the script's own report says the server's hard guards stay authoritative (`:264`). So the worst case is approving up to 500 rows that already pass the server guards, earlier than intended and reversible with bulk unapprove. Existing approved rows are not overwritten or deleted.)

### F2. Approval-gating rules are copied into ops scripts and have already drifted from services
- **Severity:** high | **Effort:** M
- **Evidence:**
  - The `HARD_BLOCKERS` set is copied verbatim in 5 scripts: `full-game-automation-run.ts:189`, `quality-evaluation-run.ts:81-90`, `quality-translate-evaluate-run.ts:180`, `stale-score-reevaluation-run.ts:98`, `translation-draft-model-ab.ts:80`. It includes `'glossary_locked_missing'`. No file in `services/`, `lib/`, `types/`, `app/` or `workers/` emits that flag, and `tsc` rejects it because it is not an `EvaluationRiskFlag` (`stale-score-reevaluation-run.ts:299`, TS2345; type at `types/index.ts:31`). The service copy `services/glossary-impact-audit.service.ts:102-110` (`HARD_BLOCKER_FLAGS`) leaves it out.
  - `hasHardBlocker` has 2 variants (`full-game-automation-run.ts:322` stringifies flags, `quality-evaluation-run.ts:212` does not). `normalizeCandidateScores` has 4 variants: 6 scripts require `id` (`quality-evaluation-run.ts:183-190`), while `services/ops.service.ts:1083-1090` and `services/translation-suggestions.service.ts:555` do not. `scorePercent` is copied 6 times from the private `lib/automation-approval-guards.ts:17`.
  - These copies decide which rows are sent to approval: `full-game-automation-run.ts:394-428` selects with `hasHardBlocker`, then `:721` posts the ids to `/api/workspace/strings/bulk-approve-best`.
  - `scripts/ops/reevaluate-fallback-scores.ts:148` reads `score.blockedReason`, which does not exist on `CandidateScore` (TS2339). The field drifted and the script now always gets `undefined`.
- **Why it matters:** Approval selection client-side follows rules the server no longer has. A refactor that touches risk flags in `services/evaluation.service.ts` will not notice the script copies.
- **Refactor step:** Move `HARD_BLOCKERS`, `hasHardBlocker`, `scorePercent`, `bestScored`, `isNotScored` and `normalizeCandidateScores` into one exported module, extending `lib/automation-approval-guards.ts`, and import it in all scripts. Before merging, add a parity test that runs the current script versions and the shared version over the fixtures in `scripts/test-evaluation-guards.ts`. For `glossary_locked_missing`, decide whether to keep it as a no-op or delete it (it can never match today, so deleting it does not change behavior).
- **Verification:** downgraded to medium (facts hold: 5 verbatim `HARD_BLOCKERS` copies, `glossary_locked_missing` appears only in `scripts/ops/*`, TS2345 at `stale-score-reevaluation-run.ts:299` and TS2339 at `reevaluate-fallback-scores.ts:148` reproduce. However, the drift makes the script copies stricter, not looser: the extra flag can never match, so it selects nothing extra. `full-game-automation-run.ts:721` still goes through the server's `bulk-approve-best` guards. The duplication is real maintenance debt, but no approval can slip through today. Note also that `services/glossary-impact-audit.service.ts:102` is an audit service, not the approval path, so it is a weak "server copy" reference.)

### F3. CI typecheck skips the auth proxy, the worker entry and every script
- **Severity:** high | **Effort:** S for proxy and worker, M for scripts
- **Evidence:** `tsconfig.json:33-42` excludes `proxy.ts`, `run-worker.ts`, `scripts` and `mcp` (excluded since `eb7a9f3`, 2026-05-08). CI runs only `npx tsc --noEmit` (`.github/workflows/ci.yml:69`). `proxy.ts` is the auth gate (`proxy.ts:3-12`, `verifyAdminSessionToken`). A scratch tsconfig that includes those paths gives **27 errors**, among them `scripts/ops/quality-evaluation-run.ts:249`, `scripts/ops/translation-draft-model-ab.ts:429`, `scripts/qa/bench-rag-retrieval.ts:108`, `scripts/test-evaluation-guards.ts:1744-1746` (duplicate keys in a test fixture, so later keys silently win), `scripts/live-evaluation-regression.ts:680`, plus 14 BigInt/regex-flag errors caused by `target: ES2017`. `proxy.ts` and `run-worker.ts` have 0 errors.
- **Why it matters:** The scripts that write approvals and the auth middleware can break type contracts with no CI signal. F2 was found this way.
- **Refactor step:** Wave 0: remove `proxy.ts` and `run-worker.ts` from `exclude`. They are clean now, so this is free. Then add `tsconfig.scripts.json` (extends root, `target: ES2022`, includes `scripts/**`), fix the 27 errors, and add a second `tsc -p tsconfig.scripts.json` step to CI. Give `mcp/sims4-hub-mcp-server` its own `tsc -p` step.
- **Verification:** confirmed (`tsconfig.json:33-42` excludes `proxy.ts`, `run-worker.ts`, `scripts` and `mcp`, and `ci.yml:69` runs only root `tsc --noEmit`. A scratch tsconfig that extends the root and adds those paths, minus `mcp`, reproduced exactly 27 errors: 13 in `test-package-export.ts` plus 1 regex flag (`test-pack-sync-safety.ts:114`), giving the 14 target errors, plus the cited ops, qa, live-regression and TS1117 duplicate-key errors at `test-evaluation-guards.ts:1744-1746`. `proxy.ts` and `run-worker.ts` gave 0 errors. One mitigation: CI does execute every `test:*` script through tsx, so test scripts run, but ops scripts are neither typechecked nor run.)

### F4. A one-shot destructive reset script lives in the repo and ships in the image
- **Severity:** high | **Effort:** S
- **Evidence:** `scripts/reset-vietnamese-targets.ts:25-50` deletes every Vietnamese row from `translations`, `translation_versions`, `translation_suggestions` and `semantic_translation_memory` in one CTE. Its only guard is the constant `--confirm=RESET_VIETNAMESE_TARGETS` (lines 4-19). It does not check which database `DATABASE_URL` points to and does not check that a backup exists. No npm script runs it. Its last commit is `eb7a9f3` (2026-05-08). `Dockerfile:50` copies all of `scripts/` into the runtime image, so `docker exec sims4-worker npx tsx scripts/reset-vietnamese-targets.ts --confirm=...` would work against the live DB.
- **Why it matters:** It is the single command that wipes the 167k approved rows, kept within reach of an agent or a refactor sweep.
- **Refactor step:** Delete it, since git history keeps it. If the owner wants to keep it, move it to `scripts/danger/`, exclude that folder in `.dockerignore`, and make it refuse unless a backup newer than N hours exists in the `backup-db.ps1` destination and the DB name matches an `--expect-db` flag.
- **Verification:** confirmed (`scripts/reset-vietnamese-targets.ts:25-50` is a single CTE that deletes from `semantic_translation_memory`, `translation_suggestions`, `translation_versions` and `translations` for `target_locale = 'Vietnamese'`. There is no DB-name or backup check, no npm script, and the last commit is `eb7a9f3`. `Dockerfile:50` copies `scripts/`, and `.dockerignore` does not exclude it. It is worse than stated: the refusal message at `:12-14` prints the exact command with the token, so any agent that runs the script once without a flag is handed the destructive invocation.)

### F5. App runtime state lives inside the `.omx` agent-tool folder
- **Severity:** medium | **Effort:** M
- **Evidence:** `services/ollama.service.ts:814-815` persists `ai-chat-provider.json` under `.omx/state`. `app/api/workspace/full-translate/shared.ts:7-8` and `workers/workspace-bulk-ai.worker.ts:30-31` keep full-translate run state and reports in `.omx/state/full-game-automation-runs` and `.omx/reports`. 16 scripts write `.omx/reports` (e.g. `approve-current-eligible-run.ts:58`, `quality-evaluation-run.ts:75-76`). Compose bind-mounts `./.omx` into web and worker (`docker-compose.yml:127`, `:219`). The same folder holds oh-my-codex files: `hud-state.json`, `notify-hook-state.json`, `sessions/`, `skill-active-state.json` and 50 MB of `backups/`.
- **Why it matters:** Resetting or upgrading the agent tool, or cleaning `.omx`, silently drops the chat-provider override and resumable run state. The path is hard-coded in 4 production modules.
- **Refactor step:** Add `lib/runtime-paths.ts` exporting `RUNTIME_STATE_DIR` and `RUNTIME_REPORT_DIR`. Read them from env and default them to today's `.omx/state` and `.omx/reports`, so behavior does not change. Replace the 4 production constants and the script constants. Moving to `var/` or `.hub-runtime/` with a one-time copy is a later, separate change.
- **Verification:** confirmed (`services/ollama.service.ts:814-815`, `app/api/workspace/full-translate/shared.ts:7-8` and `workers/workspace-bulk-ai.worker.ts:30-31` hard-code `.omx` paths, 16 script files reference `.omx`, and compose mounts `./.omx` at `:127` and `:219`. `.omx/state/` holds `ai-chat-provider.json` and `full-game-automation-runs/` next to oh-my-codex files `hud-state.json`, `notify-hook-state.json`, `sessions/` and `skill-active-state.json`. `.omx/backups` is 50M.)

### F6. Production code imports and spawns `scripts/`
- **Severity:** medium | **Effort:** M-L
- **Evidence:**
  - `services/workspace.service.ts:36-37` imports `@/scripts/release/mod-override` and `@/scripts/release/package-readback`.
  - `app/api/workspace/approved-quality-audit/route.ts:3` imports `@/scripts/ops/approved-quality-sweep`. That file starts with `import 'dotenv/config'` (line 1) and detects main through `process.argv[1]` (last lines), so a Next route pulls in a CLI module with env side effects.
  - `workers/workspace-bulk-ai.worker.ts:103-135,231-252` spawns `npm run ops:full-game-automation-run -- --run-id ... --limit ...`. The worker-to-script contract is a list of 20 untyped flags that must match the script's hand-rolled parser (F1).
  - `workers/knowledge-sync.worker.ts:38-42` spawns `npx tsx scripts/etl/...`.
  - This coupling is why `Dockerfile:50` must ship `scripts/`, and why `tsx` is a runtime dependency (`Dockerfile:32-33`, package.json:114).
- **Why it matters:** Renaming a flag or moving a script breaks a production path with no type error, because scripts are not typechecked (F3).
- **Refactor step:** Split each such script into a library function under `services/` (or `lib/release/`) and a thin CLI. `buildApprovedQualityAudit`, `buildModOverride`, `readStbl` and `runFullGameAutomation(options)` move to services. The worker then calls `runFullGameAutomation` in-process with a typed options object, or spawns it with arguments built by the same typed module. Keep the CLIs as wrappers so `ops:*` commands do not change.
- **Verification:** confirmed (`services/workspace.service.ts:36-37` imports `@/scripts/release/*`. `approved-quality-audit/route.ts:3` imports `@/scripts/ops/approved-quality-sweep`, which starts with `import 'dotenv/config'` and ends with a main guard. `workspace-bulk-ai.worker.ts` builds an `npm run ops:full-game-automation-run -- ...` argv. `knowledge-sync.worker.ts:38-42` spawns `npx tsx`. `tsx` is a runtime dependency (`package.json:114`).)

### F7. Compose repeats about 60 env lines per service and restates `lib/env.ts` defaults
- **Severity:** medium | **Effort:** S
- **Evidence:** The `web` environment (`docker-compose.yml:64-125`) and the `worker` environment (`:146-216`) are near-identical blocks of `${X:-default}`. Comparing them by script showed that every default equals the zod default in `lib/env.ts:9-105`, except the three Docker host URLs (`OLLAMA_BASE_URL`, `OLLAMA_FALLBACK_BASE_URLS`, `NINEROUTER_BASE_URL`). The worker block adds 10 keys (`PROCESS_QUEUES`, `EVALUATION_*_CONCURRENCY`, `DICTIONARY_REFERENCE_JOB_*` ...). `PROCESS_QUEUES` is read by `run-worker.ts:193` but is not in the schema. `BATCH_TRANSLATE_BATCH_RETRY_ATTEMPTS` and `OLLAMA_MODEL_UNLOAD_TIMEOUT_MS` are in the schema but not in `.env.example`.
- **Why it matters:** A changed default needs 3 edits (schema, web, worker), and nothing checks them against each other.
- **Refactor step:** Add an `x-app-env: &app-env` block with the shared keys and use `environment: { <<: *app-env, ... }` in web, worker and init-db. This keeps the exact same values. Optional later step: drop the keys whose compose default equals the zod default. Add `PROCESS_QUEUES` and `ALLOW_LOCAL_DICTIONARY_WORKER` to the schema. Add a tiny test that checks every `.env.example` key against the schema keys.
- **Verification:** confirmed (web and worker blocks repeat `${X:-default}` lines. `PROCESS_QUEUES` is read at `run-worker.ts:193` and set in compose at `:156`, but is absent from `lib/env.ts`, and so is `ALLOW_LOCAL_DICTIONARY_WORKER` (`run-worker.ts:135`). `BATCH_TRANSLATE_BATCH_RETRY_ATTEMPTS` (`lib/env.ts:54`) and `OLLAMA_MODEL_UNLOAD_TIMEOUT_MS` (`:42`) are missing from `.env.example`. The claim that every compose default equals the zod default was spot-checked only (`AI_JOB_LLM_TIMEOUT_MS` 43200000 = 12 h), not checked key by key.)

### F8. Compose defaults defeat fail-closed auth, and the DB and Redis listen on all interfaces
- **Severity:** medium | **Effort:** S
- **Evidence:**
  - `ADMIN_PASSWORD: ${ADMIN_PASSWORD:-admin}` (`docker-compose.yml:71`, `:151`) overrides `env_file` and turns a missing password into `admin`. `lib/env.ts:103` deliberately requires it (`min(1)`). The `tunnel` service (`:228-237`) publishes `web` to the internet.
  - `db` publishes `5433:5432` with `postgres/postgres` (`:23-28`). `redis` publishes `6379` (`:6-7`). Neither is bound to `127.0.0.1`.
  - `env_file: .env` passes every secret in `.env`, including the tunnel token and provider API keys, to `init-db`, `web` and `worker` (`:44-45`, `:60-61`, `:142-143`).
- **Why it matters:** One missing line in `.env` exposes the approval UI publicly with `admin/admin`. Postgres, which holds the 167k approved rows, is reachable from the LAN with default credentials.
- **Refactor step:** Change to `${ADMIN_PASSWORD:?ADMIN_PASSWORD must be set}`. Bind the ports to `127.0.0.1:` unless the owner confirms that a LAN consumer (e.g. the home PC) needs them. That needs an owner decision, so ask before changing the bind.
- **Verification:** downgraded to low (the base file does say `ADMIN_PASSWORD: ${ADMIN_PASSWORD:-admin}` at `:71`/`:151` and unbound ports at `:6-7`/`:23-24`. But this machine runs with `docker-compose.override.yml`, which compose merges automatically and which is listed in `.git/info/exclude:12`. It rebinds redis, db and web to `127.0.0.1` with `!override` and puts `tunnel` under a disabled profile, so it is not published to the internet. `.env` sets a non-empty `ADMIN_PASSWORD` (checked for presence only, value not read). The LAN/internet exposure described does not apply to the live stack. What remains is base-file hygiene: a fresh clone without the override, or a deleted `.env` line, would fall back to `admin`. The `:?` fix is still cheap and worth doing.)

### F9. Schema state that migrations do not track, plus a `db:push` script
- **Severity:** medium | **Effort:** S
- **Evidence:** `scripts/ops/ensure-workspace-performance.ts:8-28` creates 6 trigram indexes. 3 of them (`idx_translations_string_key_trgm`, `idx_translations_english_text_trgm`, `idx_translations_ai_suggestion_trgm`) exist in no migration. The other 3 are in `db/migrations/0006_search_and_pagination_indexes.sql`. `db/schema/` declares none of the raw-SQL trgm or hnsw indexes (grep for `trgm|hnsw|gin(` in `db/schema` is empty), while migrations 0006, 0019 and 0020 create them. package.json:17 still has `"db:push": "drizzle-kit push"`. Nothing in the repo calls it except `.agent/` templates.
- **Why it matters:** A fresh `db:setup` gives a different DB than live. `db:push` diffs the live DB against a schema that lacks those indexes and offers to drop them. `strict: true` in `drizzle.config.ts:11` prompts first, but an agent may answer yes. Rebuilding the hnsw indexes is expensive.
- **Refactor step:** Delete the `db:push` (and probably `db:studio`) npm script. Move the 3 missing indexes into a new idempotent migration (`create index if not exists`, not `concurrently` inside a transaction; check the drizzle migrator constraint). Keep `ensure-workspace-performance` as an `ANALYZE`-only helper, or delete it.
- **Verification:** confirmed (`ensure-workspace-performance.ts:16,20,28` create `idx_translations_string_key_trgm`, `idx_translations_english_text_trgm` and `idx_translations_ai_suggestion_trgm`, which appear in no file under `db/`. The other 3 are in `0006_search_and_pagination_indexes.sql`. `db/schema` has no trgm/hnsw/gin declarations. `package.json:17` has `db:push`, and `drizzle.config.ts` has `strict: true`. Whether the 3 indexes exist in the live DB is unverified, because no DB query was allowed.)

### F10. Five ways to load env, each seeing different files
- **Severity:** medium | **Effort:** S-M
- **Evidence:**
  - `import 'dotenv/config'` loads `.env` only: all 13 newer ops scripts (e.g. `approve-current-eligible-run.ts:1`) and `live-evaluation-regression.ts:1`.
  - `dotenv.config()` plus `.env.local` with override: `scripts/archive-superseded-wiki-runs.ts:6-7`, `scripts/ops/glossary-impact-audit.ts:5-6`, and 6 ETL scripts.
  - `loadLocalEnvFile()` uses `process.loadEnvFile('.env')` and swallows errors (`lib/load-local-env.ts:1-13`). 20 files use it, including `run-worker.ts:190`.
  - `db/index.ts:7-10` loads dotenv plus `.env.local`, but only when `DATABASE_URL` is unset.
  - The MCP server parses `.env` by hand (`mcp/sims4-hub-mcp-server/src/http-client.ts:192-215`).
  - Some scripts call `dotenv/config` and `loadLocalEnvFile` both (`scripts/ops/approved-quality-sweep.ts:1,7`).
- **Why it matters:** The same `.env.local` override is used or not depending on which script runs first. Pointing an ops script at a scratch DB through `.env.local` silently targets the live DB in 13 scripts.
- **Refactor step:** Keep `lib/load-local-env.ts` as the single loader and decide on `.env.local` once. Since live ops use `.env`, keep `.env` only and document it. Replace the other 4 patterns. Behavior check: print the resolved `DATABASE_URL` host and DB name, redacted, at the start of every ops script.
- **Verification:** confirmed (`lib/load-local-env.ts` loads `.env` only and swallows errors. `db/index.ts:7-10` reads `.env.local` only when `DATABASE_URL` is unset, so in the 17 files that start with `import 'dotenv/config'` the `.env` value wins and `.env.local` is ignored. `archive-superseded-wiki-runs.ts:6-7` and `glossary-impact-audit.ts:5-6` use dotenv plus `.env.local` override. `approved-quality-sweep.ts` uses both loaders. The "13 scripts" count is low: grep finds 17 files with `dotenv/config` in `scripts/`.)

### F11. HTTP, report and state plumbing copied across ops scripts, with diverging audit identity
- **Severity:** medium | **Effort:** M
- **Evidence:**
  - `authHeaders` is copied 10 times in 4 variants. `quality-evaluation-run.ts:157-165` sends `x-editor-id: admin@sims4.local` (5 scripts). `approve-current-eligible-run.ts:97-105` and `approved-memory-propagation-run.ts:106` send `codex@sims4.local`. `approved-quality-sweep.ts:602-608` and `reevaluate-fallback-scores.ts:205-210` send none.
  - `apiPost` is copied 9 times (`quality-evaluation-run.ts:167-181`).
  - `loadState` and `saveState` are copied 4 times in 3 variants (`full-game-automation-run.ts:599,630`, `quality-evaluation-run.ts:283-287`, `quality-translate-evaluate-run.ts:546-550`).
  - `defaultReportPath` and `writeReports` are copied 6 times, and `getJobRunCircuitKey` 3 times (`quality-evaluation-run.ts:325`).
- **Why it matters:** Who approved a row in `translation_versions` depends on which script did it. Fixing an error-envelope bug in `apiPost` needs 9 edits.
- **Refactor step:** Add `scripts/ops/_lib/hub-client.ts` (`authHeaders(editorId)`, `apiPost`, `apiGet`), `_lib/run-state.ts` and `_lib/reports.ts`. Pass the editor id explicitly per script so today's ids are kept. Do this together with F1.
- **Verification:** confirmed (10 `authHeaders` and 9 `apiPost` copies. `codex@sims4.local` is used in `approve-current-eligible-run.ts:102` and `approved-memory-propagation-run.ts:111`, and `admin@sims4.local` in 5 other scripts. `approved-quality-sweep.ts:602-608` sends no editor id. Without the header, `bulk-approve-best/route.ts:4` falls back to `admin@sims4.local`, so in practice there are 2 recorded identities, not 3.)

### F12. Tests have no runner, and some never run in CI
- **Severity:** medium | **Effort:** S
- **Evidence:** There is no `test` script. CI loops over `package.json` keys that start with `test:` (`.github/workflows/ci.yml:78`). So `check:review-signal-sql-parity` (package.json:28) never runs in CI. `components/workspace/source-diff.test.ts` has no npm script (its header says `npx tsx --test ...`), so it never runs. Tests live in 3 places: `scripts/test-*.ts` (36), `tests/*.test.ts` (11) and `components/workspace/*.test.ts` (2). Some use `node:test` and others are plain assert scripts.
- **Why it matters:** The refactor's safety net is these tests. Tests that are not wired give false confidence during the waves.
- **Refactor step:** Add `"test": "tsx --test 'tests/**/*.test.ts' 'components/**/*.test.ts'"` and keep the per-file `test:*` scripts for the assert-style tests. Rename `check:review-signal-sql-parity` to `test:` or call it from CI. Later, move `scripts/test-*.ts` into `tests/` as `*.test.ts` (pure move, same content).
- **Verification:** downgraded to low (there is no `test` script, and `components/workspace/source-diff.test.ts` really is unwired. But `check:review-signal-sql-parity` is excluded on purpose: its header at `tests/review-signal-sql-parity.ts:1` says it needs Postgres, and it runs `db.transaction`. CI has no database, and it skips `test:rag-quality` for the same reason (`ci.yml:72-75`). The suggested rename to `test:` would break CI. Only one test file is genuinely unwired.)

### F13. Worker entry: copy-paste registration and shutdown that kills long jobs
- **Severity:** medium | **Effort:** S-M
- **Evidence:**
  - `run-worker.ts:224-292` repeats the same 9-line block 7 times. `describeJob` (`:16-55`) branches on display-label strings such as `'AI Eval Worker'`, so a label rename silently changes the logs.
  - `gracefulShutdown` (`:294-301`) awaits `worker.close()` with no timeout, does not close Redis or the postgres pool, and runs again on a second signal.
  - Compose sets no `stop_grace_period` for `worker` (`docker-compose.yml:136-226`), so Docker kills it after 10 s. LLM jobs may run up to 12 h (`AI_JOB_LLM_TIMEOUT_MS` default, `lib/env.ts`, compose `:103`).
  - The dictionary worker uses `maxStalledCount: 0` (`workers/dictionary-reference-index.worker.ts:267`), so a job killed by redeploy fails instead of retrying.
  - The worker runs under `npm` as PID 1 (`docker-compose.yml:141`).
- **Why it matters:** Every `docker compose up -d` redeploy interrupts running evaluation and translation jobs. In-flight work is lost or marked failed.
- **Refactor step:** Make a table `[{ queue: 'eval', label, load: () => import(...), describe }]` and loop over it. The log text stays the same. Add a shutdown timeout and `stop_grace_period: 60s`. Close the Redis connection and the db client. Switch the command to `node --import tsx run-worker.ts` or set `init: true`. The `maxStalledCount` policy is a separate behavior decision.
- **Verification:** confirmed (the 7 near-identical registration blocks are at `run-worker.ts:224-292`, and `describeJob` branches on label strings at `:20` and `:28`. `gracefulShutdown` at `:294-301` has no timeout, does not close Redis or the DB, and is not guarded against a second signal. Compose has no `stop_grace_period` or `init`, the worker command is `npm run worker` (`:141`), and `maxStalledCount: 0` is at `dictionary-reference-index.worker.ts:267`. Nuance: the other workers use BullMQ's default stalled handling, so a killed job is retried after the stall interval rather than lost. Progress is lost, and dictionary jobs fail outright.)

### F14. Two API error formatters
- **Severity:** low | **Effort:** M (shared with the API dimension)
- **Evidence:** `lib/api-response.ts:25-29,51` (`fail` and `toApiError`, used by 53 route files) and `lib/errors.ts:51,105` (`formatErrorResponse` and `formatDebugErrorResponse`). 52 route files build `{ success: false }` inline (70 places), e.g. `app/api/converter/convert/route.ts:33` and `app/api/dashboard/metrics/route.ts:13`. The client side parses with `response.json().catch(() => null)` 9 times in `app/knowledge-base/page.tsx` alone (`:437`, `:448`, ...).
- **Why it matters:** Error shape and logging differ by route, and ops scripts guess both shapes (`quality-evaluation-run.ts:178`).
- **Refactor step:** Point `lib/errors.ts` formatters at `toApiError`, then move the inline routes to `fail()`, one folder per PR.

### F15. No logger: free-form `console` prefixes
- **Severity:** low | **Effort:** M
- **Evidence:** There are 417 `console.*` calls in `scripts/`, 69 in `services/`, 46 in `workers/` and 25 in `app/`, and no logger module. Prefixes for one component differ: `[DictionaryReferenceWorker]` and `[DictionaryReference]`, `[Workspace Bulk AI]` and `Workspace Bulk AI Worker` (`run-worker.ts:276`), `[BatchTranslateWorker]` and `[BatchTranslate]`. `fail()` logs `'[api]'` with no route (`lib/api-response.ts:27`).
- **Why it matters:** Following one job id across worker, service and spawned script logs means grepping for several prefixes.
- **Refactor step:** Add a minimal `lib/log.ts` (`log(scope, msg, fields)` that prints the same text plus `jobId` when given), no new dependency. Adopt it in workers and services first and leave scripts' report printing alone.

### F16. Dead dependencies shipped in the runtime image
- **Severity:** low | **Effort:** S
- **Evidence:** `langchain` (package.json:104), `@langchain/community` (:91) and `@langchain/openai` (:94) have 0 imports in tracked TS/TSX/MJS. They take about 25 MB in `node_modules`, and the runner installs them through `npm ci --omit=dev` (`Dockerfile:35`). `@types/papaparse` sits in `dependencies` (:95).
- **Why it matters:** Bigger image, more `npm audit` surface, slower CI install.
- **Refactor step:** Remove the three packages and move `@types/papaparse` to devDependencies. Check with `npx tsc --noEmit`, `npm run build` and `npm run worker` startup.

### F17. Docker build context and image bloat
- **Severity:** low | **Effort:** S
- **Evidence:**
  - `.dockerignore:1-28` does not exclude `Sims4_XML/` (807 MB, mounted at runtime at `docker-compose.yml:218`), `.codegraph/` (35 MB), `graphify-out/` (18 MB), `mcp/sims4-hub-mcp-server/node_modules` (59 MB), `.omc/`, `.codex/`, `.clinerules/`, `.roo/`, `.kilocode/`, `.aevum/`, `.ruff_cache/`, `docs/` or `design-system/`. `Dockerfile:17` does `COPY . .`.
  - `Dockerfile:56` `chown -R nextjs:nodejs /app` runs after `npm ci` and the standalone copy, which duplicates the `node_modules` layer.
  - `Dockerfile:43-45` copies `app/`, `components/` and `hooks/` into the runtime image for the worker.
- **Refactor step:** Add the missing paths to `.dockerignore`. Use `COPY --chown` for the `npm ci` stage instead of `chown -R`. After F6, check whether the worker still needs `app/` and `components/`.

### F18. Repo clutter and stale docs
- **Severity:** low | **Effort:** S
- **Evidence:**
  - `.agent/` is tracked: 199 files, 1.9 MB (a generic agent kit: `skills/` 134, `agents/` 20, `.shared/ui-ux-pro-max` 27). Last commit `eb7a9f3` (2026-05-08). Only `eslint.config.mjs:15` ignores it and `docs/mcp.md:9-11,100-109` refers to it, including a `C:\Users\VET\...` path from another machine.
  - An empty tracked file `docker` sits at the root (0 bytes, `47c678b`).
  - `docs/repo-cleanup-audit.md` is dated 2026-05-07 and still calls `.understand-anything` tracked (lines 23-30), which is no longer true.
  - The README env sample is stale (`README.md:34` uses port 5432, while compose uses 5433; `EVALUATION_CONCURRENCY=2` and `WORKER_CONCURRENCY=5` differ from the compose defaults 1 and 2). The README documents no `ops:*`, test or backup command.
  - `.gitignore:64,70,73-74,98-99` ignores one-off local junk by name (`fix.py`, `test_ws*.ts`, `g_The Sims 4.ini`, `UNDERSTAND.md`, `session_analysis_report.md`). Those files still sit in the working root, along with `fix2.py`, `fix3.py` and `scripts/test_sync.ts`.
  - `AGENTS.md:9` tells every agent to read `.cobridge/AI_CONTEXT.md`. That file is git-ignored and 60 KB, last changed 2026-04-28.
  - `scripts/etl/glossary_candidates_final.csv` is a data output tracked inside `scripts/`.
- **Refactor step:** `git rm -r .agent docker docs/repo-cleanup-audit.md`. Update `docs/mcp.md` and the README env and commands sections. Add a `docs/ops/README.md` index of `ops:*` commands that states which ones write. Deleting the local junk files is the owner's call, since they are untracked. Then trim the by-name ignore lines. Drop the `.cobridge` pointer from `AGENTS.md`/`CLAUDE.md`, or move what is still true into `docs/`. Move the CSV to `data/`.

---

## Suggested refactor waves (ops-hygiene)

Each wave is one or more small PRs. Every wave runs `npx tsc --noEmit`, `npx eslint .` and the CI `test:*` loop. No wave touches migrations that alter existing tables or rows.

**Wave 0: safety net and deletions (S, no behavior change)**
1. F3: un-exclude `proxy.ts` and `run-worker.ts` in `tsconfig.json` (0 errors today).
2. F12: add the `test` script, and wire `check:review-signal-sql-parity` and `source-diff.test.ts` into CI.
3. F4: delete `scripts/reset-vietnamese-targets.ts`, or move it out of the image.
4. F9: delete the `db:push` npm script.
5. F16 and F18: remove the dead langchain packages, `.agent/`, the empty `docker` file and the stale cleanup audit.
6. F17: complete `.dockerignore`.

**Wave 1: shared ops library (M)**
7. F1 and F11: `scripts/ops/_lib/{cli,hub-client,run-state,reports}.ts`, one script per commit. The flag names, defaults and editor ids stay the same, and unknown flags now fail.
8. F2: move the approval-guard helpers to `lib/automation-approval-guards.ts`, with a parity test over the existing guard fixtures.
9. F3 (rest): `tsconfig.scripts.json` with ES2022, fix the 27 errors, and add the CI step.

**Wave 2: config and runtime boundaries (S-M)**
10. F7: compose `x-app-env` anchor (values identical). Add the schema keys `PROCESS_QUEUES`, `ALLOW_LOCAL_DICTIONARY_WORKER` and the `.env.example` parity test.
11. F10: one env loader, plus a redacted DB-target banner in ops scripts.
12. F5: `lib/runtime-paths.ts`, defaulting to the current `.omx` paths.
13. F8: `${ADMIN_PASSWORD:?}`. The port binding waits for the owner's answer.

**Wave 3: decouple production from scripts (M-L)**
14. F6: move the library parts of `approved-quality-sweep`, `full-game-automation-run` and `release/*` into `services/`, keeping thin CLIs. The bulk worker calls the typed function.
15. F13: table-driven worker registry, shutdown timeout, `stop_grace_period`, closing connections.
16. F9 (rest): a migration for the 3 untracked trigram indexes. Run it only after a `backup-db.ps1 -VerifyRestore` run.

**Wave 4: consistency (M, low risk)**
17. F14: one error formatter.
18. F15: `lib/log.ts`.
19. F12 (rest): move `scripts/test-*.ts` into `tests/`.

Owner decisions to collect before Waves 2 and 3:
- Write-by-default versus `--apply` for `approve-current-eligible-run` and `approved-memory-propagation-run`.
- Whether any LAN host needs ports 5433 and 6379.
- Keep or delete the reset script.
- Whether to delete the dead `glossary_locked_missing` blocker.

## Verification summary

Adversarial pass, 2026-12-14. Each high or medium finding was checked against the cited lines. Typecheck was reproduced with a scratch tsconfig outside the repo. No DB, Redis, Docker or git state was touched.

| Finding | Original | Verdict |
|---|---|---|
| F1 | high | downgraded to medium: the server guards in bulk-approve-best still gate every approval |
| F2 | high | downgraded to medium: the drift is stricter, not looser, and the server re-guards |
| F3 | high | confirmed (27 errors reproduced; proxy and worker are clean) |
| F4 | high | confirmed (the refusal message prints the destructive command) |
| F5 | medium | confirmed |
| F6 | medium | confirmed |
| F7 | medium | confirmed (default parity only spot-checked) |
| F8 | medium | downgraded to low: the local override binds to loopback and disables the tunnel |
| F9 | medium | confirmed (live index presence unverified) |
| F10 | medium | confirmed (17 dotenv/config files, not 13) |
| F11 | medium | confirmed (2 effective identities) |
| F12 | medium | downgraded to low: the parity check needs Postgres and is excluded on purpose |
| F13 | medium | confirmed (non-dictionary jobs are retried, not lost) |

Counts: 13 checked, 9 confirmed, 4 downgraded, 0 refuted, 0 unverified. Low findings F14-F18 were not re-verified.

Wave impact: F8 moves out of Wave 2 priority. Only the `${ADMIN_PASSWORD:?}` change is worth keeping there. F12's Wave 0 item should wire `source-diff.test.ts` only, and leave `check:review-signal-sql-parity` as a local check that needs the DB.
