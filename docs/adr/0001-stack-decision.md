# ADR 0001: Keep the Next.js + TypeScript stack for the refactor

- Status: accepted
- Date: 2026-12-14
- Deciders: owner (delegated the decision), refactor audit
- Source: [stack audit](../refactor/audit/stack.md), [audit summary](../refactor/AUDIT-SUMMARY.md),
  [refactor spec](../refactor/SPEC.md)

## Context

The hub is one Next.js 16.4.6 app (110 route handlers, 20 pages) plus one BullMQ worker process (7 workers), sharing
`services/`, `lib/` and `db/` (Drizzle 0.45, Postgres 16 + pgvector, Redis 7). It is about 113k lines of TypeScript and
holds about 167k approved Vietnamese translations. Ollama runs on the host. The owner uses the app from a browser on
another PC over Tailscale. The MCP server (45 tools) is a separate package that reaches the hub only over HTTP.

Before a large behavior-preserving refactor, the owner asked whether to change language, runtime or add a desktop
shell. Measured facts:

- LLM time dominates: about 1.9-2.0 s mean and 5-6 s p95 per string, spent inside Ollama, not Node
  (`docs/perf/2026-12-performance-notes.md:23-24`, `:61-62`).
- The only binary-format code (`lib/stbl-writer.ts` 125 lines, `lib/package-writer.ts` 113 lines) wrote 170k strings in
  under 0.5 s (STBL) and under 0.61 s (DBPF wrap) in a scratch benchmark.
- Docker and CI run Node 20, which reached end of life on 2026-04-30; this PC runs Node 24 (`Dockerfile:3`,
  `.github/workflows/ci.yml:65`).
- Four LangChain packages are unused or used only for prompt templating and JSON parsing; their prompt bytes are part
  of every evaluation that produced the approved rows (stack S2-S5).
- The worker image carries UI folders because of one service import from `components/` (stack S6).

## Options

| Option | Cost | Benefit | Time | Risk to the 167k approved rows | Long-term effect |
|---|---|---|---|---|---|
| A. Stay on Next.js 16 + TypeScript + Drizzle 0.45 + BullMQ 5; move to Node 24, remove LangChain behind golden prompt tests, enforce layer boundaries | Low: config, deletions, one prompt helper module | Supported runtime, about 80 MB fewer dependencies, no `legacy-peer-deps`, worker decoupled from UI | 2-4 days | Very low: no schema or data change; prompts guarded by byte-identical fixtures | Same stack, easier upgrades |
| B. A plus npm workspaces (`apps/web`, `apps/worker`, `packages/core`, `mcp`) | Medium-high: every `@/` import, Dockerfile, CI, 83 scripts | Clearer packages, separate worker build | 1-2 weeks | Low-medium: build and path breakage, not data | Useful only with more contributors or deploy targets |
| C. Rust or Go CLI for STBL/DBPF | Medium: second toolchain, cross-compilation, process boundary in the export path | Under 1 s saved per export | 3-5 days | Medium: new code replaces tested code that writes the files players install | Two languages to keep in sync with the game format |
| D. Desktop shell (Tauri, Electron, MyGo) around the app | Medium: Postgres, Redis, Ollama and the worker still run outside the shell | A window and tray icon on this PC only | 2-5 days | Low for data; adds updater and signing surface | Breaks the remote-browser model; MyGo is pre-1.0; Tauri needs a packaged Node sidecar |
| E. Rewrite in Go, Rust or Python | Very high: 113k lines, 110 routes, 7 workers, UI | Little: Node is not the bottleneck | Months | High: every review, evaluation and export path reimplemented against live data | Two systems during cutover; loses the existing tests |

## Decision

Option A. Keep Next.js 16, TypeScript, Drizzle 0.45 and BullMQ 5, and run on Node 24 LTS in Docker, CI and locally.

- Node 24 lands first, in its own PR, with `"engines": {"node": ">=24 <25"}` and `@types/node` 24.
- LangChain leaves in three steps: unused packages, then the dead `ChatOllama` helpers and `@langchain/ollama`, then
  `@langchain/core` once a local template and parser helper reproduce all 7 prompts byte for byte.
- `format: 'json'` and every prompt string stay as they are. A JSON-schema `format` is a separate, opt-in quality
  experiment with its own A/B evaluation, outside the refactor.
- Layer boundaries are enforced with eslint import rules instead of a workspace split.
- No desktop shell. If a local window is wanted, a browser "install as app" shortcut to the Tailscale URL gives the
  same result with no code.

## Consequences

- Positive: a supported runtime, the same runtime in every environment, a smaller image and install, fewer
  vulnerability paths, a single owned prompt layer, and a worker that no longer depends on UI code.
- Positive: every later refactor wave keeps the existing tests, scripts and deploy path.
- Negative: the codebase stays one package; boundaries rely on lint rules, not package borders.
- Negative: removing `@langchain/core` requires golden prompt fixtures first; any byte difference blocks the PR.
- Guardrail: Drizzle 1.x (new migration folder format and migrator semantics) and BullMQ 6.x are frozen for the whole
  refactor. Each comes later as its own PR, with a database backup and a dry run of `drizzle-kit up` on a restored copy.
- Revisit this ADR if a real project export is measured above about 5 s, if a second consumer of `services/` or a
  second deploy target appears, or if Node itself is measured as the bottleneck.
