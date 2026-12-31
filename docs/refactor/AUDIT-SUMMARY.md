# Refactor audit summary

Date: 2026-12-14. Branch `docs/refactor-audit` at `9d77e5c`. Read-only synthesis of the eight dimension reports in
[`audit/`](audit/). The owner delegated every decision, so this file states decisions, not options. The execution
contract is [`SPEC.md`](SPEC.md); the stack choice is [ADR 0001](../adr/0001-stack-decision.md).

## Context

- One Next.js 16.4.6 app (110 route handlers, 20 pages) and one BullMQ worker process (7 workers) share `services/`
  (33.7k lines), `lib/` (8.3k) and `db/` (Drizzle 0.45, 38 SQL files, Postgres 16 + pgvector). `scripts/` holds 22.2k
  lines of ETL, ops runs, release tooling and most tests. The MCP server (`mcp/sims4-hub-mcp-server`, 45 tools) is a
  separate package that talks to the hub only over HTTP.
- Live data: about 167k approved Vietnamese translations. Every finding below was ranked by how much it protects that
  data during the refactor and how many later steps it unblocks.
- Reports and their adversarial verification passes: [architecture](audit/architecture.md),
  [database](audit/database.md), [security](audit/security.md), [tests](audit/tests.md),
  [hotspots](audit/hotspots.md), [ops-hygiene](audit/ops-hygiene.md), [deadcode-deps](audit/deadcode-deps.md),
  [stack](audit/stack.md). 81 high/medium findings were rechecked at their cited lines: 0 refuted, 10 downgraded. The
  only refuted sub-claim (architecture A12: "the MCP server has a fourth copy of the workspace DTOs") is ignored here.
- Corrections carried forward from the verification passes: the scripts typecheck gap is 27 errors, not 51
  (architecture A2); the migration journal has 5 backward `when` entries, not 3 (database H1); there are 7
  `PromptTemplate` sites, not 6 (stack S5); `app/workspace/page.tsx` has 60 `useState` calls, not 32 (hotspots H1).

## Top 15 findings (severity x leverage)

Leverage = how many later waves depend on it. "Track" says whether the fix is a behavior-preserving refactor step (R)
or a deliberate, separately reviewed behavior change (H, hardening), or a change applied to the live database under the backup procedure (D). See SPEC for the tracks.

