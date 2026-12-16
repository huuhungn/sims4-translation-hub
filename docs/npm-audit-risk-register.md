# npm Audit Risk Register

Last reviewed: 2026-12-16 (refactor wave W2-01 for the root package, W2-04 for the MCP server tree).

## Current Residual Findings

`npm audit` on the root package: 14 findings, 2 high, 12 moderate, 0 critical (`npm audit --omit=dev`: 10, 2 high,
8 moderate); the Package column names all 14. Removing `langchain`, `@langchain/community` and `@langchain/openai` (W2-01) did not change the count:
none of the findings came only through them. Every remaining fix npm offers is a semver-major change.

| Package | Severity | Advisory | Path | Runtime | Reachable | Decision |
|---|---|---|---|---|---|---|
| `unzipper` 0.10.14 | high | GHSA-2756-j7rr-9464 (Zip Slip) | `exceljs` -> `unzipper` | yes | no: only `exceljs/lib/stream/xlsx/workbook-reader.js` requires it; app code reads xlsx with `workbook.xlsx.load` (JSZip) and never uses `stream.xlsx`/`WorkbookReader` | keep; npm's fix is `exceljs@3.4.0`, a major downgrade |
| `exceljs` 4.4.0 | high | through `archiver`, `unzipper`, `uuid` | direct | yes | see the rows of its dependencies | keep |
| `archiver`, `archiver-utils`, `zip-stream` | moderate | through `glob` | `exceljs` -> `archiver` | yes | no: only `exceljs/lib/stream/xlsx/workbook-writer.js` requires `archiver`; app code writes with `writeBuffer` (JSZip) | keep |
| `glob` 7.2.3 | moderate | GHSA-c6wh-w8c3-cv3g (`ignore` bypass when root contains braces) | `exceljs` -> `archiver` -> `archiver-utils`; `exceljs` -> `unzipper` -> `rimraf` | yes | no: both parents are on the unused streaming paths above | keep |
| `rimraf` 2.7.1 | moderate | through `glob` | `exceljs` -> `unzipper` | yes | no (unused streaming reader) | keep |
| `uuid` 8.3.2 | moderate | GHSA-w5hq-g745-h8pq (v3/v5/v6 with `buf`) | `exceljs` -> `uuid` | yes | no: `exceljs` calls only `v4()` without a buffer | keep |
| `bullmq`, `semver` 7.7.4 | moderate | GHSA-rfgr-cjwv-66j6 (ReDoS in range parsing) | `bullmq` -> `semver` | yes | no user input: `bullmq` compares Redis server version strings | keep; the fix is `bullmq` 6.x, and `bullmq` 5.x is frozen for the refactor program |
| `drizzle-kit`, `esbuild` <=0.24.2, `@esbuild-kit/core-utils`, `@esbuild-kit/esm-loader` | moderate | GHSA-67mh-4wv8-2f99 (dev server) | `drizzle-kit` -> `@esbuild-kit/esm-loader` | no (dev) | no: the migration CLI never starts the esbuild dev server | keep; the fix is `drizzle-kit@0.18.1`, and `drizzle-kit` 0.31.x is frozen |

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

Do not run `npm audit fix --force`. Each forced fix downgrades `exceljs` or `drizzle-kit`, or moves `bullmq` to a new
major; all three are frozen or would need their own verified pass:

- `exceljs`: the xlsx round-trip tests (`test:dictionary-import-hardening`, `test:community-tm-import`) and `npm run
  build`. A later option is an `overrides` entry for `unzipper`, `uuid` and `archiver` at patched versions, verified by
  the same tests.
- `drizzle-kit`: `npx drizzle-kit generate`, `npx drizzle-kit migrate`, existing migration output stability and
  `npm run build`.

## Completed Remediation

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
