# Refactor audit: stack

Dimension: stack (language, runtime, framework and dependency choices).
Branch: `docs/refactor-audit`. Audit date: 2026-12-14. Read-only: no code, DB, Redis or Docker state was changed.

## Context

What the app is, as read from the code:

- One Next.js 16.4.6 app (`app/`, 110 `route.ts` handlers, 20 pages, 30 `'use client'` files, 0 `'use server'` files) plus one BullMQ worker process (`run-worker.ts`, 7 workers in `workers/`), both sharing `services/` (33.7k lines), `lib/` (8.3k) and `db/` (Drizzle, 38 SQL migrations, Postgres 16 + pgvector).
- Line counts: app 30.2k, services 33.7k, scripts 22.2k, components 8.7k, lib 8.3k, workers 2.9k, hooks 2.8k, db 1.9k, mcp 1.7k, tests 0.7k.
- Runtime topology (`docker-compose.yml`): `redis:7-alpine`, `pgvector/pgvector:pg16`, `init-db`, `web` (`node server.js`, standalone output), `worker` (`npm run worker` = `tsx run-worker.ts`), all from one image. Ollama runs on the host (`host.docker.internal`). The Cloudflare tunnel is disabled; remote access from the other PC is Tailscale to `127.0.0.1:3000` (`docker-compose.override.yml:2`, `:18-21`).
- The MCP server (`mcp/sims4-hub-mcp-server`, 45 tools) is already a separate package with its own `package.json`. It reaches the hub only over HTTP (`src/http-client.ts:110`, `SIMS4_HUB_BASE_URL`), so it is not coupled to the TS source.
- Baseline checks run for this audit: `npx tsc --noEmit` passes (23 s). CI (`.github/workflows/ci.yml:55-83`) runs typecheck, eslint and every `test:*` script except `test:rag-quality`.

Installed vs latest (npm dist-tags, read 2026-12-14):

| Package | Installed | npm latest | Note |
|---|---|---|---|
| next | 16.4.6 (pinned exact) | 16.5.1 | same major |
| drizzle-orm / drizzle-kit | 0.45.2 / 0.31.10 | 0.45.4 / 0.31.11 | 1.0.0-rc.6 on the `rc` tag |
| bullmq | 5.76.5 (`^5.74.2`) | 6.7.14 | v6 is a breaking major |
| @langchain/core | 1.5.2 | 1.5.4 | |
| langchain | 1.6.10 | 1.6.x | not imported anywhere |
| Node (Docker, CI) | 20 | 24 is what this PC runs (v24.22.3) | Node 20 is end-of-life |

Measured facts that drive the language question:

- LLM time dominates: mean 1.9-2.0 s per string, p95 5.1-6.3 s (`docs/perf/2026-12-performance-notes.md:23-24`, `:61-62`). That time is spent inside Ollama, not in Node.
- STBL + DBPF writers (the only binary-format code: `lib/stbl-writer.ts` 125 lines, `lib/package-writer.ts` 113 lines, `node:zlib`): a scratch benchmark (pure in-memory, no DB) wrote 170,000 Vietnamese strings, more than the whole hub, in 290-469 ms for the STBL and 386-609 ms for the DBPF wrap, across 3 runs. Real exports are per file and smaller. Game packages are not read by the hub; sources arrive as TS4 Extractor JSON.

## Findings

### S1. Docker and CI run on Node 20, which reached end of life on 2026-04-30

