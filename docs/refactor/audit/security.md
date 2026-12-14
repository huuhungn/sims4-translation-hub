# Security audit (refactor preparation)

Branch `docs/refactor-audit`, read-only audit, 2026-12-14. Dimension: security.

## Context

- Auth model: a single admin (`admin`, role `super-admin`). The login route sets an HMAC-signed cookie
  (`lib/admin-session.ts`). `proxy.ts` (the Next 16 replacement for `middleware.ts`) is the **only** guard: it
  lets `/api/auth/*` through and requires a session cookie or HTTP Basic `admin:<ADMIN_PASSWORD>` for every other
  `/api/*` path. Pages go to `/login` when there is no session.
- 110 route handlers under `app/api`. Apart from `proxy.ts`, only `app/api/auth/me/route.ts` checks the session
  itself. No route handler has its own guard (checked with `grep verifyAdminSessionToken|getBasicAuthUser`).
- Runtime exposure today: `docker-compose.override.yml` (untracked, listed in `.git/info/exclude`) binds web,
  Redis and Postgres to `127.0.0.1` and turns the cloudflared tunnel off. The tailnet reaches web and Redis through
  `tailscale serve --tcp` (override line 2).
- Checked and found sound: no SSRF from user input. Every server-side `fetch` goes to a constant URL (EA store,
  Fandom, Steam in `services/pack-sync.service.ts:20-37,633-646`, `app/api/knowledge/wiki-runs/route.ts:181`) or to
  an env base URL (Ollama, OpenModel, 9Router). `child_process.spawn` is only called with argument arrays, no shell
  (`workers/workspace-bulk-ai.worker.ts:252`, `workers/knowledge-sync.worker.ts:42`). API keys show up in API
  responses only as booleans (`app/api/ai/chat-provider/route.ts:30-32`, `services/rag-health.service.ts:1024,1097`).
  `lib/safe-next-path.ts` handles open-redirect cases and has tests. Production error masking exists in
  `lib/errors.ts:69-79` and `lib/api-response.ts:79-91`.
- What was run: `npx tsx scripts/test-auth-guards.ts` passed. No DB, Redis, Docker or git state changes. No secret
  values were read or printed (only whether each `.env` key is set).

## Findings

### H1. The committed `docker-compose.yml` is unsafe; only an untracked override file protects it
- Severity: high. Effort: S.
- Evidence:
  - `docker-compose.yml:6-7` publishes Redis as `"${REDIS_HOST_PORT:-6379}:6379"` on all interfaces, with no `requirepass`.
  - `docker-compose.yml:23-27` publishes Postgres as `"5433:5432"` on all interfaces, with `POSTGRES_PASSWORD: postgres`.
  - `docker-compose.yml:71` and `:151` set `ADMIN_PASSWORD: ${ADMIN_PASSWORD:-admin}`. When the variable is missing, the dashboard password is `admin`, and `lib/env.ts:103` (`min(1)`) accepts it.
  - `docker-compose.yml:228-237`: the `tunnel` service (cloudflared, `TUNNEL_TOKEN=${CLOUDFLARE_TUNNEL_TOKEN}`) is in the default profile. `.env` still has `CLOUDFLARE_TUNNEL_TOKEN` set (checked that it is non-empty; the value was not read).
  - The only safety net is `docker-compose.override.yml:6-21` (loopback ports, tunnel moved to the `cloudflare-tunnel-disabled` profile). That file is excluded through `.git/info/exclude:12`, so a fresh clone, a worktree or another host does not have it.
- Why it matters: if the override goes missing, one `docker compose up` publishes the database that holds the 167k
  approved translations with a well-known password. It also publishes an unauthenticated Redis and starts a public
  tunnel to an app that may use the password `admin`.
- Recommended step: move the loopback port bindings, the tunnel profile gate and a required `ADMIN_PASSWORD`
  (`${ADMIN_PASSWORD:?ADMIN_PASSWORD is required}`) into the tracked `docker-compose.yml`. Keep only machine-specific
  overrides untracked. Add a Redis `--requirepass` (wired through `REDIS_URL`) before any tailnet exposure. This is a
  config-only change; no app code changes.