| # | Finding | Sev | Effort | Track | Sources |
|---|---|---|---|---|---|
| 1 | About 1,550 of 3,270 test assertions regex-match production source text. Any pure move turns CI red, and the "fix" is loosening regexes. This blocks every other wave. | high | M-L | R | [arch A1](audit/architecture.md), [hotspots H2](audit/hotspots.md), [tests F1](audit/tests.md), [deadcode F12](audit/deadcode-deps.md) |
| 2 | CI typecheck skips `scripts/`, `mcp/`, `proxy.ts` (the only auth gate) and `run-worker.ts`. 27 errors already hide there, including approval-script drift. | high | S-M | R | [arch A2](audit/architecture.md), [ops F3](audit/ops-hygiene.md), [deadcode F2](audit/deadcode-deps.md), [tests F8](audit/tests.md) |
| 3 | No ephemeral test database. Locally, `db/index.ts:7-10` falls back to `.env`, which is the live DB, and `lib/queue.ts:263` to the live Redis. DB-backed characterization tests are impossible to add safely. | high | M | R | [tests F3](audit/tests.md) |
| 4 | The "approved or human_edited is protected" rule is hand-copied into at least 5 writers (`services/translation.service.ts:388-419`, `:745`, `:1051`, `:1143`, `:1225`) with zero behavioral tests, and `app/api/workspace/migrate-imports/route.ts:251` guards only `approved`. | high | M | R (+H for the route) | [arch A3](audit/architecture.md), [tests F2](audit/tests.md), [database M1](audit/database.md) |
| 5 | `scripts/reset-vietnamese-targets.ts` deletes every Vietnamese row plus history and memory in one CTE, ships in the image (`Dockerfile:50`) and prints its own confirmation token. | high | S | H | [ops F4](audit/ops-hygiene.md), [deadcode F1](audit/deadcode-deps.md) |
| 6 | `POST /api/workspace/strings/bulk-delete` with `{"scope":"all"}` deletes a whole file, approved rows included; `translation_versions` cascade away with them. An unscoped `tx.delete(translations)` branch is type-allowed and one where-builder bug away from a full-table delete. | high | S (guard) / M (archive) | R (dead branch) + H | [database H4](audit/database.md), [security H3](audit/security.md) |
| 7 | Migration chain cannot rebuild the live schema: 5 journal entries have backward `when` values (the migrator may have skipped them), an orphan `0012_rename_freepack.sql` never runs, the snapshot chain stops at 0029, `db:push` is exposed, CI never replays migrations, and `compose up` applies pending migrations to live with no backup gate. | high | M | R (guards) + D (live DDL) | [database H1, H2, H3, M5, M6, M7](audit/database.md), [ops F9](audit/ops-hygiene.md) |
| 8 | The tracked `docker-compose.yml` publishes Postgres (`postgres/postgres`) and password-less Redis on all interfaces and defaults `ADMIN_PASSWORD` to `admin`; only an untracked override protects this machine. With Redis write access, a forged `workspace-bulk-ai` job `baseUrl` receives `Basic admin:<password>`. | high | S | H | [security H1, H2](audit/security.md), [ops F8](audit/ops-hygiene.md) |
| 9 | Authorization for all 108 non-auth API routes lives in `proxy.ts` and is "tested" by regexes over its source. A matcher or file move silently disables auth. | medium (high leverage) | S | R | [security M3](audit/security.md) |
| 10 | Docker and CI run Node 20 (EOL 2026-04-30) while this PC runs Node 24, so a refactor can pass locally and differ in the container. | high | S | R | [stack S1](audit/stack.md) |
| 11 | The pure rules that decide auto-approval (`inspectTranslationCandidate`, tie policy, output parsing, score freshness) are reachable only through modules that open Postgres at import time; tests stub 10 env vars to reach them. The freshness rule exists 4 times and diverges on the fallback path. | high | M | R | [arch A4, A9](audit/architecture.md) |
| 12 | God service modules mix read queries, approved-row writes, policy and export: `workspace.service.ts` (3,414 lines), `evaluation.service.ts` (3,532), `dictionary-reference-memory.service.ts` (3,318), `translation-suggestions.service.ts` (2,960). The bulk approve/unapprove/delete code shares a file with hot filter SQL. | high | L | R | [arch A6](audit/architecture.md), [hotspots H3, H4, M5, M7](audit/hotspots.md) |
| 13 | `app/workspace/page.tsx` is 8,358 lines (one component spans `:1963-8322`), the most-changed file (42 commits), and the screen that approves translations. DTOs are declared 3 times across page, hook and service. | high | L | R | [hotspots H1, M4](audit/hotspots.md), [arch A12, A13](audit/architecture.md) |
| 14 | Layer inversions: services import `scripts/release/*` and `components/`, a route imports a CLI module with `dotenv` side effects, the worker spawns `npm run ops:*` with 20 untyped flags, and the full-translate run-state file contract is defined twice under the agent-tool folder `.omx`. | medium | M | R | [arch A7, A11, A14](audit/architecture.md), [ops F5, F6](audit/ops-hygiene.md), [stack S6](audit/stack.md), [deadcode F15](audit/deadcode-deps.md) |
| 15 | The LLM layer: 4 unused LangChain packages (about 80 MB, likely cause of `legacy-peer-deps`), dead `ChatOllama` helpers that the think-default test checks instead of the real `fetch` path, LangChain-generated prompt bytes in 7 templates, wrapper templates excluded from the evaluation prompt hash, and 4 copy-pasted concurrency pools that differ in queue order. | medium | M | R | [stack S2-S5](audit/stack.md), [deadcode F3-F5](audit/deadcode-deps.md), [arch A8](audit/architecture.md), [hotspots M3](audit/hotspots.md) |

Also scheduled (not in the top 15, see SPEC waves): service cycles (arch A5), fat routes with direct DB access (arch
A10), hand-rolled ops CLI parsing and copied approval guards (ops F1, F2, F11), 23 dead exported functions including 4
dead `translations` writers and 1,365 lines of dead UI (deadcode F6, F7), worker shutdown that kills long jobs (ops
F13), five env loaders (ops F10, deadcode F16), duplicated compose env (ops F7), session secret fallback and missing
brute-force limit (security M1, M2), MCP all-or-nothing write flag (security M5), non-atomic bulk approve (database M2),
untyped vector SQL (database M3, M4), `.dockerignore` gaps (deadcode F11, ops F17).

## Target architecture

Decision: keep one package and one deploy image (ADR 0001). Introduce two new top-level folders and give the existing
ones strict roles. The architecture report's `modules/<context>/` becomes `services/<context>/`: same boundary, without
rewriting every `@/services/...` import in 110 routes, 7 workers and 83 scripts.

