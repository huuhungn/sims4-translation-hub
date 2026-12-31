# Refactor spec

Date: 2026-12-14. Inputs: [`AUDIT-SUMMARY.md`](AUDIT-SUMMARY.md), the dimension reports in [`audit/`](audit/) and
[ADR 0001](../adr/0001-stack-decision.md). The owner delegated every decision; the defaults below are final unless the
owner overrides one. Finding ids (for example `arch A3`, `db H1`) refer to the dimension reports.

## Tracks

| Track | Meaning | Rule |
|---|---|---|
| R | Behavior-preserving refactor | Same inputs give the same outputs, SQL text, transaction boundaries, HTTP shapes and bytes. A commit either moves code or changes code, never both (hard constraint 1). |
| H | Hardening: a deliberate behavior change for safety | One concern per PR, its own test that shows the old and new behavior, title starts with `Harden:`. Never mixed into an R PR. |
| D | Change applied to the live database | Only through the backup procedure below. Every statement idempotent. |

## Goals

1. **G1 Safety net before any move.** Tests, typecheck and a test database that let later waves prove "nothing changed".
2. **G2 Supported runtime and lean dependencies.** Node 24 everywhere; LangChain removed without changing a prompt byte.
3. **G3 Migration chain that rebuilds the live schema.** Fresh-DB replay in CI and a backup gate in front of the migrator.
4. **G4 One home for the rules that protect approved rows.** Status policy, approval policy, score freshness and the
   STBL codec live in pure `domain/` modules with direct tests.
5. **G5 Enforced layer boundaries.** The dependency rules in AUDIT-SUMMARY hold and are checked by lint.
6. **G6 God modules split behind facades.** The hotspot files become reviewable units without changing call sites.
7. **G7 Ops and runtime hygiene.** Ops CLIs share one strict parser and client; the worker shuts down cleanly; one env
   loader; configurable runtime paths.
8. **G8 Hardening of destructive and exposed paths (track H).** The paths that can wipe or leak the approved data get
   server-side guards.

## Non-goals

- No language, runtime, framework or shell change; no npm workspaces; no Drizzle 1.x, BullMQ 6.x or Next major (ADR 0001).
- No change to prompt text, format instructions, decoding options, `EVALUATION_VERSION` or prompt-hash inputs.
- No retranslation, re-evaluation, re-scoring or bulk edit of approved rows.
- No schema change to existing tables beyond idempotent repairs (no CHECK, NOT NULL, index drops, new ANN index,
  cascade change, embedding dimension change).
- No split of `dictionary.service.ts`, `rag-retrieval`, `rag-health`, `UploadCenterPage`, the knowledge-base page.
- No move of runtime state out of `.omx` (only configurable paths with the same default).
- No new features, no UI redesign, no performance work beyond what falls out of a move.

## Hard constraints

1. **Behavior-preserving.** Track R PRs keep observable behavior identical: HTTP status and JSON shape per route, SQL
   text (checked with `.toSQL()` snapshots where a builder moves), transaction boundaries, queue names and job payloads,
   log lines that ops tooling greps. Moves use `git mv` plus a one-line re-export at the old path; reviewers check
   `git diff --color-moved=zebra` shows only moved blocks. The move/change rule applies per commit: a PR may move and
   change code only as a move-only commit that passes the roadmap's `MOVE-CHECK`, followed by a separate change
   commit; no single commit both moves and changes code.
2. **The 167k approved strings stay untouched.** No PR runs a write against `translations`, `translation_versions`,
   `translation_suggestions` or `semantic_translation_memory` on the live DB. Code that writes those tables gets a
   characterization test (G1) before a wave moves or edits it, and moves verbatim. Writers that no wave touches are
   listed with a reason in `tests/architecture/untouched-writers.json`; CI fails when a PR adds lines to a listed file
   whose writer has no characterization yet. The approved-row checksum (procedure step 3) is
   identical before and after every deploy.
3. **MCP tool contracts unchanged.** Tool names, input schemas, defaults and output shapes of all 45 tools stay the same.
   New tool arguments may only be optional. Gating changes default to today's behavior.
4. **STBL, package and XML export byte-identical on fixtures.** Golden `.stbl`, `.package` and STBL XML fixtures with
   sha256 are committed before `domain/stbl/` moves, and every later PR keeps them byte-identical.
5. **DB backup and read-back before any schema change** (track D): the procedure below, no exceptions. Never let
   `docker compose up` apply a migration by side effect. Never `db:push`, never `db:generate` against the live DB, never
   edit an applied migration or its journal entry.