- Verification: confirmed. `docker-compose.yml:6-7`, `:23-27`, `:71`, `:151` and `:228-237` read as stated; the base file has no `profiles:` key and no Redis `requirepass`. `git ls-files` lists only `docker-compose.yml`, and `.git/info/exclude:12` excludes the override. Nuance: the `admin` fallback applies only when the project `.env` lacks `ADMIN_PASSWORD`, because compose interpolates `${ADMIN_PASSWORD:-admin}` from that file.

### H2. Anyone who can write to Redis can steal the admin password through the Full Translate worker
- Severity: high. Effort: S.
- Evidence:
  - The API puts `baseUrl` into job data (`app/api/workspace/full-translate/route.ts:132`).
  - The worker trusts `data.baseUrl` from Redis without checking it (`workers/workspace-bulk-ai.worker.ts:92-95`), passes it as `--base-url` (`:110-111`) and sets `SIMS4_HUB_URL` (`:252-257`).
  - The script then sends `authorization: Basic admin:${ADMIN_PASSWORD}` to that URL (`scripts/ops/full-game-automation-run.ts:225,265-275`).
  - Redis has no password and the tailnet can reach it (`docker-compose.override.yml:2`, `docker-compose.yml:6-7`).
- Why it matters: anyone on the tailnet, or on the LAN when the base compose is used, can add a `workspace-bulk-ai`
  job with `baseUrl=http://attacker` and receive the admin password. The same Redis access can enqueue any bulk
  job, including bulk approve and bulk unapprove.
- Recommended step: drop `baseUrl` from the job payload, because the worker already derives it from
  `SIMS4_HUB_URL` / `RUNNING_IN_DOCKER`. If it has to stay, check it against an allowlist (`http://web:3000`,
  `http://localhost:3000`). Add Redis auth (see H1). Longer term, give the worker its own internal credential
  instead of reusing the admin password.
- Verification: confirmed. `app/api/workspace/full-translate/route.ts:132` puts `baseUrl` in the job; `workers/workspace-bulk-ai.worker.ts:92-96` prefers `data.baseUrl` over `SIMS4_HUB_URL` and uses it at `:110-111` and `:256`; `scripts/ops/full-game-automation-run.ts:225,265-275` sends Basic `admin:<ADMIN_PASSWORD>` to `${args.baseUrl}`. Precondition: write access to Redis, which today means loopback or the owner's tailnet (override file). High stands because the tracked compose widens that to the LAN and Redis has no auth.

### H3. Bulk delete by filter can wipe a whole workspace file, approved rows included, with no server-side confirmation
- Severity: high. Effort: S.
- Evidence:
  - `app/api/workspace/strings/bulk-delete/route.ts:17-27,42-48` accepts `{"scope":"all"}` with every filter optional.
  - `services/workspace.service.ts:3056-3086` deletes every row that matches. Without `fileId` the scope resolves to the default workspace file (`:352-353`), and approved rows are not excluded. The audit log records only counts and filters (`:3087-3096`), so there is nothing to restore from.
  - `services/workspace.service.ts:3083-3085` still has an unscoped `tx.delete(translations)` fallback. Today it cannot be reached only because `buildWorkspaceScopeWhere` (`:398-404`) always returns an expression.
  - The only confirmation is client-side (`app/workspace/page.tsx:5351-5377`). By contrast, the dictionary reset requires a typed token (`RESET_DICTIONARY_VECTOR_INDEX`, see `mcp/sims4-hub-mcp-server/src/index.ts:1338-1372`).
- Why it matters: one authenticated request from a script, an agent or a stale UI deletes live approved
  translations. A refactor of the where-clause builder that returns `undefined` would turn this into a full-table
  delete.
- Recommended step: delete the unscoped `else` branch. Require a confirmation token for `scope: "all"`. Exclude
  `status = approved` unless an explicit `includeApproved` flag and the token are both sent. Store the deleted rows'
  `id`, `instanceId`, `vietnameseText` and `status` in the audit details, the way the bulk-approval undo does. Add a
  pure test that asserts the where clause is never empty.
- Verification: confirmed. Route `:17-27,42-48` and service `:3056-3086` read as stated; the filter path goes through `buildWorkspaceWhereClause` (`services/workspace.service.ts:683-685`), which always pushes `buildWorkspaceScopeWhere`, so the `else` at `:3083-3085` is unreachable today but type-allowed (drizzle `and()` returns `SQL | undefined`). Two extra facts for the refactor: the id path (`:3000-3047`) also deletes approved rows, and the filter path does not call `scheduleSemanticRemovalBatch` while the id path does (`:3049`), so semantic memory keeps entries for rows deleted by filter.