```
domain/                 pure code: no db, env, fetch, fs, process, queue, LLM. node:zlib/crypto/buffer allowed.
  stbl/                 binary writer + reader, refpack, dbpf package, xml codec, preflight, mod-override, instance key
  translation-status.ts PROTECTED_STATUSES, isProtectedStatus(), protectedStatusSql(column), allowed transitions
  evaluation/           output parsing, deterministic checks, safety inspection, verdict, tie policy, freshness (TS + SQL)
  approval-policy/      score thresholds, hard blockers, isSafeAutoApprovalCandidate, ranking (shared with ops scripts)
  prompts/              every prompt template string + local render/parse helpers (replaces @langchain/core)
  text/ lint/ glossary/ review-signals/ knowledge/   moved from lib/ and components/ when touched
contracts/              DTO types + zod schemas shared by routes, pages, hooks (and later MCP). No runtime db/service imports.
lib/                    runtime adapters only: env, queue, session, runtime-paths, log, vector-sql
db/                     schema + migrations, unchanged layout; singleton client unchanged
services/<context>/     IO orchestration per bounded context, old file kept as a re-export facade:
  workspace/            queries, mutations (approve/unapprove/delete/bulk/revert, moved verbatim), export, dictionary-sync
  evaluation/           orchestrators, run-row (from workers/evaluation.worker.ts), tie-break judge
  suggestions/          scores, crud, bulk-approve, workspace-options
  dictionary-reference/ embedding-input (+ its version constant), runs, reset, status, failures, indexer, retrieval
  llm/                  slot-pool, provider-config, chat-invoke, rerank (from ollama.service.ts)
  full-translate/       run-state contract + orchestration library (CLI and worker share it)
  quality/ knowledge/ packs/ glossary/ ops/
app/api/**              parse (zod) -> one service call -> response. No @/db or drizzle-orm imports. Response helpers in _lib/
app/** pages, components/, hooks/   client code: imports contracts/ and client-safe domain/ only (a server page: rule 6)
workers/**              BullMQ wiring, concurrency, progress; registry table in run-worker.ts
scripts/**              thin CLIs over services/ or the HTTP API; shared scripts/ops/_lib (cli, hub-client, run-state, reports)
mcp/                    unchanged HTTP client; tool contracts frozen
```

Dependency rules (enforced with eslint `no-restricted-imports` per folder, warn first, error once the allowlist is
empty; cycles checked with `madge --circular`):

1. `domain` imports only `domain`, `zod` and pure Node built-ins.
2. `contracts` imports only `domain` types and `zod`.
3. `lib` and `db` may import `domain` and `contracts`; never `services`, `app`, `components`, `hooks`, `scripts`.
4. `services` may import `domain`, `contracts`, `lib`, `db` and other services through their facade; no cycles.
5. `app/api` may import `services`, `contracts`, `lib`; not `db` or `drizzle-orm` (allowlist of 17 files shrinks per wave).
6. Client code (`components`, `hooks` and `app/**` outside `app/api`, except server pages) has no runtime import of
   `app/api`, `services`, `db`, `drizzle-orm` or server-only `lib`. A server page (a `page.tsx` without `use client`) may
   import `services` and `lib`; not `app/api`, `db` or `drizzle-orm`.
7. Nothing outside `scripts/` imports `scripts/`. Workers call service functions; spawning `scripts/` is removed.
8. Every write to `translations.status` goes through `services/workspace/mutations` or `services/suggestions` using
   `domain/translation-status`; a CI grep allows the literal `status: 'approved'` only there.
9. Applied migration files and journal entries are immutable.

## Explicitly out of scope

- Changing language, runtime or framework, a desktop shell (Tauri, Electron, MyGo), a Rust/Go STBL CLI, or npm
  workspaces (ADR 0001).
- Drizzle 1.x, BullMQ 6.x, a Next.js major upgrade. Patch updates inside the pinned ranges only.
- Any change to what the model sees: prompt text, `getFormatInstructions()` output, `format: 'json'`, JSON-schema
  structured output, `EVALUATION_VERSION`, and adding wrapper templates to the evaluation prompt hash.
- Schema changes to existing tables beyond idempotent repairs: status CHECK constraint, `NOT NULL` on
  `project_id`/`file_id`, index drops, a new ANN index on `semantic_translation_memory`, cascade rule changes,
  embedding dimension changes.
- Splitting `services/dictionary.service.ts`, `rag-retrieval`, `rag-health`, `UploadCenterPage`, the knowledge-base
  page (cold or lower churn; revisit only if they become hot).
- Moving runtime state out of `.omx` (only made configurable, same default path).
- Deleting untracked local files (`fix*.py`, `scratch/`, `scripts/test_sync.ts`, `Sims4_XML/`).
- Retranslating, re-evaluating or bulk-editing any approved row.