6. **CI green per PR on the exact head commit:** `tsc --noEmit` (root and scripts configs), `eslint .`, `npm test`, MCP
   `tsc`, and the fresh-DB migration job once it exists. Local green is not enough.
7. **Small PRs.** One concern per PR. At most about 400 changed lines excluding pure `git mv` moves and committed
   fixtures. Each hotspot's characterization tests merge in an earlier PR than its refactor.
8. **No weakening of tests.** A text assertion may be re-pointed or replaced by a behavioral test, never loosened or
   deleted without a behavioral replacement. The text-assertion count is ratcheted in CI and may only fall.
9. **Test isolation.** The test runner forces dead `DATABASE_URL`, `REDIS_URL` and Ollama URLs; DB tests run only
   against a database whose name ends in `_test` and that differs from every URL in `.env` and `.env.local`.
10. **Frozen versions.** `drizzle-orm` 0.45.x, `drizzle-kit` 0.31.x, `bullmq` 5.x, `next` 16.x for the whole program.

## Backup and read-back procedure (track D)

Copied from [database report](audit/database.md#mandatory-backup-and-verify-procedure-before-any-schema-change);
that section is authoritative.

1. Stop the worker and any `ops:*` run; confirm no bulk job is running. Pause every BullMQ queue first and keep it
   paused until the step-6 read-back is done, so no queued job (an evaluation can auto-approve rows) runs in between.
2. Full dump: `scripts\ops\backup-db.ps1 -VerifyRestore -Purpose PreMigration` (not `-Slim`); accept only with the
   `.sha256` file present.
3. Baseline queries saved next to the dump, exactly as in the database report:
   `select status, count(*), md5(string_agg(id::text||':'||version||':'||md5(vietnamese_text), ',' order by id)) from translations group by status;`
   (the `order by id` keeps the checksum deterministic), `translation_versions` count and max id,
   `semantic_translation_memory` count, `drizzle.__drizzle_migrations` rows.
4. Restore into a scratch DB, run `npm run db:migrate` there, time it, rerun step 3; checksums must match.
5. Apply to live once with writers stopped.
6. Rerun step 3 on live and diff; one new `__drizzle_migrations` row per migration; `test:rag-quality` (run without
   `--persist` on the step-4 scratch copy before and after its migration, metrics equal; not on live); open the
   workspace read-only with web started and the worker, queues and scheduled tasks still frozen.
7. Keep the dump until the next verified full dump; log its path in the PR.
8. Rollback is `pg_restore` of the step-2 dump into a fresh DB and a `DATABASE_URL` swap. No hand-written down SQL.

## Acceptance criteria per goal

### G1 Safety net
- `npm test` exists (`scripts/run-tests.mjs` over `tsx --test`), forces dead DB, Redis, Ollama and hub
  (`SIMS4_HUB_URL`) URLs and unsets `ADMIN_PASSWORD`, discovers `scripts/test-*.ts` and every `**/*.test.ts` except
  under `node_modules`, `.next`, `tests/db/**`, `tests/e2e/**` and `mcp/**` (so co-located tests, including under
  `domain/`, are collected; a runner self-test proves it); CI runs it instead of the per-script loop;
  `components/workspace/source-diff.test.ts` runs. (tests F4, F10; ops F12)
- `tsconfig.scripts.json` (target ES2022, includes `scripts/**`, `tests/**`, `proxy.ts`, `run-worker.ts`) is a blocking CI
  step with 0 errors; the 13 real errors are fixed in the PR that adds the config, with type-only edits; a fix that
  would change runtime behavior is deferred as `@ts-expect-error refactor-baseline(<wave>)` and listed in
  `docs/refactor/typecheck-baseline.md`. `mcp/sims4-hub-mcp-server` gets `tsc --noEmit` in CI.
  (arch A2, ops F3, deadcode F2, tests F8)
- A behavioral `proxy()` test asserts 401 for one path per `app/api` top-level folder, 200 for `/api/auth/login`, a
  page redirect, and that `config.matcher` matches `/api/x`. (security M3)
- `tests/db/harness.ts` refuses any DB not ending in `_test` or equal to a `.env`/`.env.local` URL, migrates an empty
  pgvector DB, and isolates tests by `TRUNCATE` of every app table `RESTART IDENTITY CASCADE` plus `obliterate` of every
  BullMQ queue on the test Redis before each test (not a rolled-back transaction: service code writes through other
  pool connections and its own `db.transaction` calls); `npm run test:db` runs `tests/db/**`. (tests F3)
- The approved-protection matrix (`tests/db/approved-protection.db.test.ts`) covers every `translations` writer in
  `translation.service.ts`, the five workspace approval functions and suggestion approval, with recorded expected JSON,
  and is green against unchanged code. (tests F2)
- Golden fixtures committed: STBL and package bytes with sha256, STBL XML round trip of the converter codec, the 7
  rendered prompt templates including format instructions, LLM-replay evaluation flow outputs, workspace scope SQL
  (`toSQL()` for about 12 filter combinations). (tests F5, F6; stack S5)
- `readModuleSource()` helper exists; every source-reading test goes through it; CI fails if the count of
  `assert.match(*Source` rises. (hotspots H2, tests F1)
- `buildWorkspaceScopeWhere` never-empty test exists. (security H3)

### G2 Runtime and dependencies
- `Dockerfile`, CI and `@types/node` on Node 24; `"engines": {"node": ">=24 <25"}`. Compose build plus a web and worker
  smoke test on the scratch stack (a restored full dump of the live volumes; never the live stack) pass. (stack S1)
- `langchain`, `@langchain/community`, `@langchain/openai` removed; `getChatModel`, `getRerankModel` and their caches
  deleted with their test assertions moved to `invokeOllamaChatText`; `@langchain/ollama` removed. (stack S2, S3;
  deadcode F3, F4)
- `domain/prompts/` renders all 7 templates byte-identically to the G1 golden fixtures, the local parser accepts the same
  inputs, then `@langchain/core` is removed. `npm ls @langchain` is empty. (stack S5, deadcode F5)
- `legacy-peer-deps` removed from `.npmrc`, `Dockerfile` and CI if a clean `npm ci` works in a throwaway clone;
  otherwise each conflict is recorded in `docs/npm-audit-risk-register.md`. `sharp` declared, `@types/papaparse` moved to
  devDependencies, register refreshed to match `npm audit`. (stack S4, S10; deadcode F9, F10)

### G3 Migration chain
- Wave-0 read-only facts recorded in `audit/database.md`: `__drizzle_migrations` rows versus the 5 backward journal
  entries (0014, 0016, 0024, 0025, 0026), `sims_pack_type` labels, status counts, NULL `file_id` count, index usage.
- `scripts/test-migration-journal.ts` (no DB) fails on non-increasing `when`, orphan `.sql` files or entries without a
  file. (db H1)
- A CI job with a `pgvector/pgvector:pg16` service runs `db:migrate` on an empty DB and `drizzle-kit check`, and after
  the rebaseline asserts that `drizzle-kit generate` into a temp folder emits nothing. (db M5, H3)
- `db:push` removed from `package.json`. `db/migrate.ts` prints the pending list, exits 0 when nothing is pending, and
  refuses pending migrations unless a verified full dump newer than 24 h exists. No environment variable bypasses it
  (no `MIGRATE_WITHOUT_BACKUP`); only a DB whose name ends in `_scratch` or `_test`, or one with an empty migrations
  table, migrates without a dump. (db H3, M6)
- Track D, idempotent and no-op on live: the `free_pack` to `extra_content` enum repair (orphan file deleted in the same
  PR), the 3 trigram indexes from `ensure-workspace-performance.ts`, a repair migration only for objects the wave-0
  check proves missing, and the 0030-0036 snapshot rebaseline with `SELECT 1;` SQL. GIN and HNSW indexes declared in
  `db/schema`. (db H1, H2, H3, M7; ops F9)

### G4 Domain core
- `domain/stbl/` holds writer, reader, refpack, dbpf, xml codec, preflight, mod-override and both instance-key parsers
  (`toHexInstanceId` and `parseStblKey`, kept separate: they read digit-only keys as decimal and hex respectively, with
  a test pinning the difference); nothing in `services/` imports `scripts/release/*`; export fixtures byte-identical.
  (arch A7)
- `domain/` imports only `domain/`, `zod`, Node built-ins, and `import type` from `types/` and `contracts/`; the pure
  text helpers (`lib/textUtils.ts`, `lib/protected-syntax.ts`, `lib/evaluation-mode.ts`) move there first. The worker
  image copies every top-level folder `run-worker.ts` reaches (`domain`, `contracts`), checked by a test.
- `domain/translation-status.ts` replaces every inline protected-status copy, one call site per commit, each covered by
  the G1 matrix. CI grep: `status: 'approved'` appears only in the approval modules. (arch A3)
- `domain/evaluation/` holds the pure parts of `evaluation.service.ts` with no `db`, `env`, `ollama` or `queue` import;
  `test-evaluation-guards` reaches them without env stubs. Functions that read `env.AUTO_APPROVE_MIN_SCORE_PERCENT`
  move only with the threshold as a parameter, passed by a same-name service wrapper; the same holds for the approval
  policy thresholds. `freshScoreSql`/`staleScoreSql` sit beside
  `isCandidateScoreStale` with a parity test; the 3 SQL copies use them with identical SQL text. (arch A4, A9)
- `domain/approval-policy/` exports `HARD_BLOCKERS`, `hasHardBlocker`, `scorePercent`, `normalizeCandidateScores` and
  the thresholds; the 5 ops scripts and `app/workspace/page.tsx:645` import them; a parity test runs old and new
  versions over the guard fixtures. (ops F2, hotspots M5)

### G5 Boundaries
- eslint `no-restricted-imports` per folder at error level with an empty allowlist: no `services/lib/db/workers` import of
  `app`, `components`, `hooks`, `next` or `scripts`; no `app/api` import of `@/db` or `drizzle-orm`. (stack S6, arch A10,
  A14)
- `madge --circular` reports 0 cycles in CI. (arch A5)
- `contracts/` holds the workspace list, detail and approval DTOs; the page, hooks and service import one declaration.
  (arch A12, hotspots M4)
- The full-translate run-state contract (paths, JSON shape, `runId` normalization) is one module used by route, worker and
  CLI. (arch A11, deadcode F15)

### G6 God modules
- `workspace.service.ts`, `evaluation.service.ts`, `translation-suggestions.service.ts`,
  `dictionary-reference-memory.service.ts` and `ollama.service.ts` are facades of re-exports; no new file under
  `services/<context>/` exceeds 1,000 lines. Mutation code moved verbatim (`--color-moved` review). (hotspots plans 2, 4,
  6, 7, 8)
- `app/workspace/page.tsx` under 1,500 lines composing hooks and panes; `app/prompts/page.tsx` and `app/ai-tasks/page.tsx`
  split per hotspots plans 3 and 5. Request URLs, methods and bodies unchanged (network capture on a scratch project
  before and after). (hotspots H1, M1, M2)
- `createSlotPool` replaces the 4 pools with the enqueue strategy as config; a unit test pins priority order (Ollama) and
  FIFO (OpenModel, NineRouter). (hotspots M3)
- `processSingleEvaluation` lives in `services/evaluation/run-row.ts`; the worker only wires BullMQ. (arch A6)

### G7 Ops and runtime hygiene
- `scripts/ops/_lib/{cli,hub-client,run-state,reports}.ts`: `node:util parseArgs` with `strict: true`, both `--x y` and
  `--x=y`, unknown flags exit 2; every flag name, default and editor id unchanged. (ops F1, F11)
- One env loader with a characterization test for both entry styles; ops scripts print a redacted DB target banner.
  (ops F10, deadcode F16)
- `lib/runtime-paths.ts` defaults to the current `.omx` paths. (ops F5)
- `run-worker.ts` uses a registry table with identical log text, a shutdown timeout, closes Redis and the DB pool;
  compose sets `stop_grace_period: 60s` and `init: true`. (ops F13)
- Compose `x-app-env` anchor with identical values; `PROCESS_QUEUES` and `ALLOW_LOCAL_DICTIONARY_WORKER` in the env
  schema; `.env.example` parity test. (ops F7)
- Dead code removed: 7 dead UI files plus `data/tokens.json`, 23 dead exports (dead `translations` writers first), orphan
  ETL scripts, `.agent/` untracked, empty `docker` file, stale cleanup audit; `.dockerignore` completed; `knip.json` runs
  in CI as information. (deadcode F6-F8, F11, F13, F17; ops F17, F18)

### G8 Hardening (track H)
- `scripts/reset-vietnamese-targets.ts` deleted. (ops F4, deadcode F1)
- Tracked compose: ports bound to `127.0.0.1`, tunnel behind a profile, `${ADMIN_PASSWORD:?}`, Redis `--requirepass`
  wired through `REDIS_URL` for every consumer. (security H1, ops F8)
- `baseUrl` removed from `workspace-bulk-ai` job data; the worker uses `SIMS4_HUB_URL` only. (security H2)
- Bulk delete: the unscoped `else` branch throws; `scope: "all"` requires a confirmation token; approved rows are
  excluded unless `includeApproved` plus the token are sent; deleted rows and their versions are copied into an archive
  table in the same transaction; the filter path schedules semantic removal like the id path. UI updated in the same PR.
  (db H4, security H3)
- `migrate-imports` route moves into `services/workspace/` and protects `human_edited` like `approved`. (arch A3)
- Session: no fallback secret outside tests, `ADMIN_SESSION_SECRET` required (min 32), server-side expiry for every
  token, failure counter on login and Basic auth, constant-time compare. (security M1, M2)
- `runId` validated by regex in API and worker; `GET` embed start/stop route and `debug/seed`, deprecated
  `translations/override` routes deleted; image optimizer `**` patterns removed with `unoptimized` on the two uses;
  security headers added. (security M4, M6, L1, L2, L6, L8; stack S9)
- MCP: `SIMS4_MCP_ENABLE_BULK_DESTRUCTIVE` gates bulk unapprove, deletes and resets, defaulting to the value of
  `SIMS4_MCP_ENABLE_WRITES` so the tool list is unchanged until set; password read only from the passed env, with the
  `.env` walk kept as a fallback for one release and a warning. (security M5)
- Bulk approve and unapprove become one guarded set-based statement after the G1 matrix pins their output. (db M2)

## Wave order

Each wave is several small PRs; a wave starts when the previous wave's exit check is green in CI.

| Wave | Content | Exit check |
|---|---|---|
| 0 | G1 runner, typecheck configs, proxy test, never-empty-where test, `readModuleSource` and ratchet; G2 Node 24; G3 read-only facts, journal test, `db:push` removal, migrate gate; G7 dead `translations` writers and dead `recordSuggestionEvaluationScore` (pulled forward from wave 3: the matrix must not pin dead writers); G8 reset script deletion, compose safe defaults, Redis password, `baseUrl` removal, bulk-delete unscoped throw with protected rows kept, `markBatchTranslationFailure` guard (pulled forward from wave 4: live approved-row wipe paths must not stay open) | `npm test` green under 30 s; scripts typecheck 0 errors; facts recorded |
| 1 | G1 DB harness, approved-protection matrix, golden fixtures; G3 CI fresh-DB replay; G2 LangChain dead packages and `ChatOllama` | matrix and fixtures committed and green on unchanged code |
| 2 | G4 domain extractions (stbl, translation-status, evaluation, approval-policy, freshness); G2 prompt layer and `@langchain/core` removal; G3 track D repairs and rebaseline | fixtures byte-identical; `drizzle-kit generate` empty; approved checksum unchanged |
| 3 | G5 contracts and run-state module, cycle break, boundary lint in warn mode; G7 ops `_lib`, env loader, runtime paths, worker registry, compose anchor, dead code | 0 cycles; lint warnings only on allowlisted files |
| 4 | G6 service splits behind facades (pure parts first, then verbatim mutation moves), `createSlotPool`; G8 bulk delete, session, MCP gating, routes | `--color-moved` review clean; matrix green; DB backup before first deploy |
| 5 | G6 UI page splits; G5 lint to error with empty allowlist; G8 set-based bulk approve; text-assert retirement per file | page under 1,500 lines; boundary lint error-level green |

## Default answers to open questions

| # | Question (source) | Default chosen | Why |
|---|---|---|---|
| 1 | Test runner (tests Proposal 1) | `node:test` through `tsx --test`, no vitest | No new dependency, all 48 files run unchanged, per-file process isolation keeps the env-before-import pattern working |
| 2 | `modules/` versus `services/<context>/` (arch target layout) | `services/<context>/` plus new `domain/` and `contracts/` | Same boundaries without rewriting every service import |
| 3 | Monorepo workspaces (stack S7) | No | Boundary lint gives the benefit; one deploy target |
| 4 | Change language, runtime or add a desktop shell (stack S11) | No, ADR 0001 option A | LLM time dominates; access is a remote browser |
| 5 | Compile the worker instead of `tsx` (stack S6) | Not in this program; revisit after G5 lint is clean | Keeps the image path unchanged while code moves |
| 6 | Keep the reset script (ops F4) | Delete; git history keeps it | It is the single command that wipes the asset |
| 7 | Write-by-default versus `--apply` in approval ops scripts (ops F1) | Keep write-by-default; strict parsing rejects unknown flags | Night automation calls these scripts; the server guards stay authoritative. Callers outside the repo are checked for flags before strict mode merges |
| 8 | `glossary_locked_missing` in scripts (ops F2, deadcode F15) | Remove from scripts if the wave-0 read-only query finds no persisted score carrying it; otherwise add it to `EvaluationRiskFlag` | The data decides; either way no selection changes |
| 9 | `migrate-imports` guards only `approved` (arch A3) | Characterize as is in track R; protect `human_edited` in a track H PR | Safer for human work, and visible as its own change |
| 10 | Bulk delete semantics (db H4, security H3) | Confirmation token for `scope: "all"`, exclude approved by default, archive table for deleted rows and versions | Additive schema, recoverable deletes, UI keeps the feature |
| 11 | LAN access to ports 5433 and 6379 (ops F8) | Loopback only in the tracked compose; tailnet through `tailscale serve` as today | Matches the live override, so no change on this machine |
| 12 | Redis password (security H1, H2) | Add `--requirepass`; inventory every `REDIS_URL` consumer (local and tailnet) and update them in the same change | Closes the job-forgery path |
| 13 | Wiki run fingerprint with or without `namespaceScope` (arch A15) | Include it, in one shared function | Fewer false dedupes; affects knowledge runs only |
| 14 | `.env.local` precedence (ops F10, deadcode F16) | Characterize current behavior first; single loader keeps `.env` as the ops source of truth and honors `.env.local` exactly where `db/index.ts` does today | No script silently switches database |
| 15 | Runtime state in `.omx` (ops F5) | Configurable via `lib/runtime-paths.ts`, default unchanged | Removes hard-coding without moving live run state |
| 16 | One error formatter (security L4, ops F14) | Route errors through `lib/api-response.ts` only where the response bytes stay identical; delete `formatDebugErrorResponse` | Error shapes are part of the HTTP contract |
| 17 | Image optimizer (stack S9, security L2) | `unoptimized` on both `<Image>` uses, remove `**` remote patterns, delete the dead Server Actions limit | Closes the open proxy with no visual change |
| 18 | MCP write gating (security M5) | New bulk-destructive flag defaulting to the writes flag; only optional new arguments | Keeps tool contracts unchanged |
| 19 | Prompt wrapper in the evaluation hash (arch A8) | Not in this program; templates get a snapshot test instead | Changing the hash marks every score stale |
| 20 | `maxStalledCount: 0` on the dictionary worker (ops F13) | Unchanged | Retry policy is a behavior decision outside the refactor |
| 21 | Semantic-memory ANN index, index drops, status CHECK, NOT NULL (db M3, L1-L3) | Out of scope; record measurements only | Schema and planner changes, not refactor |
| 22 | Hidden duplicate pane in the workspace page (hotspots L2) | Delete in its own PR after grepping tests for its text | Dead DOM, no behavior |
| 23 | Untracked `scripts/test_sync.ts` and local junk (tests F3, deadcode F13) | Leave in place; the runner glob `scripts/test-*.ts` never picks it up | Deleting untracked files is irreversible and not needed |
| 24 | Automatic approve paths and protected rows (architect audit 2026-12-16; W8-11) | Automatic approvals (strict auto-approve, approve-best) re-check `status not in ('approved', 'human_edited')` in the `UPDATE`; 0 rows means skipped. Approve-best skips `human_edited` rows unless the request sets `forceApprove`, as W1-10 for strict auto-approve. Explicit human approvals are unchanged | Closes the read-then-await race and the approve-best overwrite of reviewer drafts without changing any response shape |
| 25 | Who is recorded as the actor (architect audit 2026-12-16; W8-13) | Server-side resolver: the actor comes from the authenticated mechanism (session user for the UI, `mcp:<label>` for MCP Basic auth); the `x-editor-id` header is only a label | A client-set header must not choose the name in the audit trail |
| 26 | The judge's error list and old scores (owner decision 2026-12-24; W11-05a) | Newly scored rows store the judge's MQM-style error list as `mqmErrors`. The stored number stays the judge's own; a `critical` error, or one whose severity cannot be read, adds the hard blocker `mqm_critical`; `major` and `minor` are advisory. Scores without a list keep their meaning and validity: no re-score, no `EVALUATION_VERSION` bump, no change to the `buildEvaluationPromptHash` inputs | The owner keeps the scores already made; a mass re-score would replace them |

## Owner decisions

None blocks the program. Every live-database step is idempotent and runs under the backup procedure above, which the
owner's standing authorization covers. One item is reserved for the owner because it changes production data at scale
and is deliberately left out: adding the evaluation wrapper templates to the prompt hash (default 19), which would
mark every existing score stale and change which rows are eligible for auto-approval.