### M1. The session secret falls back to the admin password and then to a hardcoded string; non-remember sessions never expire
- Severity: medium. Effort: S.
- Evidence:
  - `lib/admin-session.ts:24`: `ADMIN_SESSION_SECRET || ADMIN_PASSWORD || 'dev-only-admin-session-secret'`.
  - `.env` has `ADMIN_SESSION_SECRET` empty (checked only whether it is set), so cookies are signed with the login password.
  - `proxy.ts` imports only `admin-session`, never `lib/env`, so the env schema (`lib/env.ts:103-104`) does not protect the proxy path.
  - `lib/admin-session.ts:110,138`: when `remember=false`, `exp` is `null`, so the token is valid forever on the server side. There is no server-side revocation; logout only clears the cookie (`app/api/auth/logout/route.ts:6-12`).
- Why it matters: if the env is ever missing, anyone can forge a session with the public constant. A leaked cookie
  stays valid until the password changes.
- Recommended step: refuse the fallback outside `NODE_ENV=test` by throwing in `getSessionSecret`. Require
  `ADMIN_SESSION_SECRET` (min length 32) in `lib/env.ts`. Give every token a server-side `exp` (for example 12 h
  for session cookies), plus a `sessionVersion` env value that can be bumped to revoke all tokens.
- Verification: confirmed. `lib/admin-session.ts:24`, `:110` and `:138` read as stated; `proxy.ts:1-8` imports only `admin-session` and `safe-next-path`. Correction: `ADMIN_SESSION_SECRET` is not empty but absent from both `.env` and `.env.local` (key presence checked, no value read), and `docker-compose.yml` does not pass it either. The token signature compare is already constant-time (`signaturesMatch`, `:65`); only the password compare is not (see M2).

### M2. No brute-force protection on login or Basic auth, and the password compare is not constant-time
- Severity: medium. Effort: M.
- Evidence: `app/api/auth/login/route.ts:17-30` has no rate limit or lockout. `proxy.ts:44-50` accepts Basic
  credentials on every `/api/*` request, so each API call is an unlimited password guess.
  `lib/admin-session.ts:101` compares with `===`.
- Why it matters: the password is the only factor, and it is also the session secret (M1). Exposure through the
  tunnel or tailnet makes online guessing practical.
- Recommended step: add a small Redis-backed (or in-memory) failure counter per IP in `proxy.ts` and the login
  route. Compare with `crypto.timingSafeEqual` on SHA-256 digests. Consider allowing Basic auth only from loopback
  or tailnet addresses (MCP and scripts), since the browser uses the cookie.
- Verification: confirmed. `app/api/auth/login/route.ts:17-30` has no limiter; `proxy.ts:44-50` falls back to Basic on every `/api/*` call; `lib/admin-session.ts:101` uses `===` and Basic reaches it through `:166`. Medium fits the current loopback/tailnet exposure; it becomes high together with H1.

### M3. Authorization lives in one file, and the tests only grep its source
- Severity: medium. Effort: S.
- Evidence: the only API guard is `proxy.ts:62-75`, with matcher `proxy.ts:93-95`. `scripts/test-auth-guards.ts:42-47`
  checks the proxy with regexes over the source text (`doesNotMatch(/debug\/seed/)`). It never calls `proxy()`.
- Why it matters: a refactor can disable auth for all 108 non-auth API routes without failing CI. Examples: renaming
  or moving `proxy.ts`, changing the `config.matcher`, or widening `PUBLIC_API_PREFIXES`.
- Recommended step: before refactor wave 1, add a behavior test. It should import `proxy` and `config`, build
  `NextRequest`s, and assert 401 for a sample of `/api/*` paths (one per top-level folder from `find app/api`), 200
  for `/api/auth/login`, a redirect for pages, and that `config.matcher` still matches `/api/x`. Optionally add a
  `requireAdmin()` helper for the destructive routes as defense in depth.
- Verification: confirmed. `proxy.ts:62-75` and `:93-95` are the only guard; `scripts/test-auth-guards.ts:42-47` only regex-matches source text. `find app/api -name route.ts` gives 110. Extra: `tsconfig.json:38` excludes `proxy.ts`, so `tsc --noEmit` in CI does not typecheck the guard either.

