# npm Audit Risk Register

Last reviewed: 2026-12-25 (Dependabot alerts on the root package; the MCP server tree was last reviewed 2026-12-16).

## Current Residual Findings

`npm audit` on the root package (with or without `--omit=dev`): 2 moderate findings, 0 high, 0 critical. Both are one
advisory, reported for `cron-parser` and for its parent `bullmq`.

| Package | Severity | Advisory | Path | Runtime | Reachable | Decision |
|---|---|---|---|---|---|---|
| `bullmq`, `cron-parser` 4.9.0 | moderate | GHSA-r9w7-75q6-r884 (heap exhaustion while parsing a cron expression) | `bullmq` -> `cron-parser` | yes | no: `bullmq` 5 parses cron only in `repeat.js` and `job-scheduler.js`; the app uses no `repeat` option and no job scheduler, and takes no cron expression from users | keep; see below |

Why `cron-parser` stays:

- The newest `bullmq` 5.x (5.81.6) still pins `cron-parser` 4.9.0.
- No `overrides` entry: `bullmq` 5 calls `parseExpression`, and `cron-parser` 5 replaced it with
  `CronExpressionParser.parse`.
- `bullmq` 6 removes APIs the app uses: `Job#discard()` (seven workers call it; the replacement is
  `UnrecoverableError`) and the `paused` job state (routes, `workers/workspace-bulk-ai.worker.ts` and ops scripts pass
  it to `getJobs` or filter on it). The refactor program also keeps `bullmq` on 5.x (`docs/refactor/audit/stack.md`).
  Take 6.x as its own PR, with those call sites migrated and a check against a copy of the live Redis data.

## Overrides

`package.json` `overrides` moves four transitive packages past their advisories. Drop an entry once the parent ships a
fixed range itself.

| Override | Advisory | Why the parent still works |
|---|---|---|
| `bullmq` -> `semver` ^7.8.6 | GHSA-rfgr-cjwv-66j6 | same major; `bullmq` calls only `valid`, `coerce` and `lt` on Redis version strings |
| `exceljs` -> `unzipper` ^0.12.5 | GHSA-2756-j7rr-9464 | only `exceljs/lib/stream/xlsx/workbook-reader.js` uses it (`Parse({ forceStream: true })`); app code never takes that path. It is in `serverExternalPackages` (`next.config.ts`) because its lazy `require('@aws-sdk/client-s3')` breaks the Turbopack build |
| `exceljs` -> `uuid` ^11.1.1 | GHSA-w5hq-g745-h8pq | `exceljs` calls only `require('uuid').v4()` |
| `@esbuild-kit/core-utils` -> `esbuild` ^0.25.4 | GHSA-67mh-4wv8-2f99 | dev only; `drizzle-kit` declares `@esbuild-kit/esm-loader` but no file of it imports it |

The overrides do not change the prebuilt browser bundle of `exceljs` (`dist/exceljs.min.js`), which carries its own
copies of its dependencies.

## MCP server (`mcp/sims4-hub-mcp-server`)

`npm audit` there: 0 findings after W2-04 (before: 12, 2 critical, 7 high, 2 moderate, 1 low), so no MCP row is open.
`npm audit fix` without force cleared all of them inside the current direct-dependency majors: `@modelcontextprotocol/sdk` 1.29.0 ->
1.32.2 and `zod` 4.4.3 -> 4.6.7 (the two direct dependencies), and transitively `cross-spawn` 7.1.2, `proxy-addr`
2.0.8, `body-parser` 2.4.0, `express-rate-limit` 8.7.6, `fast-uri` 3.1.9, `hono` 4.13.27, `ip-address` 10.7.7
(inside the `^10.2.0` override), `@hono/node-server` 2.1.13 (a transitive major bump from 1.19.14, allowed by the SDK range and not loaded by the
stdio-only server), `qs` 6.17.2, and `esbuild` 0.27.2 (dev, through `tsx`;
the low advisory covers 0.27.3-0.28.0). Both `tools/list` snapshots and the MCP route-shape fixtures are unchanged.

## Postgres password (not an npm finding; recorded by W2-04)

The tracked `docker-compose.yml` sets `POSTGRES_PASSWORD: postgres`. Not changed: the live `sims4-db` publishes only
`127.0.0.1:5433` (`docker port` and the resolved compose config with the override, 2026-12-16), and `tailscale serve`
forwards only web (3000) and Redis (16379), not Postgres. Revisit if any Postgres binding widens beyond loopback.

## Decision

Do not run `npm audit fix --force`: its only remaining offer is `bullmq` 6 (see above). Verify a change to these
parents or overrides with:

- `exceljs`: `tests/stbl-golden.test.ts` (in `npm test`; writes and reads xlsx) and `npm run build` (CI does not run it).
- `drizzle-kit`: `npx drizzle-kit check`, `npm run db:check-generate-empty` and `npm run db:migrate` on an empty database.
- `bullmq`: `npm test` and `npm run test:db` (real queues and workers).

## Completed Remediation

- 2026-12-25: `overrides` for `semver`, `unzipper`, `uuid` and `esbuild` (see above); root `npm audit` 14 findings to 2.
- 2026-12-16 (W2-04): `npm audit fix` in the MCP server tree (12 findings to 0, see above).
- 2026-12-16 (W2-01): removed the unused `langchain`, `@langchain/community` and `@langchain/openai` packages and
  their tree (`@langchain/classic`, `@langchain/langgraph*`, `openai` and others, 28 packages).
- 2026-12-16 (W2-03): dropped `legacy-peer-deps` from the `Dockerfile` and CI; the untracked `.npmrc` line in the
  main checkout is removed after merge (recorded in #98). A plain `npm ci` in a throwaway copy succeeds with no
  `ERESOLVE`, `npm ls --all` reports only unmet optional dependencies, and `npm install --package-lock-only` without
  the flag leaves `package-lock.json` byte-identical, so no peer conflict remains to register.
- Bumped `next` and `eslint-config-next` to `16.2.6`.
- Ran `npm audit fix` without force.
- Cleared the prior high-severity production audit findings from `next`, `langsmith`, and `fast-xml-builder`.