- Severity: high. Effort: S.
- Evidence: `Dockerfile:3` (`FROM node:20-alpine AS base`), `.github/workflows/ci.yml:65` (`node-version: 20`), `package.json:119` (`"@types/node": "^20"`). This PC runs Node v24.22.3, so local dev, CI and the production image run different majors.
- Why it matters: the production web and worker run on a runtime with no security fixes since April 2026. Tests that pass locally on 24 run on 20 in CI and in the image, so a refactor can pass locally and behave differently in the container. Node release schedule: 20.x EOL 2026-04-30, 22.x EOL 2027-04-30, 24.x EOL 2028-04-30 ([nodejs/Release](https://github.com/nodejs/Release)).
- Refactor step: before any code refactor, one PR moves `Dockerfile:3` to `node:24-alpine`, `ci.yml:65` to `24`, `@types/node` to `^24`, and adds `"engines": { "node": ">=24 <25" }`. Verify: `npx tsc --noEmit`, all `test:*` in CI, `docker compose build`, then start web + worker against the existing volumes and read back one approved row and one STBL export. No data migration is involved.
- **Verification:** confirmed (`Dockerfile:3` is `node:20-alpine`, `ci.yml:65` is `node-version: 20`, `package.json:119` is `@types/node ^20`, and there is no `engines` field. Local `node -v` is v24.22.3. Node 20 reached end of life on 2026-04-30 per the Node release schedule.)

### S2. Three LangChain packages are installed but never imported

- Severity: medium. Effort: S.
- Evidence: `package.json:91` (`@langchain/community`), `:94` (`@langchain/openai`), `:104` (`langchain`). A grep for `langchain` across all `.ts/.tsx/.mjs` outside `node_modules` finds imports only in `services/batch-translation.service.ts:3-4`, `services/evaluation.service.ts:10-11`, `services/pronoun.service.ts:2-3` (all `@langchain/core`) and `services/ollama.service.ts:10` (`@langchain/ollama`). The OpenAI-compatible provider path is plain `fetch` (`services/ollama.service.ts:1315`, `/chat/completions`), not `@langchain/openai`. On disk: `node_modules/@langchain` 57 MB plus `node_modules/langchain` 4.4 MB; the tree also pulls `@langchain/classic`, `langgraph`, `langgraph-sdk`, `langgraph-checkpoint` (about 25 MB) through `langchain`.
- Why it matters: `@langchain/community@1.1.29` declares a very long list of optional peers (AWS SDK clients, `@arcjet/redact`, ...; `npm ls` shows them as UNMET OPTIONAL). That is the most likely reason the repo needs `legacy-peer-deps=true` in `.npmrc` (see S4). Unused packages also enlarge the production image, because the runner stage runs `npm ci --omit=dev` (`Dockerfile:35`) and these are runtime dependencies.
- Refactor step: remove the three packages, run `npm install`, then `npx tsc --noEmit`, `npm run build` and the full `test:*` set. No runtime path changes, so no prompt or output change.
- **Verification:** confirmed (a grep over ts/tsx/js/mjs, excluding node_modules, .next and .agent, finds only `@langchain/core` in 3 services and `@langchain/ollama` at `ollama.service.ts:10`, with 0 imports of `langchain`, `@langchain/community` or `@langchain/openai`. `next.config.ts` does not list them either. `node_modules/@langchain` is 57M and `node_modules/langchain` is 4.4M. The note that `cfc4f41` introduced both `@langchain/community` and `legacy-peer-deps` matches `git log -S`. That this is the reason for the flag is still inference, so S4's throwaway-clone test is the right check.)

### S3. `ChatOllama` survives only as test-only code

- Severity: low. Effort: S.
- Evidence: `getChatModel` (`services/ollama.service.ts:1082-1140`) and `getRerankModel` (`:1504-1530`) build `ChatOllama` instances. The only callers are `scripts/test-local-ai-optional.ts:29,32` and `scripts/test-ollama-think-default.ts:27-28`. Production chat goes through `invokeOllamaChatText` (`:1142`, direct `fetch` to `/api/chat`) and `invokeConfiguredChatText*` (`:1359-1419`). Reranking moved to `rerankWithCrossEncoder` (`:1621`), and its comment says it "replaces the old ChatOllama-based approach".
- Why it matters: this is the only reason `@langchain/ollama` exists, and the two tests check a client that production never calls. That gives false confidence about the `think` default.
- Refactor step: delete both functions and their caches (`:1065-1075`, `:1496-1500`). Move the `think`-default assertions in `test-ollama-think-default.ts` onto `invokeOllamaChatText` (lines 23-25 already cover it), and drop the `getChatModel`/`getRerankModel` rejects in `test-local-ai-optional.ts`. Then uninstall `@langchain/ollama`.

### S4. `legacy-peer-deps` is set everywhere and hides peer conflicts

- Severity: medium. Effort: S.
- Evidence: `.npmrc` (`legacy-peer-deps=true`), `Dockerfile:13` and `:35` (`npm ci --legacy-peer-deps`), `ci.yml:67`. It was first added in commit `cfc4f41`, the same commit that added `@langchain/community`.
- Why it matters: with this flag, npm does not install peers and does not report peer conflicts. A real conflict, for example a React 19 or Zod 4 peer mismatch after a bump, installs silently, so a refactor wave could ship a broken tree that typecheck does not catch.
- Refactor step: after S2 and S3, try `npm ci` without the flag in a throwaway clone. If it resolves, remove the flag from all four places in one commit. If it does not, record each remaining conflict in `docs/npm-audit-risk-register.md` and keep the flag.
- **Verification:** confirmed (`.npmrc` has `legacy-peer-deps=true`, `Dockerfile:13` and `:35`, and `ci.yml:67` uses `npm ci --legacy-peer-deps`. Both were first added in `cfc4f41`.)

### S5. `PromptTemplate` + `StructuredOutputParser` are the whole LangChain runtime surface, and they shape the live prompts

- Severity: medium. Effort: M.
- Evidence: 6 prompt templates and 6 parsers: `services/evaluation.service.ts:2452/2458`, `:2743/2745/2805`, `:3263/3265`, `:3431/3439`; `services/batch-translation.service.ts:307/339` (`format_instructions: parser.getFormatInstructions()` at `:397`, `parser.parse(chatResult.text)` at `:428`); `services/pronoun.service.ts:30/32/51/63`. Every call already sends the formatted string through the project's own client (`invokeConfiguredChatTextWithSlot`, e.g. `evaluation.service.ts:2541-2555`). LangChain only does string templating, schema-to-instruction text and JSON parsing.
- Why it matters: the text from `getFormatInstructions()` is part of every evaluation and draft prompt that produced the 167k approved rows. A naive swap, such as Ollama's native JSON-schema `format` ([Ollama structured outputs](https://github.com/ollama/ollama/blob/main/docs/capabilities/structured-outputs.mdx)) or LangChain's `withStructuredOutput` ([LangChain JS structured output](https://docs.langchain.com/oss/javascript/langchain/structured-output)), changes the prompt bytes and the decoding, so model output changes. That would be a behavior change, not a refactor. Removing the dependency is still worthwhile: the parser is a thin wrapper over Zod 4, which is already a direct dependency.
- Refactor step, behavior-preserving:
  1. Add a golden test that renders each of the 6 templates with fixed inputs through LangChain and stores the exact prompt string and `getFormatInstructions()` output as fixtures.
  2. Add `lib/llm/prompt.ts` with `renderTemplate(template, vars)`, which keeps LangChain f-string semantics (`{name}` substitution, `{{`/`}}` escapes, error on a missing variable). Add `parseStructured(schema, text)`: strip a fenced json block if present, `JSON.parse`, then `schema.parse`. Throw the same error class the retry loops catch today.
  3. Swap the call sites. The golden test must be byte-identical before `@langchain/core` is uninstalled.
  4. Keep `format: 'json'` as it is. A JSON-schema `format` is a separate, opt-in quality experiment with its own A/B evaluation.
- **Verification:** confirmed with a count correction (there are 6 `StructuredOutputParser` instances: `evaluation.service.ts:2452/2743/3263/3431`, `batch-translation.service.ts:307` and `pronoun.service.ts:30`. There are 7 `PromptTemplate.fromTemplate` calls, not 6, because the retry template at `evaluation.service.ts:2805` is a seventh. `format_instructions` is also injected at `:2539/2890/2923/3346/3471`. The cited `pronoun.service.ts:51` is `:54`. The golden-test step must cover all 7 templates. The output goes through `invokeConfiguredChatTextWithSlot`, as stated at `:2541`.)

### S6. The worker runs from TypeScript source and pulls UI code into the image

- Severity: medium. Effort: S (decouple) / M (compiled worker).
- Evidence: `Dockerfile:32-50` copies `app/`, `components/`, `hooks/`, `scripts/` and the rest into the runner "for `tsx run-worker.ts`". `tsx` is a production dependency (`package.json:114`). The only import from the service layer into UI folders is `services/workspace-review-signal-sql.ts:4` (`from '@/components/workspace/review-signals'`, which exports `TOKEN_PATTERN`, `LONG_RATIO`, `LONG_MIN_CHARS`). The only `next/*` import outside `app/` is `lib/api-response.ts:1`, and no file in `services/`, `workers/` or `db/` imports it.
- Why it matters: this one import is the only thing tying the worker's dependency graph to `components/`. It blocks every later split (compiled worker, workspaces, slimmer image). Running `tsx` in production also means the image compiles the worker at start, with a dev tool doing a prod job.
- Refactor step: move the three constants to `lib/review-signal-rules.ts`, and have both `components/workspace/review-signals.ts` and the SQL module import them. `npm run test:review-signals` and `test:review-signal-filters` must stay green. Then add an eslint `no-restricted-imports` rule: `services/**`, `lib/**`, `db/**` and `workers/**` may not import `@/app/**`, `@/components/**`, `@/hooks/**` or `next/**` (exception: `lib/api-response.ts`, or move that file under `app/`). Only after that, optionally build the worker with `tsc`/esbuild to `dist/worker.js` and drop `tsx` and the UI folders from the runner stage.
- **Verification:** confirmed (the only service/lib/db/workers import into UI folders is `services/workspace-review-signal-sql.ts:4`, and the only `next/*` import there is `lib/api-response.ts:1`. No relative `../app`, `../components` or `../hooks` imports exist from scripts, workers, services or lib. `Dockerfile:42-52` copies app, components and hooks for the worker.)

### S7. A monorepo split is not needed yet; boundary rules give most of the benefit

- Severity: low. Effort: M-L for a full npm-workspaces split, S for boundary rules.
- Evidence: one root `tsconfig.json` with `"@/*": ["./*"]` (`tsconfig.json:21-23`), used across 110 routes, 13 worker-to-service imports and 25 route-to-service imports. There are 83 npm scripts, most of them `tsx scripts/...` against root paths. The MCP package is already separate (`mcp/sims4-hub-mcp-server/package.json`, `tsconfig.json` with `rootDir: src`).
- Why it matters: moving to `apps/web`, `apps/worker`, `packages/core` and `mcp` would rewrite every `@/` import, the Dockerfile, CI and the 83 scripts. It would add workspace hoisting on top of `legacy-peer-deps`, and gain little for a one-person app with one deploy target. The real problem it would solve, UI code leaking into the worker, is fixed by S6 at a fraction of the cost.
- Refactor step: do S6 (boundary lint) now. Re-evaluate workspaces only if the worker needs its own release cadence or a second consumer of `services/` appears.

### S8. A Rust/Go CLI for STBL/DBPF is not justified by measurement

- Severity: low (no change recommended). Effort: none.
- Evidence: `lib/stbl-writer.ts` (125 lines) and `lib/package-writer.ts` (113 lines, `deflateSync` at `:55`). Benchmark above: 170k strings in under 0.5 s (STBL) and under 0.61 s (DBPF wrap). Callers: `services/workspace.service.ts:34-35`, `:1266`, `:1284`.
- Why it matters: a native CLI adds a second toolchain, cross-compilation for Alpine and Windows, and a process boundary in the export path (which writes the files players install), to save well under a second per export. Correctness of these writers is guarded by `test:package-export`, `test:package-readback`, `test:stbl-preflight` and `test:export-mod-override-route`. Those tests are worth more than speed.
- Refactor step: none. Revisit only if an export of a real project file is measured above about 5 s.

### S9. `next.config.ts` has a dead Server Actions limit and an open image optimizer

- Severity: low. Effort: S.
- Evidence: `next.config.ts:11-13` sets `serverActions.bodySizeLimit: '500mb'`, but the repo has 0 `'use server'` files. `next.config.ts:17-26` allows `hostname: '**'` for both `http` and `https`, and `proxy.ts:94` excludes `_next/image` from the admin-session proxy. The optimizer is used by `components/packs/PacksExplorer.tsx:609` and `components/packs/UnmappedDlcsExplorer.tsx:247` (DLC header images). `PacksExplorer.tsx:737` already uses `unoptimized`.
- Why it matters: anyone who can reach port 3000 (today the tailnet) can make the server fetch and resize images from any public host without logging in. Next 16 blocks private IPs by default (`images.dangerouslyAllowLocalIP`, `node_modules/next/dist/docs/01-app/02-guides/upgrading/version-16.md:794`), so this is bandwidth and CPU abuse rather than internal SSRF. The dead 500 MB limit misleads readers about the real upload path, which is route handlers plus `proxyClientMaxBodySize` at `:14`.
- Refactor step: delete `experimental.serverActions`. Either set `unoptimized` on the two `<Image>` uses or narrow `remotePatterns` to the hosts that actually appear in `sims_packs.header_image`: read them with a SELECT during the security wave, not here. The security audit dimension may own this finding.

### S10. Major upgrades with migration-format changes are coming; freeze them during the refactor

- Severity: low (guardrail). Effort: S.
- Evidence: `drizzle-orm ^0.45.2` / `drizzle-kit ^0.31.10` (caret on 0.x keeps 0.45 and 0.31, which is safe). Drizzle v1 (`rc` tag 1.0.0-rc.6) drops `meta/_journal.json` for one folder per migration and needs `drizzle-kit up`. After that, its migrator applies any local folder missing from the DB, even an older one ([Drizzle upgrade to v1](https://orm.drizzle.team/docs/upgrade-v1), [v0 to v1 changes](https://orm.drizzle.team/docs/v0-v1-changes)). `bullmq ^5.74.2` stays on 5.x, but npm `latest` is 6.7.14, and v6 removes `Scripts`/`createScripts` from the public Redis API ([BullMQ changelog](https://docs.bullmq.io/changelog)). `docs/npm-audit-risk-register.md:3` was last reviewed 2026-05-19 and still names `next 16.2.6` (`:25`).
- Why it matters: 38 applied migrations against live data. A Drizzle v1 migrator change mixed into a refactor is exactly the kind of change that can replay or skip a migration on the production volume.
- Refactor step: keep the caret ranges as they are, and add a note to the refactor plan that Drizzle 1.x and BullMQ 6.x are separate, later PRs, each with a DB backup and a `drizzle-kit check` / dry-run on a restored copy. Refresh the audit register date and versions.

### S11. The owner's question: change language, runtime or desktop shell?

- Severity: low (decision, no defect). Effort: see table.
- Evidence: all of the above. In addition: access is from a browser on another PC over Tailscale (`docker-compose.override.yml:2`). The architecture needs Postgres + pgvector, Redis, host Ollama, a separate worker and an HTTP MCP. None of these are desktop-shell concerns.

Facts on the shells, verified 2026-12-14:

- **MyGo** ([egoist/mygo](https://github.com/egoist/mygo)): Go, MIT, uses the OS webview (WebView2 on Windows, WKWebView, WebKitGTK) or its own GPU UI, and builds installers and auto-updates. It needs Go 1.27.3+ and Bun, and the install pins `v1.0.0-beta.13` (pre-1.0). It does not serve the UI to remote browsers.
- **Tauri** 2.13.1 (`@tauri-apps/cli` latest, 3.0 in alpha): Rust shell plus the system webview. A Node backend can only run as a packaged sidecar binary (`bundle.externalBin`, built with `pkg`) ([Tauri Node.js sidecar](https://tauri.app/learn/sidecar-nodejs/), [Embedding external binaries](https://tauri.app/develop/sidecar/)).
- **Electron** 45.7.0: bundles Chromium and Node, so it could host the Next standalone server, but adds about 150 MB per install and changes nothing about Postgres, Redis or Ollama.
- **Next.js 16**: `proxy.ts` replaces `middleware` and always runs on the Node.js runtime. `output: 'standalone'` is the supported self-hosting path ([proxy](https://github.com/vercel/next.js/blob/v16.4.5/docs/01-app/03-api-reference/03-file-conventions/proxy.mdx), [standalone output](https://github.com/vercel/next.js/blob/v16.4.5/docs/01-app/03-api-reference/05-config/01-next-config-js/output.mdx), [v16 upgrade guide](https://github.com/vercel/next.js/blob/v16.4.5/docs/01-app/02-guides/upgrading/version-16.mdx)). The repo already follows both (`proxy.ts`, `next.config.ts:4`).

Decision table:

| Option | Cost | Benefit | Time | Risk to the 167k approved rows | Long-term |
|---|---|---|---|---|---|
| **A. Stay on Next.js/TS, do S1-S6 and S9** | Low: config, deletions, one helper module with golden tests | Supported runtime, about 85 MB fewer deps, no `legacy-peer-deps`, worker decoupled from UI, a single LLM client seam | 2-4 days | Very low: no schema or data change; prompts guarded by byte-identical golden tests | Same stack as today, easier upgrades later |
| B. A plus npm workspaces (`apps/web`, `apps/worker`, `packages/core`, `mcp`) | Medium-high: every `@/` import, Docker, CI, 83 scripts | Clearer packages, separate worker build | 1-2 weeks | Low-medium: build and path breakage, not data | Useful only with more contributors or deploy targets |
| C. Rust/Go CLI for STBL/DBPF only | Medium: second toolchain, cross-compile, process boundary | Under 1 s saved per export (measured) | 3-5 days | Medium: the export writes the installed game files; new code replaces tested code | Two languages to keep in sync with the game format |
| D. Desktop shell (Tauri / Electron / MyGo) around the current app | Medium: Postgres, Redis, Ollama and the worker still run outside; the shell only wraps a webview at `127.0.0.1:3000` | A tray icon and app window on this PC only | 2-5 days | Low for data, but it adds an updater and signing surface | Breaks the remote-browser model (the other PC still needs the web URL); MyGo is beta; Tauri needs a `pkg` sidecar for Node |
| E. Rewrite in Go / Rust / Python | Very high: 113k lines, 110 routes, 7 workers, 45 MCP tools over HTTP, UI rewrite or reuse | Little: LLM latency (about 2 s per string) dominates; BullMQ ports exist (Python, Elixir, Rust 1.0) but buy nothing | Months | High: every review, evaluation and export path is re-implemented against live data | Two systems during the cutover; loses the existing test scripts |

**Recommendation: option A.** Stay on Next.js 16 + TypeScript + Drizzle 0.45 + BullMQ 5. First fix the runtime (S1), then cut LangChain in three steps (S2, S3, S5), then fix the worker boundary (S6). Do not adopt a desktop shell: the app is used from a browser on another PC, and every shell still needs the same server stack behind it. If a local window is wanted later, a browser "install as app" shortcut to the Tailscale URL gives the same result with zero code. Do not rewrite: measured time is in Ollama, not in Node, and the binary-format code is under 250 lines and fast.

## Suggested refactor waves (stack)

1. **Wave 0: runtime baseline (S1, S10 guardrail).** Node 24 in Dockerfile, CI and `@types/node`, plus `engines`. Freeze Drizzle 0.x and BullMQ 5.x for the whole refactor. Verify: typecheck, all `test:*` in CI on the new head, `docker compose build`, then a web + worker smoke test against the existing volumes (read only).
2. **Wave 1: dependency diet (S2, S3, S4).** Remove `langchain`, `@langchain/community`, `@langchain/openai`, then the dead `ChatOllama` helpers and `@langchain/ollama`, then try dropping `legacy-peer-deps`. Verify: `npm ci` clean, `npm run build`, the full `test:*` set, and a smaller image (compare `docker image ls` sizes).
3. **Wave 2: own the prompt layer (S5).** Golden prompt fixtures first, then `lib/llm/prompt.ts`, then swap 6 call sites, then uninstall `@langchain/core`. Verify: golden fixtures byte-identical, `test:evaluation-guards`, `test:prompt-tone-style`, `test:prompt-game-knowledge`, then one live `ops:evaluation-regression` run on a few rows, done by the owner with the stack up.
4. **Wave 3: layer boundaries (S6, S7 first half).** Move the review-signal constants to `lib/`, add `no-restricted-imports` for `services/lib/db/workers`, optionally compile the worker and drop `tsx` and UI folders from the runner. Verify: lint, typecheck, review-signal tests, worker start in compose.
5. **Wave 4: config hygiene (S9, S10 register refresh).** Remove the dead Server Actions limit and narrow the image optimizer, in coordination with the security dimension. Refresh `docs/npm-audit-risk-register.md`.
6. **Deferred, separate PRs after the refactor:** Drizzle 1.x (`drizzle-kit up` on a restored backup first), BullMQ 6.x, a JSON-schema `format` A/B experiment, and npm workspaces only if a second deploy target appears.

## Sources

- Node.js release schedule: https://github.com/nodejs/Release
- Next.js 16 proxy, standalone output and v16 upgrade guide (docs at v16.4.5): https://github.com/vercel/next.js/blob/v16.4.5/docs/01-app/03-api-reference/03-file-conventions/proxy.mdx, https://github.com/vercel/next.js/blob/v16.4.5/docs/01-app/03-api-reference/05-config/01-next-config-js/output.mdx, https://github.com/vercel/next.js/blob/v16.4.5/docs/01-app/02-guides/upgrading/version-16.mdx
- Tauri Node.js sidecar: https://tauri.app/learn/sidecar-nodejs/ and https://tauri.app/develop/sidecar/
- MyGo: https://github.com/egoist/mygo
- Ollama structured outputs: https://github.com/ollama/ollama/blob/main/docs/capabilities/structured-outputs.mdx
- LangChain JS structured output: https://docs.langchain.com/oss/javascript/langchain/structured-output
- Drizzle v1 upgrade: https://orm.drizzle.team/docs/upgrade-v1 and https://orm.drizzle.team/docs/v0-v1-changes
- BullMQ changelog (v6 breaking changes): https://docs.bullmq.io/changelog
- npm dist-tags read with `npm view <pkg> dist-tags` on 2026-12-14.
- Local: STBL/DBPF benchmark script at `C:/Users/User/AppData/Local/Temp/claude/s/802845084762/scratchpad/bench-stbl.ts` (scratch, not committed).

## Verification summary

Adversarial pass, 2026-12-14. The high and medium findings (S1, S2, S4, S5, S6) were checked against the cited lines, grep and `git log -S`. Nothing was installed, built or run against Docker or the DB.

| Finding | Original | Verdict |
|---|---|---|
| S1 | high | confirmed |
| S2 | medium | confirmed (the legacy-peer-deps cause is still inference) |
| S4 | medium | confirmed |
| S5 | medium | confirmed, with a correction: 7 templates, not 6 (retry template at `evaluation.service.ts:2805`) |
| S6 | medium | confirmed |

Counts: 5 checked, 5 confirmed, 0 downgraded, 0 refuted, 0 unverified. Low findings S3 and S7-S11 were not re-verified.

Cross-report note: S2 and ops-hygiene F16 describe the same dead LangChain packages at different severities (medium and low). Merge them into one item in the plan.