### M4. Path traversal through the `runId` of Full Translate
- Severity: medium. Effort: S.
- Evidence:
  - The API accepts any `runId` string (`app/api/workspace/full-translate/route.ts:20`; `stop/route.ts:14`).
  - That `runId` goes straight into `path.join(STATE_DIR, `${runId}.json`)` and `${runId}.stop.json` (`app/api/workspace/full-translate/shared.ts:82-88`). The result is read (`:108`, via `route.ts:91`), written (`shared.ts:137`, via `stop/route.ts:59-63`) and deleted (`shared.ts:142`, via `route.ts:102-103`).
  - The worker sanitizes the same value (`workers/workspace-bulk-ai.worker.ts:74-77`, `[^a-zA-Z0-9:_-]` becomes `_`), but the API does not.
- Why it matters: an authenticated caller can read any `*.json`, or write or delete any `*.stop.json` path the web
  process can reach (for example `../../../x`), including outside `.omx`.
- Recommended step: move `normalizeFullTranslateRunId` into `shared.ts` and use it in both the API and the worker.
  Add `.regex(/^[A-Za-z0-9:_-]+$/)` to both zod schemas. Assert `path.resolve(p).startsWith(path.resolve(STATE_DIR))`.
- Verification: downgraded to low (the read at `route.ts:91` only decides `shouldResume`; the file content is never returned, since the response at `:137-146` carries `runId` and the snapshot, so it is an existence oracle, not a read primitive. The write at `shared.ts:137` is limited to a path ending in `.stop.json` with a fixed JSON shape, and the delete at `route.ts:102-103` fires only when `<path>.json` also parses. The caller is already the single admin.) The fix is still cheap and worth doing in the same wave.

### M5. The MCP server has every write tool on through one flag, with approved data in reach
- Severity: medium. Effort: M.
- Evidence:
  - The local `.mcp.json:18` sets `SIMS4_MCP_ENABLE_WRITES: "1"`. The gate is all-or-nothing (`mcp/sims4-hub-mcp-server/src/index.ts:144-146,169-176`).
  - With the flag on, any agent session opened in this repo can call `sims4_workspace_bulk_unapprove_strings` (up to 1000 ids, `index.ts:1268-1290`), `sims4_workspace_bulk_approve_strings` (`:1245-1266`), `sims4_glossary_delete` (`:984-1003`) and `sims4_dictionary_reference_reset` (`:1338-1372`).
  - The client reads `ADMIN_PASSWORD` by walking to `.env` from `process.cwd()` (`mcp/sims4-hub-mcp-server/src/http-client.ts:49-53,192-197`). The identity it sends, `x-editor-id`, is chosen by the client (`http-client.ts:48,92`).
- Why it matters: a prompt-injected or confused agent can unapprove or overwrite approved rows at volume, and
  the audit trail shows whatever editor id it claims.
- Recommended step: split the flag into `SIMS4_MCP_ENABLE_WRITES` (single-row edits) and
  `SIMS4_MCP_ENABLE_BULK_DESTRUCTIVE` (bulk unapprove, deletes, resets). Lower the bulk caps for MCP (for example
  100). Require a `confirmation` argument on destructive tools, as `dictionary_reference_reset` already does. Read the
  password only from the env passed by `.mcp.json`, not from the cwd `.env`.
- Verification: confirmed. `.mcp.json:18` (gitignored by `.gitignore:58`, so local only); gate at `mcp/sims4-hub-mcp-server/src/index.ts:144-146,169-176`; tools registered at `:1246` (bulk approve, max 1000), `:1269` (bulk unapprove, max 1000), `:985` (glossary delete) and `:1339` (reference reset with token). `http-client.ts:48,51-53,92,195-196` read as stated; the password order is `SIMS4_MCP_ADMIN_PASSWORD`, then `ADMIN_PASSWORD`, then the `.env` walk.

### M6. A GET request starts and stops a background embedding job
- Severity: medium. Effort: S.
- Evidence: `app/api/etl/embed/route.ts:7-17`. `GET ?action=start` calls `syncManager.start(batchSize)`
  (`lib/knowledge-sync.manager.ts:61`), and `?action=stop` stops it. `batchSize` comes from an unchecked `parseInt`
  (`:9`).
- Why it matters: SameSite=Lax cookies (`app/api/auth/login/route.ts:39-45`) are still sent on top-level cross-site
  GET navigations, so a link can start or stop a long job (CSRF). A GET request with side effects also breaks
  caching and prefetch assumptions during the refactor.
- Recommended step: move `start` and `stop` to a POST handler with a zod schema (`batchSize` as an integer from 1
  to 500). Keep GET only for the SSE stream. Update the caller in the UI at the same time.
- Verification: downgraded to low (the route has no caller at all: grep over `app/`, `components/`, `hooks/` and `scripts/` finds only a filename match and a text read in `scripts/test-knowledge-sync-progress.ts:14`, so there is no UI caller to update. `start` only embeds knowledge rows that lack embeddings (`lib/knowledge-sync.manager.ts:61-90`) and touches no translations, so CSRF impact is load, not data.) Better handled as removal of a dead route in the dead-code wave.

### L1. The production debug/seed endpoint reassigns translations
- Severity: low. Effort: S.
- Evidence: `app/api/debug/seed/route.ts:61-76,118-120`. A POST moves every translation with a null
  `projectId`/`fileId` to the oldest project and file. There is no dry run, and no caller in `app/`, `components/` or
  `hooks/` (grep).
- Why it matters: it is a maintenance mutation on the translations table that sits in the public API surface.
- Recommended step: move the logic to `scripts/ops/` (dry run by default), delete the route, and update the
  assertion in `scripts/test-auth-guards.ts:46-47` to match.

### L2. The image optimizer is an unauthenticated open proxy
- Severity: low. Effort: S.
- Evidence: `next.config.ts:16-27` allows `hostname: '**'` over both http and https. `proxy.ts:94` excludes
  `_next/image` from auth. The only `next/image` use with a dynamic URL is the header preview in
  `components/packs/PacksExplorer.tsx:609-610`. Next 16 blocks local IPs by default (`dangerouslyAllowLocalIP` is
  false), so this is abuse and bandwidth risk, not internal SSRF.
- Recommended step: add `unoptimized` on that preview (stored images are data URIs from
  `app/api/packs/upload-image`) and remove the `**` remote patterns, or restrict them to the EA and Steam CDN hosts.

### L3. Upload and body limits are inconsistent
- Severity: low. Effort: M.
- Evidence:
  - `next.config.ts:11-14` sets body limits of 500 MB.
  - The converter buffers up to 500 MB in memory (`app/api/converter/convert/route.ts:165-169`).
  - `app/api/dlc/import/route.ts:9-22` has no size cap and no zod schema (the form fields are read through `String(...)`).
  - `app/api/projects/[projectId]/files/import/route.ts:30-33` has no size cap.
  - `app/api/ingest/route.ts:19` accepts an unbounded array (the other ingest routes cap at 1,500 rows, for example `ingest/source/route.ts:10,26`).
  - `community-tm/import` (25 MB, zod) and `workspace/export` (`MAX_MOD_PACKAGE_BYTES`) show the right pattern.
- Recommended step: add one shared `parseUpload(formData, { maxBytes, extensions })` helper based on
  `community-tm/import/route.ts:10-17` and use it in the four upload routes. Cap `ingest/route.ts` at 1,500 rows like
  its siblings.

### L4. Error leakage and unused debug error formatter
- Severity: low. Effort: S.
- Evidence:
  - The converter returns the raw `error.message` with status 500 in production (`app/api/converter/convert/route.ts:214-217`).
  - `formatDebugErrorResponse` (`lib/errors.ts:105-160`) returns stacks and has no callers (grep).
  - There are two parallel error formatters: `lib/errors.ts` (43 routes) and `lib/api-response.ts` (53 routes).
- Recommended step: delete `formatDebugErrorResponse`. Send converter errors through `formatErrorResponse`. Settle
  on one formatter as part of the route-handler wave.

### L5. The editor identity is an unchecked client header copied into 29 files
- Severity: low. Effort: S.
- Evidence: `getEditorId` reads `x-editor-id` and trims it, with no length or charset check. The same code is
  repeated in 29 route files, for example `app/api/glossary/route.ts:31-33`,
  `app/api/workspace/strings/bulk-unapprove/route.ts:12-14` and `app/api/translations/override/route.ts:24`.
- Why it matters: audit rows (`editedBy`, `requestedBy`) show whatever the caller sends, and the value has no size
  bound.
- Recommended step: add one `lib/editor-id.ts` with a zod check (`max(120)`, printable ASCII) and replace the 29
  copies. This is behavior-preserving for valid values.

### L6. The deprecated `/api/translations/override` still writes approved text
- Severity: low. Effort: S.
- Evidence: `app/api/translations/override/route.ts:8-12,21-31` accepts `status: 'approved'` with any
  `vietnameseText`, and its Sunset date is 2026-12-31 (`:16`). Grep found no callers in `app/`, `components/`,
  `hooks/`, `mcp/` or `scripts/`.
- Recommended step: delete the route (and `overrideTranslation` if nothing else uses it) in the dead-code wave.

### L7. Upload filenames go into `Content-Disposition` unencoded
- Severity: low. Effort: S.
- Evidence: `app/api/converter/convert/route.ts:185,207` interpolates `file.name` into `filename="..."`. A quote
  breaks the header. A non-Latin-1 name (for example a Vietnamese filename) makes the `Headers` constructor throw,
  so the request fails with 500.
- Recommended step: use `filename*=UTF-8''${encodeURIComponent(base)}` with an ASCII fallback, through one helper
  that `workspace/export/route.ts:78,118,175` can share.

### L8. No security response headers
- Severity: low. Effort: S.
- Evidence: `next.config.ts` has no `headers()`, and grep finds no CSP or `X-Frame-Options` in `app/`, `lib/` or
  `proxy.ts`. `app/layout.tsx:22` uses one inline script (the theme init).
- Recommended step: add `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` and
  `Referrer-Policy: same-origin` in `next.config.ts`. Treat CSP as a later step because of the inline theme script.

## Suggested refactor waves (security)

1. **Wave 0: safety net before any code moves** (S, no behavior change).
   - Add the behavior test for `proxy()` and `config.matcher` (M3).
   - Add a pure test that the bulk-delete where clause is never empty (H3).
   - Run all of them in CI through the existing `test:*` loop (`.github/workflows/ci.yml:77-82`).
2. **Wave 1: deployment config only** (S, no app code).
   - Make the tracked `docker-compose.yml` safe: loopback ports, required `ADMIN_PASSWORD`, tunnel behind a profile, Redis password (H1).
   - Set `ADMIN_SESSION_SECRET` in `.env`.
3. **Wave 2: guard destructive paths that hold the 167k approved rows** (S-M).
   - Bulk delete: confirmation token, exclude approved rows, audit the deleted rows, remove the unscoped branch (H3).
   - Remove `baseUrl` from job data (H2).
   - Sanitize `runId` (M4).
   - MCP: separate bulk-destructive flag and confirmations (M5).
   - Remove `debug/seed` and the deprecated override route (L1, L6).
4. **Wave 3: auth hardening** (M).
   - No fallback secret; server-side expiry and revocation (M1).
   - Failure counter, constant-time compare, scope Basic auth (M2).
   - GET to POST for the embed start/stop (M6).
5. **Wave 4: boundary helpers folded into the route-handler refactor** (M, behavior-preserving for valid input).
   - Shared `parseUpload` and body caps (L3).
   - A single error formatter; delete `formatDebugErrorResponse` (L4).
   - A shared `getEditorId` (L5).
   - A `Content-Disposition` helper (L7).
   - Security headers and the image optimizer restriction (L8, L2).

## Verification summary

Adversarial pass on 2026-12-14 over every high and medium finding (9). Each cited file:line was opened; no file other than this report was changed and nothing was run against Postgres, Redis or Docker.

| Finding | Result |
|---|---|
| H1 | confirmed |
| H2 | confirmed (precondition: Redis write access) |
| H3 | confirmed, plus a semantic-memory cleanup gap on the filter path |
| M1 | confirmed (secret is absent, not empty) |
| M2 | confirmed |
| M3 | confirmed, plus `proxy.ts` is excluded from `tsc` |
| M4 | downgraded to low (no content disclosure; suffix-limited write) |
| M5 | confirmed |
| M6 | downgraded to low (route has no caller; non-destructive action) |

Counts: 9 checked, 7 confirmed, 2 downgraded, 0 refuted, 0 unverified. Low findings were not re-verified.
