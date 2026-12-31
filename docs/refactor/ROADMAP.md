# Refactor roadmap

Revision 5, approved by orchestrator (owner-delegated) on 2026-12-14; living document. Inputs: [`SPEC.md`](SPEC.md) (the contract: tracks, hard constraints, backup procedure,
defaults), [`AUDIT-SUMMARY.md`](AUDIT-SUMMARY.md), the eight reports in [`audit/`](audit/) and
[ADR 0001](../adr/0001-stack-decision.md). This file merges the "Suggested refactor waves" sections of all eight reports
into one execution order. Where a report and SPEC disagree, SPEC wins; finding ids (`arch A3`, `db H1`, `tests F2`...)
point into the reports.

The owner delegated every decision. Waves are executed by AI agents: **one wave = one PR**, built in its own git
worktree, verified locally, reviewed by the `code-reviewer` agent, merged only when CI is green on the exact head commit.
Gate rows `D1`..`D7` are deploys, not PRs (plus one status-sync docs PR each).

**SPEC changes (revision 7, edited in `SPEC.md` in the W11-05a PR):**

- Default answer 26 (the judge's error list is stored for newly scored rows only; old scores stay valid, no re-score,
  no `EVALUATION_VERSION` bump, W11-05a).

**SPEC changes (revision 6, edited in `SPEC.md` in the same docs PR):**

- Default answers 24 (automatic approve paths re-check protected status in the `UPDATE`; approve-best skips
  `human_edited` unless `forceApprove`, W8-11) and 25 (server-side actor resolver, W8-13).

**SPEC changes (revision 5, edited in `SPEC.md` in the same docs PR):**

- Hard constraint 1 and track R apply per commit, not per PR: a PR may move and change code only as a move-only
  commit that passes `MOVE-CHECK`, followed by a separate change commit. Waves that need this split say so (W5-04c,
  W5-07, W9-07a-c).
- G1 runner discovery: `scripts/test-*.ts` plus every `**/*.test.ts` except under `node_modules`, `.next`,
  `tests/db/**`, `tests/e2e/**` and `mcp/**`, so co-located tests under `domain/` are collected (W0-01). G1 also
  records that the runner forces `SIMS4_HUB_URL` dead and unsets `ADMIN_PASSWORD`.

**SPEC changes (revision 4, edited in `SPEC.md` in the same docs PR):**

- Hard constraint 2: a writer of the four protected tables gets a characterization test before a wave *moves or edits*
  it; writers no wave touches are listed with a reason in `tests/architecture/untouched-writers.json` (W0-09d), and CI
  fails when a PR adds lines to a listed file without a characterization.
- Backup procedure step 3: the checksum query is written out exactly (`',' order by id`, `group by status`), as in
  `audit/database.md`; the abbreviated form could differ between runs on the same data.
- G3: the `MIGRATE_WITHOUT_BACKUP=1` bypass is dropped; `_scratch`/`_test` DB names and an empty migrations table are
  the only exemptions (W1-05).
- G1 harness: per-test `TRUNCATE ... RESTART IDENTITY CASCADE` plus BullMQ `obliterate` replaces "wraps each test in a
  rolled-back transaction" (W0-08a step 4: service code writes through other pool connections and its own
  `db.transaction` calls, so a wrapping transaction would not isolate anything).
- G1 typecheck: the 13 real errors are fixed in the PR that adds the scripts config (W0-03); a fix that would change
  runtime behaviour is deferred with `@ts-expect-error refactor-baseline(W0-03)` and listed in
  `docs/refactor/typecheck-baseline.md`, instead of "fixed in their own PR".
- G2 smoke: the Node 24 build and web/worker smoke run on SCRATCH (a restored full dump of the live volumes), not
  against the live volumes themselves (W0-10; SPEC constraint 2 forbids runtime verify on live).
- G4 STBL: `toHexInstanceId` (converter, digits read as decimal) and `parseStblKey` (writer, digits read as hex) move
  into `domain/stbl/instance-key.ts` as two named exports with a test pinning their divergence; "one instance-key
  normalizer" is dropped (W5-02). Unifying them would change bytes for digit-only keys and is a behaviour change, not
  part of this program.
- G4 evaluation and approval policy: functions that read `env.AUTO_APPROVE_MIN_SCORE_PERCENT` move into `domain/` only
  with the threshold as a parameter, passed by a same-name service wrapper (W5-04c, W5-06). `lib/textUtils.ts`,
  `lib/protected-syntax.ts` and `lib/evaluation-mode.ts` move into `domain/` first (W5-00). `domain/` may `import
  type` from `types/` and `contracts/`.
- Procedure step 6 (`test:rag-quality`): run as the `RAG-QUALITY` pair on the step-4 restored copy before and after
  the migration (`D-PROC` step 4), not on live after the apply (a live run needs live LLM URLs and its `--persist`
  form writes). The workspace check of step 6 happens with web started and worker, queues and tasks still frozen
  (`D-PROC` step 7).
- Wave order: the dead `translations` writers (G7, W0-11a/b) and the two live data-loss paths (G8 bulk-delete
  unscoped branch W1-06, `markBatchTranslationFailure` guard W1-07) move into stage 0, ahead of the SPEC's stages 3
  and 4: a dead writer must not be pinned by the matrix, and a live approved-row wipe must not stay open through D1-D4.
- Constraint 7: route-level characterization for W9-07a-c merges in W3-10, an earlier PR, and the untouched-writers
  check requires `characterizedBy` tests to exist on the PR's merge base, not only at its head.

## Status

The table is synced by the owner of each gate row (`D1`..`D7`) in one docs PR right after that deploy. Live state
(claims, open PRs, merges since the last sync) is kept in the tracking issue (see "Program setup"); a `Deps` entry
counts as satisfied when the tracking issue shows it `merged` or `skipped`. Allowed values here: `todo`, `merged`,
`skipped: <reason>`, `blocked: <reason>`, and for gate rows `deployed <sha>`.

| Wave | Title | Type | Status | PR |
|---|---|---|---|---|
| W0-00 | Program setup: `refactor-base` tag, tracking issue, OWNER-NOTIFY thread | ops | merged | - |
| W0-01 | One `npm test` runner, forced dead service URLs, CI on push to main | refactor | merged | #99 |
| W0-02a | `readModuleSource` helper, ratchet, first half of call sites | refactor | merged | #108 |
| W0-02b | `readModuleSource`: remaining call sites, no-raw-read check on | refactor | merged | #114 |
| W0-03 | Typecheck scripts, tests, `proxy.ts`, `run-worker.ts`, MCP | refactor | merged | #100 |
| W0-04 | Behavioural `proxy()` auth test and never-empty WHERE test | refactor | merged | #106 |
| W0-05 | STBL, package and STBL XML golden fixtures | refactor | merged | #105 |
| W0-06 | Read-only live facts, pinned baseline dump, live schema object list | ops | merged | #101 |
| W0-07 | Migration journal test (no DB) | refactor | merged | #104 |
| W0-08a | Test DB harness, guard and `test:db` | ops | merged | #109, #110 |
| W0-08b | Fresh-DB replay check and CI `db` job | ops | merged | #115 |
| W0-08r | Fresh-path repair (only if the fresh replay aborts) | refactor | skipped: the fresh replay completed in W0-08a, no repair needed | - |
| W0-09a | Protection matrix: `translation.service` writers | refactor | merged | #123 |
| W0-09b | Protection matrix: workspace and suggestion approval, `migrate-imports` | refactor | merged | #132 |
| W0-09c | Protection matrix: remaining workspace and suggestion writers | refactor | merged | #134 |
| W0-09d | Untouched-writers list and CI check | refactor | merged | #136 |
| W0-10 | Node 24 everywhere | ops | merged | #117 |
| W0-11a | Delete the three dead `translations` writers | refactor | merged | #120 |
| W0-11b | Delete dead `recordSuggestionEvaluationScore` | refactor | merged | #119 |
| W0-12 | SCRATCH stack and DB-rollback rehearsal | ops | merged | #111 |
| W0-13a | MCP `tools/list` contract snapshot | refactor | merged | #103 |
| W0-13b | MCP route response-shape fixtures | refactor | merged | #124, #125 |
| W1-01 | Delete `reset-vietnamese-targets.ts` | security-fix | merged | #113 |
| W1-02 | Safe defaults in tracked `docker-compose.yml` | security-fix | merged | #116 |
| W1-03 | Redis password for every consumer | security-fix | merged | #122 |
| W1-04 | Remove `baseUrl` from `workspace-bulk-ai` job data | security-fix | merged | #107 |
| W1-05 | Migrate gate and `db:push` removal | behavior-change | merged | #121 |
| W1-06 | Bulk delete: unscoped branch throws, `scope: "all"` keeps protected rows | security-fix | merged | #133 |
| W1-07 | `markBatchTranslationFailure` skips protected rows | security-fix | merged | #135 |
| W1-08 | Delete `scripts/qa/check-glossary-violations.ts` | security-fix | merged | #112 |
| W1-09 | Harden: delete the deprecated translation override route and `overrideTranslation` | security-fix | merged | #131 |
| W1-10 | Strict auto-approve skips `human_edited` rows unless `forceApprove` | security-fix | merged | #137 |
| W1-11 | Harden: workspace string deletes refuse approved and human_edited rows | security-fix | merged | #138 |
| W1-12 | Harden: autosave keeps the previous protected text in a version row | security-fix | merged | #139 |
| D1 | Deploy gate 1 (Phases 0-1) | ops | deployed 896fb35f35d3a7a7b429f7f56172f8d68bc21043 | - |
| W2-01 | Remove dead LangChain packages, declare deps, `.dockerignore` | refactor | merged | #149, #150 |
| W2-02 | Remove `ChatOllama` helpers and `@langchain/ollama` | refactor | merged | #158 |
| W2-03 | Drop `legacy-peer-deps` or register each conflict | ops | merged | #162 |
| W2-04 | Pin base image digests, MCP `npm audit`, CI token hardening | ops | merged | #164 |
| W2-05a | Dictionary ingest protection DB characterization | refactor | merged | #157 |
| W2-05b | Dictionary ingest keeps `human_edited` rows | behavior-change | merged | #160 |
| W2-06 | Dictionary ingest delegating entries characterization | refactor | merged | #159 |
| W3-01 | Golden fixtures for the 7 prompt templates | refactor | merged | #144 |
| W3-02 | Evaluation flow LLM-replay test | refactor | merged | #151 |
| W3-03 | Workspace scope and freshness SQL snapshots, list/count DB test | refactor | merged | #147, #154 |
| W3-04 | DB-backed STBL export characterization | refactor | merged | #148 |
| W3-05 | Dictionary parser and pack-sync characterization (no DB) | refactor | merged | #146 |
| W3-06 | Env loader and ops CLI flag characterization | refactor | merged | #143 |
| W3-07 | Slot-pool order characterization | refactor | merged | #163 |
| W3-08 | Dictionary-reference runs, reset and failures DB characterization | refactor | merged | #155 |
| W3-09 | Network capture script and baselines for the page splits | refactor | merged | #161 |
| W3-10 | Route-level writer and refusal characterization for W9-07 | refactor | merged | #152, #153 |
| W3-11 | Approve-best DB characterization and delegating-writers scan | refactor | merged | #156 |
| W3-12 | Mod-project delete DB characterization | refactor | merged | #145 |
| D2 | Deploy gate 2 (Phases 2-3) | ops | deployed f84bd660970be65737905ba2625377f1c345c7cc | - |
| W4-01 | `sims_pack_type` enum repair and orphan `0012` removal | db-schema | merged | #167 |
| W4-02 | Trigram indexes as a migration | db-schema | merged | #172 |
| W4-03 | Repair migration for objects proven missing (conditional) | db-schema | merged | #177 |
| W4-04 | Snapshot rebaseline, schema-declared indexes, generate-empty check | db-schema | merged | #193 |
| W4-05 | Live apply of W4-01..W4-04 | db-schema | merged | #209 |
| W5-00 | `domain/text/` moves and worker image `domain` folder | pure-move | merged | #166 |
| W5-01 | `domain/stbl/` file moves | pure-move | merged | #169 |
| W5-02 | STBL codec consolidation and `services` off `scripts/release` | refactor | merged | #173 |
| W5-03 | `domain/translation-status.ts` | refactor | merged | #168 |
| W5-04a | `domain/evaluation/`: schemas, output parse, known-term data | pure-move | merged | #175 |
| W5-04b | `domain/evaluation/`: deterministic checks, safety, candidate policy | pure-move | merged | #176 |
| W5-04c | Env threshold as a parameter for the candidate policy | refactor | merged | #178 |
| W5-05 | Score freshness TS and SQL in one place | refactor | merged | #186 |
| W5-06 | `domain/approval-policy/` shared with ops scripts | refactor | merged | #192 |
| W5-07 | `domain/prompts/` local template and parser | refactor | merged | #171 |
| W5-08 | Uninstall `@langchain/core` | refactor | merged | #174 |
| W5-09 | Dictionary ingest DB characterization (moved from W3-05) | refactor | merged | #170 |
| D3 | Deploy gate 3 (Phases 4-5) | ops | deployed ba18ddf85d19fe04f35b2b8a5397ddbe08133a80 | - |
| W6-01 | `contracts/` for workspace DTOs | refactor | merged | #221, #227 |
| W6-02 | Full-translate run-state contract and `lib/runtime-paths.ts` | refactor | merged | #222 |
| W6-03 | Break service cycles, `madge` in CI | refactor | merged | #233 |
| W6-04 | Boundary lint in warn mode with allowlist | ops | merged | #240 |
| W6-05a | `scripts/ops/_lib`: cli and hub-client, approval scripts | refactor | merged | #219 |
| W6-05b | `scripts/ops/_lib`: run-state and reports, remaining scripts | refactor | merged | #230, #235 |
| W6-05c | Strict flag parsing in `scripts/ops/_lib/cli.ts` | behavior-change | merged | #242 |
| W6-06 | One env loader and redacted DB banner | refactor | merged | #231 |
| W6-06b | Env loader: shell env wins over `.env.local` | behavior-change | merged | #237 |
| W6-06c | Env loader and flag parser for the last two uncharacterized writers | refactor | merged | #307, #308, #309 |
| W6-07a | Worker registry table | refactor | merged | #225 |
| W6-07b | Worker clean shutdown | behavior-change | merged | #229 |
| W6-08 | Compose env anchor and env schema parity | ops | merged | #234 |
| W6-09a | Delete dead UI files and `data/tokens.json` | refactor | merged | #218 |
| W6-09b | Delete `xml-dlc-parser` and orphan ETL scripts | refactor | merged | #217 |
| W6-09c | Delete remaining dead files, add `knip.json` | refactor | merged | #223, #228, #232 |
| W6-10a | Delete dead exports: translation and suggestion services | refactor | merged | #238 |
| W6-10b | Delete dead exports: dictionary, context, rag, lib, schema | refactor | merged | #236 |
| W6-10c | Remove `export` from in-file-only names | refactor | merged | #241 |
| W6-11a | Wiki run fingerprint: extract both builders verbatim | pure-move | merged | #220 |
| W6-11b | Wiki run fingerprint: one function including `namespaceScope` | behavior-change | merged | #224 |
| D4 | Deploy gate 4 (Phase 6) | ops | deployed caabcd734825b589fdb1ee6df2ea44296a608a8c | - |
| W7-01 | Workspace service: pure parts | pure-move | merged | #247 |
| W7-02a | Workspace service: dictionary sync, export | pure-move | merged | #273 |
| W7-02b | Workspace service: list/count queries, detail and focus | pure-move | merged | #288 |
| W7-03 | Workspace service: mutations (verbatim) | pure-move | merged | #294 |
| W7-04 | Evaluation service: remaining split and `run-row` | pure-move | merged | #246, #254, #248, #249 |
| W7-05 | Suggestions service split | pure-move | merged | #252, #260 |
| W7-06a | Dictionary-reference service split: runs and reset | pure-move | merged | #245 |
| W7-06b | Dictionary-reference service split: failures and indexer | pure-move | merged | #266 |
| W7-06c | Dictionary-reference service split: status and retrieval | pure-move | merged | #306 |
| W7-07 | Ollama service into `services/llm/` | pure-move | merged | #244 |
| W7-08 | `createSlotPool` | refactor | merged | #267, #269, #276 |
| W7-09 | `evaluateWorkspaceOptionsBatch` phases | refactor | merged | #268, #272, #275 |
| W7-10a | Ops library parts into `services/ops/` | pure-move | merged | #297, #298 |
| W7-10b | Worker calls typed ops functions instead of spawning `npm` | behavior-change | merged | #302, #303 |
| W7-11 | Batch-translate cancel and failure mark only not-yet-applied rows | behavior-change | merged | #261, #271 |
| W8-02 | Bulk delete archive table | db-schema | merged | #263 |
| W8-03a | Bulk delete archives rows and versions in the same transaction | security-fix | merged | #301 |
| W8-03b | Bulk delete confirmation token, UI sends it | security-fix | merged | #304 |
| W8-04 | Move `migrate-imports` logic into `services/workspace/` | pure-move | merged | #296 |
| W8-05 | `migrate-imports` protects `human_edited` | security-fix | merged | #300 |
| W8-06a | Required session secret and server-side expiry | security-fix | merged | #262 |
| W8-06b | Login throttling and constant-time compare | security-fix | merged | #289 |
| W8-07 | `runId` validation and dead route removal | security-fix | merged | #277, #278 |
| W8-08 | Image optimizer and security headers | security-fix | merged | #279 |
| W8-09 | MCP bulk-destructive gate, password from passed env | security-fix | merged | #280 |
| W8-10 | Set-based guarded bulk approve and unapprove | behavior-change | merged | #299 |
| W8-11 | Harden: approve paths re-check status in the UPDATE | security-fix | merged | #290, #291 |
| W8-12 | Audit rows record the real outcome | behavior-change | merged | #295 |
| W8-13 | Harden: server-side actor resolver | security-fix | merged | #292, #293 |
| W8-14 | Harden: mod-project delete archives and needs a confirmation token | security-fix | merged | #305 |
| D5 | Deploy gate 5 (Phases 7-8) | ops | deployed 4dc4fc48fed2795e0bb529f265540e367b73b50c | - |
| W9-01 | Workspace page: pure modules | pure-move | merged | #314 |
| W9-01b | Workspace page: hidden duplicate pane removal | refactor | merged | #321 |
| W9-02 | Workspace page: typed API client | refactor | merged | #325, #326, #327 |
| W9-03a | Workspace page: list pane | pure-move | merged | #328 |
| W9-03b | Workspace page: editor pane | pure-move | merged | #329 |
| W9-03c | Workspace page: suggestion list, memory matches, export menu | pure-move | merged | #330 |
| W9-04a | Workspace page hooks (verbatim): draft editor, edit history, confirm dialog | pure-move | merged | #331 |
| W9-04b | Workspace page hooks (verbatim): vanilla sync, bulk actions, suggestion actions | pure-move | merged | #332 |
| W9-04c | Confirm dialog: switch to a handler map | refactor | merged | #333 |
| W9-04d | Workspace page hooks (verbatim): queue follow-up, audit of approved rows | pure-move | merged | #337 |
| W9-04e | Workspace page hooks (verbatim): page jump, row navigation, focus request, opening an audit row | pure-move | merged | #338 |
| W9-04f | Workspace page hooks (verbatim): actions on the open row | pure-move | merged | #339 |
| W9-04g | Workspace page hooks (verbatim): keyboard shortcuts, find and replace, glossary and review-audit memos | pure-move | merged | #340 |
| W9-04h | Workspace page markup into components | pure-move | merged | #341 |
| W9-04i | Workspace page: the remaining blocks, only if the page is still at 1,500 lines or more | pure-move | merged | #342 |
| W9-05 | Prompts page split | pure-move | merged | #312, #315, #316 |
| W9-06 | AI tasks page split | pure-move | merged | #311, #313 |
| W9-07a | Thin API routes: `ai`, `workspace` | refactor | merged | #317, #318 |
| W9-07b | Thin API routes: `dictionary`, `ingest`, `packs` | refactor | merged | #319, #323, #324 |
| W9-07c | Thin API routes: `knowledge`, `prompts`, remainder | refactor | merged | #320, #322 |
| W9-07d | Clear the last boundary allowlist entries | refactor | merged | #336, #334 |
| W9-08 | Boundary lint to error, approved-literal and ratchet floors | ops | merged | #343 |
| W9-09 | MCP password only from the passed env | security-fix | merged | #335 |
| D6 | Deploy gate 6 (Phase 9) | ops | deployed 8f79aa82a4b329a3d39a77653f71d42a683d41a6 | - |
| W10-01 | Final verification | ops | merged | #352 |
| W11-01 | Approved "reused target" consistency check | feature | merged | #356 |
| W11-02 | Candidate score goes stale when the English source changes | behavior-change | merged | #357 |
| W11-03 | Community TM import reads Sims 4 Studio JSON and `TextStringDefinitions` XML | feature | merged | #366 |
| W11-04 | Vietnamese labels for the `length_ratio` and `bracket_balance` lint codes | ui | merged | #355 |
| W11-05a | MQM-style error list from the judge, for newly scored rows only | behavior-change | merged | #358 |
| W11-05b | "Refine from judge feedback" in the workspace | feature | merged | #361, #362, #363 |
| W11-06 | Manual demotion script for a raised auto-approve threshold | ops | merged | #360, #359 |
| W11-07 | Mask placeholders and tags around the translation LLM call (flag, default off) | behavior-change | merged | #364, #365 |
| D7 | Deploy gate 7 (Phase 11) | ops | deployed d31ddf8e97b0157b79c90a73b6ff34c74babf062 | - |

W8-01 of revision 1 is retired: its unscoped-branch throw moved to W1-06. Revision 3 split W0-08, W9-03 and W9-04, and
added W0-09c and W8-11. Revision 4 added W0-00 and W0-09d, split W0-02 into W0-02a/b and W7-02 into W7-02a/b, and
moved W8-11 to Phase 1 as W1-07 (a live approved-row demotion path must not stay open through D1-D4). Revision 4
review fixes added W3-10, W5-00 and W5-04c. Revision 5 added W1-08, the environment locks and the execution-time
verification rule. Revision 6 (2026-12-16, architect audit gaps, decided by the orchestrator in #98) added W2-04,
W2-05a/b, W3-11, W3-12, W6-06b, W7-11 and W8-11..W8-14, and the "Concurrent non-program work" shared rule; W8-11 is a
new wave that reuses the id W1-07 vacated. Revision 7 (2026-12-24, owner decisions in chat) added Phase 11
(W11-01..W11-07 and gate D7): improvements harvested from related projects, run after W10-01.

## Program setup

Row W0-00 (no PR; the first wave of the program, and a Dep of every wave whose other Deps are `none`). One agent
runs it before any other wave branches (no claim is possible before the tracking issue exists; if the issue already
exists, W0-00 is done and nobody reruns it). It is done when the tracking issue exists, the tag is pushed, and the issue's first comment is `merged W0-00 - <refactor-base sha>`:

1. Tag `refactor-base` on the current `origin/main` commit and push the tag. W10-01 compares against it.
2. Open the tracking issue "Refactor program tracking" in this repo, linking this file. It holds claims, in-flight
   status and the list of open live steps. Comment formats: `claim <wave>: <file or glob>, ...`,
   `release <wave>`, `merged <wave> #<pr> <sha>`, `skipped <wave>: <reason>`, `live-step <wave|Dn> start|end`.
3. OWNER-NOTIFY channel: one Plannotator Inbox thread named "sims4-translation-hub refactor program" (in a T3 Code
   session, the T3 chat instead). Template, one message before and one after each live step:

   ```
   [<wave or Dn>] <before|after> live step
   What runs: <commands, no secrets>
   Code: origin/main <sha>; image <tag>
   Dump: <path> sha256 <first 16 hex>
   Rollback: <exact command or recipe name>
   Read-back: approved checksum <equal|DIFFERENT>; per-status count diff <none|table>; new __drizzle_migrations rows <n>
   ```

## Gating

- **Start condition.** Every entry in the wave's `Deps` line is satisfied (tracking issue shows `merged`/`skipped`;
  a gate row `Dn` shows `deployed`), and no open claim overlaps the wave's `Files` line.
- **Gate rows encode SPEC "Wave order".** Each SPEC stage starts only when the previous stage's exit check is green:

  | SPEC stage | Roadmap phases | Gate that closes it (its exit check) |
  |---|---|---|
  | 0 and the harness/matrix part of 1 | 0, 1 (W0-08a/b and W0-09a-d start only after W0-01, W0-03, W0-06, the stage-0 exit items) | D1 |
  | 1 (rest) | 2, 3 | D2 |
  | 2 | 4, 5 (plus W5-09) | D3 |
  | 3 | 6 | D4 |
  | 4 | 7, 8 | D5 |
  | 5 | 9 | D6, then W10-01 |
  | after the program (owner decisions 2026-12-24) | 11 | D7 |

  Every wave in a phase lists the previous gate in `Deps`, so no wave starts early.
- **Claims (hot-file lock).** Before branching, post `claim <wave>: <Files line>` in the tracking issue. If any open
  claim overlaps (same file, or a glob that covers it), wait. Release after merge or abandonment. `app/workspace/page.tsx`,
  `db/migrations/**`, `db/schema/**`, `services/workspace.service.ts`, `services/translation.service.ts`,
  `services/translation-suggestions.service.ts` and `services/evaluation.service.ts` are never claimed by two waves.
  `package-lock.json` is single-claim too: lockfile edits are never line-disjoint (lockfile waves: W0-10, W2-01, W2-02,
  W2-03, W3-09, W5-08, W6-03, W6-09c; after merging one, the next rebases and regenerates with a clean `npm ci`).
  Shared files (`package.json`, `.github/workflows/ci.yml`, `docker-compose.yml`, `Dockerfile`, `tsconfig.json`, `eslint.config.mjs`,
  `tests/_lib/module-source.ts`, `tests/text-assert-baseline.json`, `tests/architecture/boundary-allowlist.json`,
  `tests/architecture/untouched-writers.json`) may be claimed by two waves only for disjoint lines (state the lines or
  the map keys / JSON entries). Every move wave edits `tests/_lib/module-source.ts` for the files it moves and lowers
  `tests/text-assert-baseline.json` entries it converts, even when its `Files` line does not repeat them.
- **Environment locks.** SCRATCH and TEST are one stack each on this PC (fixed project names, ports and DB names), so
  they are single-claim resources: `env:SCRATCH` and `env:TEST`, posted as `claim <wave>: env:SCRATCH` (or
  `env:TEST`) in the tracking issue and released with `release <wave>: env:SCRATCH`. Claim `env:SCRATCH` before
  `scratch-stack.ps1 restore`, `up` or `build` (a build retags `:scratch` under any wave using the stack; build-only
  waves such as W2-01, W2-03 and W5-08 claim it too) and release it after `scratch-stack.ps1 down` (or after the
  build for build-only waves); claim `env:TEST` before
  `npm run test:db` (or any `docker compose -p s4hub-test` call) and release it after the run. If the lock is held,
  wait; never restore, migrate or truncate a stack another wave holds. `D-PROC` (its rehearsal run, and from `FREEZE`
  step 1 to `FREEZE` step 7b of the after-merge session) and W10-01 (from step 1 to the last `down` of step 3) hold
  `env:SCRATCH` for their whole live step, and take it before `FREEZE` step 1 so no frozen window waits on a lock.
  CI's `db` job uses its own service containers and needs no claim. Waves that need the claim:
  - `env:SCRATCH` (a `restore`/`up`, `MCP-CHECK`, `NET-CHECK` or `D-PROC`): W0-10, W0-12, W0-13b, W1-03, W1-06,
    W1-07, W2-04, W3-09, W4-01, W4-02, W4-03, W4-04, W4-05, W5-00, W5-01, W6-01, W6-02, W6-07a, W6-07b, every Phase 7 row
    (W7-01..W7-11; the phase header requires `MCP-CHECK`), every Phase 8 row (W8-02..W8-14; the phase header names
    `MCP-CHECK`, and W8-02 runs `D-PROC`), W9-01, W9-01b, W9-02, W9-03a-c, W9-04a-c, W9-05, W9-06, W9-07a-c, W9-09, D5, D6, W10-01.
  - `env:TEST` (`npm run test:db` or the TEST compose): W0-08a, W0-08b, W0-08r, W0-09a, W0-09b, W0-09c, W1-03,
    W1-05, W1-06, W1-07, W2-05a, W2-05b, W3-03, W3-04, W3-08, W3-10, W3-11, W3-12, W5-03, W5-09, W6-10a, W7-02a,
    W7-02b, W7-03, W7-05, W7-06a, W7-06b, W7-06c, W7-11, W8-03a, W8-03b, W8-04, W8-05, W8-10, W8-11, W8-12, W8-13, W8-14,
    W9-07a-c, W10-01, and any other wave whose `STD` run includes
    `test:db` (a change under `services/`, `workers/`, `db/` or `app/api`).
- **Claim race.** After posting a claim (file or `env:` lock), re-read the tracking issue. If an overlapping claim
  without a matching `release` was posted earlier than yours (by comment timestamp), yours loses: post
  `release <wave>` for it at once and wait. Re-read the issue again right before every `scratch-stack.ps1 build`,
  `up` or `restore` and every `test:db` run, not only when claiming.
- **`Parallel` lines are advisory; claims decide.** A `Parallel` entry says the waves share no file as planned. If the
  claim posted before branching overlaps an open claim anyway, the claim wins and the wave waits.
- **Gate deploy ownership.** A gate row is executed by exactly one agent: the first that claims `Dn` once all its Deps
  are satisfied. It deploys with `DEPLOY`, then opens the status-sync docs PR (this table only) and marks `Dn`
  `deployed <sha>`.

## Execution-time verification

This file was written against the code of 2026-12-14; earlier waves move and change that code. Before starting, each
wave executor re-reads its wave section against the current code in its worktree (every named file, symbol, count,
flag and command). If any step cannot be executed as written, the executor corrects that wave's section of
`ROADMAP.md` in the same PR, with a short "Roadmap correction" note under the wave (what was wrong, what it says now,
the evidence) and the same note in the PR body. It stops for orchestrator review (tracking-issue comment, then wait)
only if the correction changes the wave's scope, data safety (live access, protected tables, backups, rollback) or a
SPEC constraint; otherwise it proceeds. A correction edits only the wave's own section, never another wave's or the
Status table.

## How an executor runs a wave

1. **Claim and worktree.** Claim (above), then `git worktree add ../wt/s4hub-<wave-id> -b refactor/<wave-id>-<slug>
   origin/main`. One agent writes one worktree. Read SPEC hard constraints before the first edit, then apply
   "Execution-time verification".
2. **Characterize first.** If the wave moves or changes code that no merged test in its `Deps` covers, stop and add a
   characterization wave before it (next free id in the same phase, row added in the next status sync, claim posted).
3. **Verify locally** with the wave's commands. Runtime checks run only against TEST or SCRATCH (see Environments),
   under the `env:TEST` or `env:SCRATCH` lock (Gating), never against the live stack.
4. **Open the PR.** Title: one imperative English sentence; `security-fix` titles start with `Harden:` (SPEC track H).
   PR body checklist:
   - wave id, type, Deps (links to their PRs);
   - changed-line count per the size rule, and moved-line count;
   - verify output summary; `MOVE-CHECK`, `MCP-CHECK`, `NET-CHECK` results where the wave requires them;
   - `Runtime verify target: none | TEST <host>:<port>/<db> | SCRATCH <host>:<port>/<db>` (never the live target);
   - for `db-schema`: the SCRATCH rehearsal output; the live apply happens after merge (`D-PROC`).
5. **Review.** `code-reviewer` agent on the PR diff; add `security-reviewer` for `security-fix` and `db-schema` waves.
   Before opening a `db-schema` PR, or any PR above about 300 changed lines that touches approval or export code, run
   `codex review --base main` once and triage its findings.
6. **Pre-merge freshness.** If `origin/main` gained a commit since the PR's last CI run, and either the PR or those
   commits touch `tests/`, `scripts/test-*`, `scripts/run-tests.mjs`, `eslint.config.mjs`, `.github/workflows/`,
   `db/migrations/`, or a guard or allowlist file (`tests/text-assert-baseline.json`, the boundary allowlist, the
   approved-literal allowlist, madge config, `tests/db/fresh-replay-known-gaps.json`,
   `tests/architecture/untouched-writers.json`), run `gh pr update-branch <n>`
   and wait for CI on the new head. Otherwise a `CLEAN` PR is not updated.
7. **Merge** when CI is green on the exact head: `gh pr merge <n> --merge --match-head-commit <full sha>`. Watch the
   `push` CI run on main for the merge commit. Post `merged` in the tracking issue, release the claim, delete the
   branch and the worktree.
8. **Main red rule.** If CI on main is red, nobody merges until a fix-forward or `REVERT` PR makes it green; the agent
   whose merge turned it red owns that PR.
9. **OWNER-NOTIFY waves** proceed without waiting, but post the template before and after every live step.

## Shared rules

- **Size budget (SPEC constraint 7, the only number): at most about 400 changed lines per PR.** Count additions plus
  deletions from `git diff --numstat origin/main...HEAD`, excluding: files renamed by `git mv` and their one-line
  re-export shims; blocks that `git diff --color-moved=zebra --color-moved-ws=allow-indentation-change` shows moved
  verbatim into a file the PR creates (SPEC constraint 1 reviews moves with exactly this view); committed fixtures under
  `tests/fixtures/**`; `package-lock.json` (generated, reviewed through a clean `npm ci`). Moved lines are capped at
  about 1,500 per PR for review time. Deletions count. A wave over budget splits into `<id>a`, `<id>b`... (claim each).
- **One concern per PR.** A `pure-move` or `refactor` PR never changes behaviour; a `behavior-change` or `security-fix`
  PR never moves code. Each behaviour PR carries a test that shows the old and the new behaviour.
- **Tests are never weakened** (SPEC constraint 8). A text assert may be re-pointed through `readModuleSource` or
  replaced by a behavioural test in the same PR; the ratchet from W0-02a only goes down. One exception, stated here so
  reviewers do not flag it: when a wave deletes dead code (W0-11a/b, W1-08, W1-09, W6-09a-c, W6-10a-c), a text assert whose only
  target is the deleted code goes with it; there is no behaviour left to test. The PR lists each removed assert.
- **No live writes** (SPEC constraint 2). No step of any wave writes `translations`, `translation_versions`,
  `translation_suggestions` or `semantic_translation_memory` on the live DB, and no runtime verify uses the live stack.
  Only `D-PROC`, `DEPLOY`, `DB-ROLLBACK` and the read-only dumps and queries of W0-06 and W10-01 touch live, and
  those run dumps, read-only queries, migrations or containers, never data writes.
- **Concurrent non-program work.** A PR outside this program (a feature, a fix, a data pass) follows the same rules
  where they meet the program: it posts a `claim` in the tracking issue for the files it edits before branching, like a
  wave, and waits on overlapping claims (the never-double-claimed files above included); it applies a migration to the
  live DB only through `D-PROC` (full dump, rehearsal, freeze, read-back), never by hand or after a schema-only dump;
  and it records in the tracking issue every change to STBL export output or to an HTTP route shape, with the PR link,
  so W10-01's A/B export comparison and `MCP-CHECK` fixtures account for it instead of reporting it as a refactor
  regression. Evidence: PR #130 applied migration 0037 to the live DB after a schema-only dump and edited
  never-double-claimed files without a claim.
- **Frozen:** prompt bytes, `EVALUATION_VERSION`, prompt-hash inputs, MCP tool names/schemas/defaults/output shapes,
  HTTP shapes, queue names, `drizzle-orm` 0.45.x, `drizzle-kit` 0.31.x, `bullmq` 5.x, `next` 16.x.
- **Anchors are symbols.** Waves name functions, types and constants, not line numbers; earlier waves move lines.

## Environments

On this PC `docker compose` in the main checkout, `127.0.0.1:3000` (web), `127.0.0.1:5433` (Postgres) and
`127.0.0.1:16379` (Redis) are the **live** stack. The tracked `docker-compose.yml` publishes Redis on
`${REDIS_HOST_PORT:-6379}`, but the untracked `docker-compose.override.yml` replaces every published port with the
loopback ports above, and the tailnet reaches web and Redis through `tailscale serve --tcp`. Any live Redis probe uses
port 16379; a connection-refused answer on 6379 proves nothing. `docker-compose.yml` pins `container_name` and
hard-codes the live `DATABASE_URL` for `init-db`, `web` and `worker`; the override and `.env` load automatically. Never
run plain `docker compose` from a worktree or the main checkout outside `DEPLOY`.

- **TEST** (from W0-08a): `docker-compose.test.yml`, project `s4hub-test`, Postgres `pgvector/pgvector:pg16` on
  `127.0.0.1:55432` DB `sims4_hub_test`, Redis on `127.0.0.1:56379` (from W1-03 with the fixed, non-secret password
  `s4hub-test`, so `TEST_REDIS_URL=redis://:s4hub-test@127.0.0.1:56379`). Empty schema built by the migrator. Used by
  `npm run test:db` and CI (same DB name, port and password).
- **SCRATCH** (from W0-12): `docker-compose.scratch.yml`, a standalone file (it does not extend `docker-compose.yml`,
  so no `container_name` or live URL is inherited), project `s4hub-scratch`; Postgres on `127.0.0.1:55433` DB
  `sims4_hub_scratch` restored from a verified **full** dump (below); its own Redis on
  `127.0.0.1:56380`; web on `127.0.0.1:3100`; worker; image `sims4-translation-hub:scratch` built from the wave's
  worktree (never the `:local` tag); env from the gitignored `.env.scratch` with every LLM URL (`OLLAMA_*`,
  `OPENMODEL_BASE_URL`, `NINEROUTER_*`) forced to `http://127.0.0.1:1` and scratch-only admin credentials. Driven only
  through `scripts/ops/scratch-stack.ps1 init|build|up|restore|down` (`down` removes volumes). Its guard refuses when
  the project is not `s4hub-scratch`, a DB name does not end in `_scratch`, a published port is 3000, 5433, 6379 or
  16379, the image tag is `:local`, or any URL equals one in the main checkout's `.env`/`.env.local` (main checkout
  found through `git rev-parse --path-format=absolute --git-common-dir`, so the check works from a worktree). Scratch data may be written
  freely; it is a copy and its checksum is never used as a gate.
- **`scratch-stack.ps1 restore [-Dump <path>] [-NoMigrate]`.** Without `-Dump` it takes the newest dump in
  `D:\dev-cold` of the **full series**: a `.sha256` is present, the purpose in `Sims4Hub_<Purpose>_<date>_vN.dump` does
  not end in `Slim` (any case), and no `<dump>.slim-fixups.sql` exists. It refuses a slim dump even when passed with
  `-Dump` (a slim dump needs the multi-pass restore of `docs/ops/db-backup-restore.md` and has no vector tables). After
  the restore it runs `npm run db:migrate` from the calling worktree against SCRATCH, so the copy has every merged
  migration (the W1-05 gate allows this because the DB name ends in `_scratch`); `-NoMigrate` skips that, for
  rehearsals that need the pre-migration state.
- **HTTP captures and ops runs against SCRATCH.** Every capture tool and every ops CLI run aimed at SCRATCH passes
  `--base-url http://127.0.0.1:3100` explicitly (the ops CLIs fall back to `SIMS4_HUB_URL`, then to
  `http://localhost:3000`, the live web: for example `scripts/ops/full-game-automation-run.ts` `--base-url` parsing),
  sets `DATABASE_URL` to SCRATCH, and runs from a worktree (no `.env`/`.env.local` there to load live values).
  `scripts/ops/capture-mcp-route-shapes.ts` (W0-13b) and `tests/e2e/capture-network.mjs` (W3-09) refuse any base
  other than `http://127.0.0.1:3100`, read credentials only from `.env.scratch`, and each has a self-test showing it
  refuses a base on port 3000.

## Shared procedures

### `STD` (standard verify)

```
npx tsc --noEmit
npx tsc -p tsconfig.scripts.json --noEmit                 # from W0-03
npx eslint .
npm test                                                  # from W0-01
npm --prefix mcp/sims4-hub-mcp-server exec -- tsc -p mcp/sims4-hub-mcp-server/tsconfig.json --noEmit  # from W0-03
npm --prefix mcp/sims4-hub-mcp-server exec -- tsc -p mcp/sims4-hub-mcp-server/tsconfig.test.json  # from W0-13a
npm --prefix mcp/sims4-hub-mcp-server test                # from W0-13a
npm run test:db      # from W0-08a; required when services/, workers/, db/ or app/api change (TEST)
npx madge --circular --extensions ts,tsx services lib workers domain contracts   # from W6-03
npm run build        # required when app/, components/, hooks/, lib/, services/ or next.config change
```

### `STEP3` (SPEC step-3 baseline queries, exact text)

Wherever this file says "SPEC step-3 queries", "step 3" or "approved checksum", it means exactly these four queries
(from `audit/database.md`, the authoritative copy; the `order by id` keeps a parallel `string_agg` deterministic):

```sql
select status, count(*), md5(string_agg(id::text||':'||version||':'||md5(vietnamese_text), ',' order by id))
  from translations group by status;
select count(*), max(id) from translation_versions;
select count(*) from semantic_translation_memory;
select id, created_at from drizzle.__drizzle_migrations order by id;
```

### `MOVE-CHECK`

`git diff --color-moved=zebra --color-moved-ws=allow-indentation-change origin/main...HEAD` shows only moved blocks,
import lines and re-export shims; `git diff --exit-code origin/main...HEAD -- tests/fixtures` is empty; `git grep -c`
of `refactor-baseline` does not rise; madge reports 0 cycles (from W6-03); `wc -l` of every file the PR creates under
`services/<context>/` is at most 1,000 (SPEC G6).

In a PR that both moves and changes code (SPEC constraint 1 applies per commit), the first commit moves only and
`MOVE-CHECK` runs on it (`origin/main...<move-commit sha>` in place of `origin/main...HEAD`; the PR body names the
sha); the change commits follow and get the wave's other checks. Merges use `--merge`, so the split stays in history.

### Pinned SCRATCH for baselines (`MCP-CHECK`, `NET-CHECK`)

Both checks compare against baselines captured once, so both always run on the same data: SCRATCH restored with
`scratch-stack.ps1 restore -Dump D:\dev-cold\Sims4Hub_PreDeploy_2026-12-16_v2.dump` (default migrate to the calling
worktree's head), then
`seed-scratch-project.ts` (plus `--page-fixture` for `NET-CHECK`). `MCP-CHECK` and `NET-CHECK` each run on their own
fresh restore, never one after the other on the same copy: the page sessions write, and the MCP routes queue jobs and
approve rows that the ai-tasks list and the prompts counts then show (seen in #214). Never the default newest-dump restore: newer dumps
carry owner edits and new projects, which change first-array-element shapes and the page's project selector and counts
without any code change. A baseline is recaptured only in its own PR that changes nothing but the fixture and the docs
that describe the baseline, runs on main with no code change, and states the cause; a wave PR never edits these fixtures.

The pinned base is `Sims4Hub_PreDeploy_2026-12-16_v2.dump` (the D2 pre-deploy dump, data as of D2, verified, with its
`.sha256` and `.baseline.txt`). It replaces the W0-06 `Sims4Hub_RefactorBase_2026-12-14_v1.dump`, which was lost from
`D:\dev-cold` (cause unknown; the backup log shows no deletion). Wherever a wave says `<RefactorBase>` or "the W0-06
`RefactorBase` dump", it means this dump. It is protected by `Sims4Hub_PreDeploy_2026-12-16_v2.dump.pin`, so neither
`-Keep` nor `-KeepTotal` of `backup-db.ps1` deletes it (see `docs/ops/db-backup-restore.md`, "Pinned dumps"). Never
rename, move or unpin it while any wave still needs `MCP-CHECK`, `NET-CHECK` or the W10-01 comparison. The `MCP-CHECK`
fixture is recaptured on this dump (#214, which also carries this rule change on orchestrator request). On this
data the newest accepted glossary term has no source variants, so `GET /api/glossary` and `GET /api/glossary/:id` pin
`sourceVariants: []` and no longer its item type: W7-05 compares that item type by hand, like the suggestion item
shape in the W0-13b note. The `NET-CHECK` baselines were recaptured on this dump after D4 (NET-BASELINE), on a copy
no `MCP-CHECK` ran on, with the UI PRs up to #215 in. The `.pin` file was deleted after D7 (2026-12-31).

### `MCP-CHECK`

`npm --prefix mcp/sims4-hub-mcp-server test` green with `tools-list.*.json` unchanged, and on the pinned SCRATCH built
from the branch `npx tsx scripts/ops/capture-mcp-route-shapes.ts --base-url http://127.0.0.1:3100 --check` (from a worktree,
`DATABASE_URL` set to SCRATCH) reports no shape
difference. The MCP routes are the (method, path) pairs of the `client.get|post|put|patch|delete(...)` calls in
`mcp/sims4-hub-mcp-server/src/index.ts` (today 27 get, 22 post, 2 patch, 2 delete: 53 calls, plus one
`client.runtimeInfo()`, a local method that sends no request; `src/http-client.ts`
contains no `/api/` path, only the transport). Limit, accepted: SCRATCH forces every LLM
URL dead, so for the LLM-backed routes (evaluate-single, rag-quality, context-preview and similar) the fixture pins the
error shape, not the success shape; their success paths are covered by W3-02's LLM replay. Required for every wave that
touches a route or service reached by those calls (all W7, W1-07, W8-03a/b, W8-07, W8-09, W9-07a-c, W9-09).

### `NET-CHECK`

On the pinned SCRATCH built from the branch with `seed-scratch-project.ts --page-fixture` (W3-09) applied:
`node tests/e2e/capture-network.mjs --page <workspace|prompts|ai-tasks> --base-url http://127.0.0.1:3100 --check`
(from a worktree), run for `--page workspace`, then `prompts`, then `ai-tasks`, once each, on one fresh pinned restore:
the baselines were captured in that order, the workspace session writes, and the ai-tasks session opens a job it
queued (alone on a fresh restore it fails with "jobs not settled"). A wave that changes one page still runs the three
in order. The normalized request list (URL, method, body) and the normalized Playwright aria snapshot taken at each
scripted step both equal the committed baseline. Required for W9-01..W9-06 (all lettered sub-waves).

### `FREEZE` (writer freeze around every live baseline and read-back)

1. Post `live-step <id> start` in the tracking issue and the OWNER-NOTIFY "before" message. If another live step is
   open in the tracking issue, wait.
   Then wait 15 minutes before step 2: the translation apply job writes Postgres directly (not only through the web
   API) and checks the tracking issue for an open live step at each batch entry, with batches of at most 10 minutes,
   so the wait lets a batch that started just before the post finish before the baseline.
2. Disable, for the window, every scheduled task in the FREEZE task inventory (recorded by W0-06 in the "Wave-0
   facts" section: each task name, its action, and the `Documents\ops` supervisor script it starts, found with
   `Get-ScheduledTask | Where-Object { $_.Actions.Execute + $_.Actions.Arguments -match 'sims4|translation-hub|s4hub' }`
   plus a read of every script under `Documents\ops\home-pc\sims4\` and `Documents\ops` that names the hub URL or the
   repo path; W3-06 later adds its outside-caller list to the same section). Rerun the same filter now and stop if it
   lists a task the inventory lacks (add it in the next docs PR). Record what was disabled. Confirm no `ops:*` or
   `tsx scripts/` process runs (`Get-CimInstance Win32_Process` filtered on the repo path in the command line).
3. **Pause and drain the queues.** From the worker container (`docker exec sims4-worker npx tsx -e ...` over the
   queue names in `lib/queue.ts`; with the password from W1-03 on), for every queue: record `isPaused()` (a queue
   already paused stays paused at the end), call BullMQ `Queue.pause()` (global: no worker picks a new job; jobs that
   are added or become due wait), then poll `getJobCounts()` until `active` is 0. Queued `waiting`, `delayed` and
   `prioritized` jobs stay queued and are not processed until step 7b. **Max wait 30 min**: if `active` is still above 0
   (a long bulk-AI or evaluation run), abort: `resume()` the queues this step paused, re-enable the tasks from step 2,
   post `live-step <id> end` with "aborted: active jobs" in the tracking issue and the OWNER-NOTIFY thread, and retry
   in a later window; never stop the worker with `active` above 0. The queues stay paused through every read-back of
   the live step (`DEPLOY` step 6, `D-PROC` steps 6-7a), so a queued evaluation job cannot auto-approve rows
   (`workers/evaluation.worker.ts` approval results) and move the checksum.
4. `docker stop sims4-worker sims4-web` (fixed container names; no compose call, so no dependency starts and no
   `LIVE-COMPOSE` setup is needed). With web down, no UI or MCP write can land.
5. `SELECT count(*) FROM pg_stat_activity WHERE datname = 'sims4_translation_hub' AND pid <> pg_backend_pid()` is 0.
6. ... the live step ... While web and worker are still stopped, rerun the step-5 query immediately before any
   read-back query; it must still be 0 (otherwise a writer slipped in: stop and investigate before trusting the
   read-back). `DEPLOY` step 6 and `D-PROC` step 7a read back after web (and for `DEPLOY` the worker) are up again,
   so they rely on steps 2-4 and the paused queues instead.
7. Unfreeze, in two parts. Never start `init-db`.
   - **7a** `docker start sims4-web` (skip when `DEPLOY` step 5 already recreated web and worker; then check both are
     running). Worker stays stopped (unless `DEPLOY` started it), queues stay paused, tasks stay disabled. Read-only
     checks that need the UI (`D-PROC` step 7a) run here, still inside the `DB-ROLLBACK` window.
   - **7b** `docker start sims4-worker` (skip when already running), `resume()` every queue step 3 paused (not the ones
     that were already paused), re-enable the recorded tasks, post `live-step <id> end` and the "after" message. Step
     7b closes the `DB-ROLLBACK` window of the live step.

8. **Stopped-stack variant.** If step 0 of the live step finds `sims4-web` and `sims4-worker` already exited (the
   owner stops the stack outside work hours), record that state, then: step 3 is a no-op (no worker can take a job;
   pausing needs the worker container), step 4 is a no-op, start only `sims4-db` (and `sims4-redis` only if the live
   step itself needs Redis) with `docker start`, run steps 5-6 as written, and replace step 7 with returning every
   container to the recorded state (`docker stop` what this step started; never start web or worker). `DEPLOY` and
   `D-PROC` never use this variant: they need web and worker up for their read-backs, so they start the stack first
   and follow steps 1-7 as written, then stop it again at the end if it was stopped before.

### `SPACE-CHECK` (before every full dump and every `DB-ROLLBACK`)

`(Get-PSDrive D).Free` must be at least three times the size of the newest full dump plus 10 GB (a full dump is about
7 GB; `-VerifyRestore` restores a second copy inside the live Postgres volume, and `DB-ROLLBACK` keeps a `_failed_`
database beside the restored one, all inside the Docker disk image on D:). Otherwise stop, post an OWNER-NOTIFY
message, and do not delete other dumps or databases to make room.

### `D-PROC` (SPEC backup and read-back procedure, `db-schema` waves)

- **Lock:** claim `env:SCRATCH` (Gating) before the rehearsal and release it after its `down`; for the after-merge
  session, claim it before step 1 (`FREEZE` steps 1-5) and hold it until `FREEZE` step 7b, so the step-4 copy cannot
  be restored or migrated by another wave mid-session.
- **Before merge:** rehearsal on SCRATCH: `scratch-stack.ps1 restore -NoMigrate` (newest full-series dump), SPEC
  step-3 queries, `npm run db:migrate` at the PR head against SCRATCH (it applies every migration the dump lacks, the
  PR's included), SPEC step-3 queries again (approved checksum equal), migrate time and the list of applied
  migrations. The W1-05 gate allows this without a fresh dump because the DB name ends in `_scratch`. Paste the output
  in the PR.
- **After merge only** (never before; an applied migration must never change), in one session, from a clean detached
  checkout of the merge sha (`DEPLOY` step 1):
  1. `FREEZE` steps 1-5 (SPEC step 1).
  2. `SPACE-CHECK`; SPEC step 2: `scripts\ops\backup-db.ps1 -VerifyRestore -Purpose PreMigration` (full, never
     `-Slim`); accept only with `.sha256`.
  3. SPEC step 3 baseline queries saved next to the dump.
  4. SPEC step 4: `scratch-stack.ps1 restore -Dump <this dump> -NoMigrate`, step 3, `RAG-QUALITY` (below), `npm run
     db:migrate` at the merge sha, step 3 again, `RAG-QUALITY` again; checksums equal and both `RAG-QUALITY` runs pass
     and match. If the code differs from what was rehearsed, rehearse again.
     `RAG-QUALITY`: from a worktree (the deploy worktree here; no `.env` there, so `loadLocalEnvFile` adds nothing), under
     the `env:SCRATCH` lock, with
     `DATABASE_URL` set to SCRATCH and the dead LLM URLs of `.env.scratch` in the environment, run
     `npm run test:rag-quality` (no `--persist`, so it writes nothing). Pass: exit 0 (the deterministic score
     calibration passes). Match: the printed `metrics` object, minus every key ending in `Ms` (latencies) and
     `cacheHitRate`, is equal before and after the migrate on the same copy. Retrieval quality
     with dead embedding and rerank URLs is not a gate; equality on one copy proves the migration changed nothing it
     reads.
  5. SPEC step 5: `npm ci` then `npm run db:migrate` in the deploy checkout, with the live `DATABASE_URL` loaded from
     the main checkout's `.env` (never printed); the W1-05 gate finds the fresh dump.
  6. SPEC step 6: rerun the `FREEZE` step-5 query, then step 3 on live and diff; one new `__drizzle_migrations` row
     per migration; SPEC's `test:rag-quality` item is the step-4 `RAG-QUALITY` pair (same dump, same merge sha), cited
     here. Web and worker are stopped here, so the workspace check of SPEC step 6 moves to step 7a.
  7. `FREEZE` step 7a (web only; worker stopped, queues paused, tasks disabled): open `/` and `/workspace` read-only,
     then rerun step 3 on live; it must equal the step-6 result. Then `FREEZE` step 7b. SPEC step 7: keep the dump until
     the next verified full dump; log its path in the tracking issue.
  8. Failure after step 5 and before `FREEZE` step 7b: `DB-ROLLBACK` (SPEC step 8; `docker stop sims4-web` first if
     7a started it), then `REVERT`. A problem found after step 7b is handled by the fix-forward rule in `DB-ROLLBACK`,
     never by restoring this dump.

### `DEPLOY` (gate rows and any live code change)

1. `git fetch origin`; `git worktree add --detach ../wt/s4hub-deploy origin/main` (or `git -C ../wt/s4hub-deploy
   checkout --detach origin/main`); record the sha; `git -C ../wt/s4hub-deploy status --porcelain` must be empty.
   Record `docker inspect sims4-init-db --format '{{.State.StartedAt}}'` (or "absent"). Before any freeze, build the
   candidate image so the build is outside the downtime window: `docker build -t
   sims4-translation-hub:candidate-<sha> --label org.opencontainers.image.revision=<sha> ../wt/s4hub-deploy`.
2. `FREEZE` steps 1-5; `SPACE-CHECK`; SPEC step 2 full dump with `-Purpose PreDeploy`; SPEC step 3 baseline.
3. `docker tag sims4-translation-hub:local sims4-translation-hub:pre-<Dn>-<previous sha>` (previous sha from the
   image's `org.opencontainers.image.revision` label; for D1 the image id recorded in W0-06).
4. `docker tag sims4-translation-hub:candidate-<sha> sims4-translation-hub:local` (no build inside the window).
   Live compose invocation (`LIVE-COMPOSE`): `docker compose -p <live project from W0-06> --project-directory
   C:/Users/User/dev/lab/sims4-translation-hub -f ../wt/s4hub-deploy/docker-compose.yml -f
   C:/Users/User/dev/lab/sims4-translation-hub/docker-compose.override.yml --env-file
   C:/Users/User/dev/lab/sims4-translation-hub/.env`. Before this step, any key the new compose requires with
   `${VAR:?}` and the gate row lists (D1: `REDIS_PASSWORD`) is already in `.env` (gate-specific step, written during
   the freeze, never printed); otherwise `config` aborts. Run `LIVE-COMPOSE config` before and after the checkout
   change and diff: only keys changed by merged waves may differ. The resolved config holds secrets (`ADMIN_PASSWORD`,
   URL credentials, and from D1 `REDIS_PASSWORD` in the redis command, the redis env and every `REDIS_URL`): redact
   both outputs before printing, diffing on screen or pasting into a PR or issue, with
   `sed -E '/--requirepass/{n;s/- .*/- <redacted>/};s/((PASSWORD|SECRET|TOKEN|KEY)[A-Z_]*: ).+/\1<redacted>/;s#(://[^:/@]*:)[^@]+@#\1<redacted>@#'`.
5. Apply gate-specific steps (secrets in `.env`; a Redis restart is `LIVE-COMPOSE up -d --no-deps --no-build
   --force-recreate redis`) listed on the gate row, then `LIVE-COMPOSE up -d --no-deps --no-build web worker`.
   `--no-deps` is mandatory on every live `up`/`start`/`restart`: until W1-02 ships, tracked `web` and `worker` list
   `init-db` under `depends_on` with `condition: service_completed_successfully`, and `init-db` runs `npm run db:setup`
   (`db:init`, `db:migrate`, `db:seed-prompts`) against live. No live command names `init-db` or uses
   `--profile setup`; live migrations run only from the host in `D-PROC` step 5.
6. SPEC step 3 again: approved checksum and per-status counts identical; `/` and
   `/workspace` load; `getJobCounts()` readable from web and worker; `docker inspect --format
   '{{.State.Health.Status}}' sims4-redis sims4-db` prints `healthy` twice (`--no-deps` would otherwise hide a broken
   healthcheck that the next plain `compose up` trips on); `sims4-init-db` `StartedAt` equals the value recorded in step 1 (or it is still
   absent), so no init-db run happened. The queues are still paused (`FREEZE` step 3), so the worker is up but takes no
   job during these checks; `getJobCounts()` shows the same `waiting`/`delayed` counts as at the pause. Then `FREEZE`
   step 7b (7a is a no-op here).
7. App rollback: `docker tag sims4-translation-hub:pre-<Dn>-<previous sha> sims4-translation-hub:local`, check out the
   previous sha in `../wt/s4hub-deploy`, `LIVE-COMPOSE up -d --no-deps --no-build web worker`. Data rollback: only
   inside this deploy's `FREEZE` window (before step 6 ends with `FREEZE` step 7b), with `DB-ROLLBACK`; after that,
   the fix-forward rule in `DB-ROLLBACK` applies.

### `DEPLOY-CODE` (short window, code only)

Use this in place of `DEPLOY` only when all three hold; if one does not, use `DEPLOY`:
- `git diff --stat <live sha> <new sha> -- db/schema db/migrations` shows no migration or schema change.
- The step changes no data and no `.env` key, and `LIVE-COMPOSE config` is the same before and after.
- The new code writes no new row format that the previous image cannot read (the rollback is the image tag alone).

Why it is safe: the image swap itself writes nothing to Postgres, so the dump protects against a fault of the new code
after the unfreeze, not against the swap. A dump from just before the window covers that as well as one inside it. The
dump (about 25 min) and its restore check (about 25 min) are the long part of the window; the freeze below is minutes.

1. `DEPLOY` step 1 (worktree, candidate image, `init-db` record).
2. With the hub up: post in the tracking issue that apply batches must wait, `SPACE-CHECK`, then the full dump with
   `-VerifyRestore -Purpose PreDeploy`. The hub stays open for reading. The restore check compares row counts with live,
   so a writer that adds a text version makes it fail and renames the dump to `.bad`: run it
   again. It must finish verified less than 2 hours before step 3.
3. `FREEZE` steps 1-5, the 15 minutes notice included; SPEC step 3 baseline.
4. `DEPLOY` steps 3-6 (tag, swap, read-backs against the step-3 baseline), then `FREEZE` step 7b.
5. Rollback is `DEPLOY` step 7, app part only. `DB-ROLLBACK` is not available here: rows written between the dump and
   the freeze are not in the dump. A data fault is fixed forward.

### `DB-ROLLBACK` (SPEC step 8 without editing tracked compose)

**Time limit.** `DB-ROLLBACK` runs only inside the `FREEZE` window of the live step that failed, before that window's
`FREEZE` step 7b. Once the worker, the queues and the scheduled tasks are back, every approval, edit, suggestion and
`translation_versions` row written since the dump would be wiped by a restore, and the approved checksum would not show
it (it is compared with the dump's own baseline).

**After unfreezing: fix-forward.** The migrations of W4-01..W4-04 and W8-02 are additive or no-ops on live, so their
rollback after `FREEZE` step 7b is `REVERT` of the app code only (shipped by an ad-hoc `DEPLOY`); the extra table, index
or enum label stays. Any restore after unfreezing needs, first, a `.pin` next to the dump to restore (the new
dump's rotation could delete it otherwise), `SPACE-CHECK` and a new full `-VerifyRestore` dump,
then a diff of `translation_versions` (and `translations.updated_at`) since the old dump, then an owner decision: post
it as an OWNER-NOTIFY question with that diff and wait. This is the one live step an agent never runs on its own.

Steps (inside the window):

1. `FREEZE` steps 1-5 are still in force (do not re-open them); `SPACE-CHECK`.
2. In the live DB container, connected to `postgres`: terminate other sessions on `sims4_translation_hub`;
   `ALTER DATABASE sims4_translation_hub RENAME TO sims4_translation_hub_failed_<yyyymmddhhmm>`;
   `CREATE DATABASE sims4_translation_hub`.
3. `pg_restore` into `sims4_translation_hub` with the commands of `docs/ops/db-backup-restore.md`, "Restore for real"
   (a throwaway container reads the dump; the old `docker exec -i ... < <dump>` is several times slower).
4. SPEC step-3 queries equal the dump's saved baseline. App rollback to the image tag that matches the dump. `FREEZE`
   step 7. The `_failed_` database is dropped only after the next verified full dump. The DB name and URL stay the
   same, so no tracked file changes.

### `REVERT`

`git revert -m 1 <merge sha>` as a new PR through the same gate; if the wave was already deployed, the next gate (or an
ad-hoc `DEPLOY`) ships the revert.

---

## Phase 0: safety net

No production behaviour changes. Exit: `npm test` green under 30 s in CI (also on push to main), scripts and MCP
typecheck at 0 errors, TEST harness and protection matrix green on unchanged code, STBL goldens and MCP contract
committed, SCRATCH working, live facts and baseline dump recorded.

### W0-01 One `npm test` runner, forced dead service URLs, CI on push to main
- Type: refactor (test infra); Size: ~180; Deps: W0-00; Parallel: yes with W0-03, W0-06; OWNER-NOTIFY: no
- Goal: one command runs every DB-free test in seconds and can never reach the live Postgres, Redis or any LLM
  (tests F3 step 3, F4, F10; ops F12); main is checked after every merge.
- Files: `scripts/run-tests.mjs` (new), `tests/runner-isolation.test.ts` (new), `package.json` (`test`),
  `.github/workflows/ci.yml`.
- Steps:
  1. The runner refuses to start when `.env.local` or `.env` exists in its cwd: `scripts/etl/sync-sims-fandom-api.ts`
     runs `dotenv.config({ path: '.env.local', override: true })` at import time and is imported by
     `scripts/test-wiki-audit.ts`, `scripts/test-wiki-delta-sync.ts` and `scripts/test-knowledge-sync-progress.ts`, so
     `.env.local` would replace the forced URLs; `dotenv.config()` without `override` still sets every variable the
     runner unset, so `.env` would restore `ADMIN_PASSWORD`.
  2. Runner per tests "Proposal 1": collect `scripts/test-*.ts` and every `**/*.test.ts` except under
     `node_modules/`, `.next/`, `tests/db/**`, `tests/e2e/**` and `mcp/**` (the MCP package runs its own tests, W0-13a);
     glob in JS, so co-located tests anywhere (`components/`, `lib/`, `hooks/`, and `domain/` from W5-00) are collected
     without a runner edit.
  3. Force, not default: `DATABASE_URL=postgres://ci:ci@127.0.0.1:1/ci`, `REDIS_URL=redis://127.0.0.1:1`,
     `OLLAMA_BASE_URL`, `OLLAMA_DOCKER_BASE_URL`, `OPENMODEL_BASE_URL`, `NINEROUTER_BASE_URL`,
     `NINEROUTER_DOCKER_BASE_URL` = `http://127.0.0.1:1`, `OLLAMA_FALLBACK_BASE_URLS` and
     `OLLAMA_DOCKER_FALLBACK_BASE_URLS` = `http://127.0.0.1:1`, `SIMS4_HUB_URL=http://127.0.0.1:1` (the ops CLIs and
     `workers/workspace-bulk-ai.worker.ts` fall back to it for the hub URL), `SKIP_ENV_VALIDATION=1`; unset
     `TEST_DATABASE_URL`, `TEST_REDIS_URL` and `ADMIN_PASSWORD` in the child env. Spawn `process.execPath
     node_modules/tsx/dist/cli.mjs --test --test-concurrency=<cpus> <files>`.
  4. `tests/runner-isolation.test.ts` asserts the forced URLs are present (including `SIMS4_HUB_URL` equal to
     `http://127.0.0.1:1`) and `ADMIN_PASSWORD` is unset, both still true after it imports
     `scripts/etl/sync-sims-fandom-api.ts`, and that a query through `db` fails with a connection error to port 1.
     Runner self-tests: the refusal with a temporary `.env.local`, and with a temporary `.env`, in a temp cwd; and
     discovery over a temp tree holding `domain/sample.test.ts` plus one file under each excluded folder collects the
     `domain/` file and none of the excluded ones.
  5. CI: add `push: branches: [main]` to `on:`; on `push` the tier-2 job runs unconditionally (the changed-paths job
     only gates `pull_request`). Replace the `test:*` loop step with `npm test`; extend the changed-path reader check
     to every code file outside `node_modules/`, `.next/`, `docs/` and `mcp/` (tests are co-located, step 2). Keep
     every `test:*` script for targeted runs.
- Verify: `npm test` (prints the file list and count); `npx tsc --noEmit`; `npx eslint .`; CI on head.
- Acceptance: the 48 files the old loop ran plus `components/workspace/source-diff.test.ts` and the isolation test
  pass; `test:rag-quality` and `tests/review-signal-sql-parity.ts` are not picked up; CI test step under 30 s; the
  first merge after this wave shows a `push` run on main.
- Rollback: `REVERT`.
- Roadmap correction (executor, at W0-01): step 1 said a plain `.env` is harmless. It is not: `dotenv.config()`
  without `override` still sets every variable the runner unset, so the main checkout's `.env` (it defines
  `ADMIN_PASSWORD`) restores `ADMIN_PASSWORD` as soon as a test imports `scripts/etl/sync-sims-fandom-api.ts`, which
  step 4 forbids. Now: the runner refuses to start when `.env.local` or `.env` exists in its cwd (`npm test` runs in
  worktrees and CI; targeted `npm run test:<name>` scripts are unchanged), and the self-test covers both files. Also,
  `scripts/test-knowledge-sync-progress.ts` is a third importer of the sync script besides the two that step 1 named.
  Step 5 said the changed-path reader check searches `scripts/ tests/`; step 2 collects co-located tests anywhere, so
  the check now searches every code file (`.ts`, `.tsx`, `.mjs`, `.js`, `.py`) outside `node_modules/`, `.next/`,
  `docs/` and `mcp/`. Steps 1, 4 and 5 now say this.

### W0-02a `readModuleSource` helper, ratchet, first half of call sites
- Type: refactor (tests only); Size: ~220; Deps: W0-01, W0-03 (W0-03 fixes type errors in
  `scripts/test-evaluation-guards.ts`, which this wave also edits); Parallel: yes with W0-04, W0-05, W0-07 (freshness
  rule applies); OWNER-NOTIFY: no
- Goal: source-regex tests follow moved code through one path map, and their count can only fall (hotspots H2,
  tests F1, arch A1). Split now, not at PR time: about 100 call sites in about 40 files plus the helper and the ratchet
  exceed the 400-line budget in one PR.
- Files: `tests/_lib/module-source.ts` (new: `readModuleSource(key)` plus the key-to-path map),
  `tests/text-assert-ratchet.test.ts` and `tests/text-assert-baseline.json` (new), the production-file `readFileSync`
  call sites in `tests/**` and in `scripts/test-[a-l]*.ts`.
- Steps:
  1. Record per-file counts of `assert.match`/`assert.doesNotMatch` and of all `assert*(` calls on `origin/main`.
  2. Map: a key maps to one path or to an ordered list of paths whose contents `readModuleSource` concatenates
     (joined by `\n`), so when a later wave splits one file into several (W7-01, W7-02a/b, W9-*), the key lists the
     new files and no regex is edited (SPEC constraint 8).
  3. Replace each production-file `readFileSync(...)` in this wave's files with `readModuleSource('<key>')`; fixtures
     and docs keep `readFileSync`. No regex is edited.
  4. Ratchet test: fails if a file's text-assert count rises above `tests/text-assert-baseline.json` (a file not in
     the baseline starts at 0). Lowering the baseline is allowed in any later PR.
  5. Definition, written into the ratchet test: a "production-file read" is a `readFileSync` of a source file
     (`.ts`, `.tsx`, `.js`, `.mjs`, `.cjs`) outside `tests/` and `tests/fixtures/`. Reads of data files (JSON such as
     `db/migrations/meta/_journal.json`, `.sql`, fixtures) and directory listings (`readdirSync` of `app/api/**`) do not
     count and need no map key, so W0-04 and W0-07 can run in parallel with this wave.
- Verify: `STD`; per-file assert counts identical to step 1 (table diff in the PR); a unit test of a multi-path key.
- Acceptance: all tests pass with identical assert counts.
- Rollback: `REVERT`.

### W0-02b `readModuleSource`: remaining call sites, no-raw-read check on
- Type: refactor (tests only); Size: ~220; Deps: W0-02a; Parallel: as W0-02a; OWNER-NOTIFY: no
- Files: the production-file `readFileSync` call sites in `scripts/test-[m-z]*.ts`, `tests/_lib/module-source.ts`
  (new keys), `tests/text-assert-ratchet.test.ts`.
- Steps: as W0-02a step 3; then the ratchet test also fails if any production-file `readFileSync` exists outside the
  helper.
- Verify: `STD`; per-file assert counts identical to W0-02a step 1.
- Acceptance: no production-file `readFileSync` outside the helper; moving a production file needs only a map edit.
- Rollback: `REVERT`.

### W0-03 Typecheck scripts, tests, `proxy.ts`, `run-worker.ts`, MCP
- Type: refactor; Size: ~200; Deps: W0-00; Parallel: yes with W0-01, W0-06 (`ci.yml`: different steps); OWNER-NOTIFY: no
- Goal: every TypeScript entry point is typechecked in CI (arch A2, ops F3, deadcode F2, tests F8, security M3).
- Files: `tsconfig.json` (drop `proxy.ts`, `run-worker.ts` from `exclude`), `tsconfig.scripts.json` (new: extends root,
  `target: ES2022`, includes `scripts/**`, `tests/**`, `proxy.ts`, `run-worker.ts`), `.github/workflows/ci.yml` (two
  blocking steps: scripts config, and `npm ci` plus `tsc --noEmit` in `mcp/sims4-hub-mcp-server`), the files holding
  the 13 real errors under `scripts/` (deadcode F2 list plus `scripts/test-source-snapshot-sql.ts`).
- Steps:
  1. Add the configs; the 14 target errors disappear with ES2022.
  2. Fix the 13 real errors with type-only edits. If a fix would change what a script does at runtime, add
     `// @ts-expect-error refactor-baseline(W0-03): <reason>` instead and list it in
     `docs/refactor/typecheck-baseline.md` for a later `behavior-change` wave.
  3. Add the CI steps as blocking.
- Verify: `STD` (both tsc configs exit 0); `git grep -c "refactor-baseline"` reported in the PR.
- Acceptance: 0 errors in both configs and in MCP; baseline entries at most 13, each with a reason; CI runs all three.
- Rollback: `REVERT`.

### W0-04 Behavioural `proxy()` auth test and never-empty WHERE test
- Type: refactor (tests only); Size: ~250; Deps: W0-01; Parallel: yes with W0-02a/b, W0-05, W0-07; OWNER-NOTIFY: no
- Goal: auth for all non-auth API routes and the bulk-delete scope are pinned by behaviour (security M3, H3).
- Files: `tests/proxy-auth.test.ts`, `tests/workspace-scope-where.test.ts` (new).
- Steps:
  1. Read `node_modules/next/dist/docs/` for the Next 16 proxy file convention and any matcher test helper first.
  2. Proxy test: list `app/api/*` top-level folders at runtime and assert 401 without a session for one path in each;
     `/api/auth/login` passes through; a page path redirects to login; `config.matcher` matches `/api/x`; a valid
     session passes.
  3. WHERE test: for every scope combination of `buildWorkspaceScopeWhere` and the where builders used by
     `bulkDeleteTranslations` and `bulkDeleteWorkspaceStringsByFilter`, the rendered `.toSQL()` has a non-empty WHERE
     that names the file or id scope; the unscoped branch is recorded as it is today (W1-06 flips it).
- Verify: `STD`.
- Acceptance: both tests green on unchanged code; a new `app/api` folder is covered without editing the test.
- Rollback: `REVERT`.
- Roadmap correction (executor, at W0-04): step 3 named "the where builders used by `bulkDeleteTranslations` and
  `bulkDeleteWorkspaceStringsByFilter`", but those builders are module-private (`buildWorkspaceWhereClause`) or inline
  (`inArray(translations.id, ...)`), and this tests-only wave may not export them. Now: the test calls
  `buildWorkspaceScopeWhere` directly and runs the two bulk-delete functions against a recording fake of `db`
  (`mock.method` on `select`/`insert`/`update`/`delete`/`transaction`), rendering each captured WHERE with
  `drizzle.mock()` `.toSQL()`; `services/` is unchanged. Both files are new (`tests/proxy-auth.test.ts` did not exist).

### W0-05 STBL, package and STBL XML golden fixtures
- Type: refactor (tests only); Size: ~200 plus fixtures; Deps: W0-01; Parallel: yes with W0-02a/b, W0-04, W0-07; OWNER-NOTIFY: no
- Goal: export bytes are pinned before any STBL code moves (SPEC constraint 4, tests F5a, arch A7).
- Files: `tests/fixtures/stbl/golden-entries.json`, `golden-entries.csv`, `golden.stbl`, `golden.package`,
  `golden-mod-override.package`, `golden.xml`, `SHA256SUMS`, `.gitattributes` (new); `tests/stbl-golden.test.ts` (new).
- Steps:
  1. Entry list with Vietnamese diacritics, `{0.SimFirstName}`, `{M0.}{F0.}` branches, `\n`, a duplicate key (last
     wins), the test marker, and a digit-only key (for example `123`; `parseStblKey` reads it as hex, the converter's
     `toHexInstanceId` as decimal) in both the binary entry list and the converter CSV, so W5-02 cannot change either
     reading unnoticed. `golden-entries.csv` holds the same entries with the headers `Key,Translated Text` the
     converter detects.
  2. Build `golden.stbl`, `golden.package` and `golden-mod-override.package` once, directly from
     `golden-entries.json` with the current `lib/stbl-writer.ts` (`writeStbl`), `lib/package-writer.ts`
     (`writeStblPackage`) and `scripts/release/mod-override.ts` (`buildModOverride`); record sha256.
  3. Converter route (`POST` of `app/api/converter/convert/route.ts`, called with a plain `Request` whose `FormData`
     carries `file` and `direction`; it converts spreadsheet to STBL XML and back, not binary STBL):
     a. `excel-to-xml`: POST `golden-entries.csv`; the response body equals `golden.xml` byte for byte, and
        `X-Row-Count`, `X-Preflight-Error-Count` and `X-Preflight-Warning-Count` equal the values recorded from
        unchanged code (in the test). `golden.xml` itself is captured once from this response on unchanged code.
     b. `xml-to-excel`: POST `golden.xml`; load the returned xlsx with ExcelJS and compare the parsed (key, text) rows
        under the `Key`/`Translated Text` header with the golden entries as the route reads them (not bytes: the
        workbook carries a creation timestamp).
  4. Assert byte equality and sha256 for every binary fixture and `golden.xml`; read back the package with
     `scripts/release/package-readback.ts`.
- Verify: `STD`; run the test twice to prove determinism.
- Acceptance: fixtures committed and green on unchanged code; any later byte change fails CI.
- Rollback: `REVERT`.
- Roadmap correction (executor, at W0-05): the Files line did not stop Git from rewriting the text goldens. The
  repo has no `.gitattributes` and this PC checks out with `core.autocrlf=true`, so `golden.xml` and
  `golden-entries.csv` would come back with CRLF and fail the byte check on Windows only. Now: Files also lists
  `tests/fixtures/stbl/.gitattributes` (`* -text`, scoped to this folder). `buildModOverride` takes a mod's tables
  as well as the hub text, so `golden-entries.json` also carries a small `mod` table (English text, one mod-only key);
  the hub text is the golden STBL read back.

### W0-06 Read-only live facts, pinned baseline dump, live schema object list
- Type: ops (live DB, read-only, under `FREEZE`); Size: ~120 docs plus one fixture; Deps: W0-00; Parallel: yes with all
  Phase 0 waves; OWNER-NOTIFY: yes
- Goal: record the facts the `db-schema` waves depend on (SPEC G3, db H1, H2, L2, L3, ops F9, deadcode "not verified")
  and pin one baseline dump for the whole program.
- Files: `docs/refactor/audit/database.md` (new section "Wave-0 facts"; no other wave edits this section, except
  additions to its "FREEZE task inventory" subsection by W3-06 or by a docs PR after `FREEZE` step 2 found a new task),
  `tests/fixtures/db/live-schema-objects.json` (new).
- Steps (`FREEZE` around steps 1-5; queries in one `BEGIN READ ONLY` session; URL never printed):
  0. Before `FREEZE`: record the live compose project name (`docker compose ls -a`) and the running
     `sims4-translation-hub:local` image id for `DEPLOY`. `FREEZE` stops and starts the containers by name, so this
     wave needs neither `LIVE-COMPOSE` nor `../wt/s4hub-deploy` (the D1 owner creates that worktree in `DEPLOY` step 1).
     Also write the FREEZE task inventory into the section (`FREEZE` step 2 defines the filter): every matching
     scheduled task by name with its action, and every supervisor script under `Documents\ops` that calls the hub or
     the repo (for example the night supervisors under `Documents\ops\home-pc\sims4\`), by path. This wave's own `FREEZE` uses it.
  1. `SPACE-CHECK`; `scripts\ops\backup-db.ps1 -VerifyRestore -Purpose RefactorBase` (full): the pinned baseline
     dump. Its path and sha256 go in the section. It is kept until W10-01 merges, whatever the rotation of other dumps
     (this dump was lost; its replacement is kept by a `.pin` file, deleted after W10-01 merges: "Pinned SCRATCH for
     baselines").
  2. `drizzle.__drizzle_migrations` rows versus journal entries 0014, 0016, 0024, 0025, 0026 (expected `created_at`
     1778266488672 and 1778269517710 for 0025/0026).
  3. `pg_enum` labels of `sims_pack_type`; per-status counts; NULL `file_id` count; `pg_stat_user_indexes`; presence of
     the 3 trigram indexes from `ensure-workspace-performance.ts` and their `pg_index.indisvalid` (that script builds
     them `CONCURRENTLY`, which can leave an invalid index; an invalid one counts as missing for W4-03).
  4. Whether any persisted evaluation JSON carries `glossary_locked_missing` (decides SPEC default 8).
  5. Program baseline: SPEC step-3 queries (approved checksum) with date and commit.
  6. Catalog object list (tables, columns with types, indexes with definitions, enum labels, constraint names) into
     `live-schema-objects.json`; W0-08b compares the fresh replay against it.
- Verify: queries in a read-only transaction; dump has `.sha256`; `npx eslint .` unaffected.
- Acceptance: every "(needs a read-only check)" item in `audit/database.md` has an answer; W4-01..W4-03 can decide
  from it; the pinned dump is listed.
- Rollback: `REVERT` (docs only).
- Roadmap correction (W0-06 executor, 2026-12-14): the live stack was already fully stopped when this wave ran, so
  "the running `:local` image id" and `FREEZE` steps 3, 4 and 7 could not run as written. What it says now, for W0-06
  only: with `sims4-web` and `sims4-worker` already stopped, `FREEZE` steps 3-4 were no-ops (no consumer can take a
  job; the queue pause needs the worker container and Redis), only `sims4-db` was started for the live step, and step 7
  returned the stack to its prior state (`docker stop sims4-db`, tasks re-enabled) instead of starting web and worker.
  The shared `FREEZE` section is unchanged (a correction may not edit it); a later live step that finds the stack
  stopped needs that variant added there by an orchestrator docs PR. Step 0 records both the `:local` image id and the
  image the stopped containers were created from. Evidence: `docker ps -a`
  showed all five `sims4-*` containers exited before the wave; the container image `f2c706cfcf8f` differs from
  `:local` `f60870879a9b` (see "Wave-0 facts").

### W0-07 Migration journal test (no DB)
- Type: refactor (tests only); Size: ~100; Deps: W0-01; Parallel: yes with W0-02a/b, W0-04, W0-05; OWNER-NOTIFY: no
- Goal: catch backward `when`, orphan `.sql` files and journal entries without a file (db H1).
- Files: `scripts/test-migration-journal.ts` (new).
- Steps: parse `db/migrations/meta/_journal.json`; allow-list the 5 known backward entries and the orphan
  `0012_rename_freepack.sql` by name (W4-01 removes the orphan entry); fail on anything new.
- Verify: `STD`.
- Acceptance: green on main; a new backward entry or orphan file fails.
- Rollback: `REVERT`.

### W0-08a Test DB harness, guard and `test:db`
- Type: ops (test infra); Size: ~250; Deps: W0-01, W0-03, W0-06; Parallel: yes with W0-02a/b, W0-04, W0-05, W0-07;
  OWNER-NOTIFY: no
- Goal: DB-backed characterization tests that can only touch a throwaway `_test` database (tests F3; SPEC constraint 9).
- Files: `tests/db/harness.ts`, `tests/db/seed.ts`, `tests/db/queue-recorder.ts`, `tests/db/setup.ts`,
  `tests/db/semantic-schedule.db.test.ts`, `tests/db-harness-guard.test.ts` (new); `docker-compose.test.yml` (new, TEST
  environment); `scripts/run-tests.mjs` (`--db` mode); `package.json` (`test:db`).
- Steps:
  1. **Wiring.** Services import the singleton `db` from `@/db`, whose pool reads `DATABASE_URL` at import time. So
     `run-tests.mjs --db` first runs the guard, then spawns the child with `DATABASE_URL=<TEST_DATABASE_URL>` and
     `REDIS_URL=<TEST_REDIS_URL>` (LLM URLs still forced dead), `--test-concurrency=1`, files `tests/db/**/*.db.test.ts`.
  2. **Guard** (runs in the parent, before any import of `@/db`): refuse unless the `TEST_DATABASE_URL` DB name ends in
     `_test`, and it differs from the parent's original `DATABASE_URL` and from every URL in the `.env` and
     `.env.local` of both the cwd and the main checkout (found through `git rev-parse --path-format=absolute
     --git-common-dir`; a worktree has neither file, so comparing only the cwd would be vacuous); refuse unless
     `TEST_REDIS_URL` port is 56379 (CI or TEST compose) and differs from every Redis URL there. The check compares
     host, port and DB index, so a password in the URL (from W1-03) changes nothing. The W0-01 `.env.local` refusal
     applies in `--db` mode too. The harness repeats the DB-name check in the child after its imports. URLs are never
     printed.
  3. **Schema.** Once per run: drop and recreate the `public` and `drizzle` schemas of the test DB, apply
     `db/migrations` with the drizzle migrator.
  4. **Isolation.** Before each test: `TRUNCATE` every app table `RESTART IDENTITY CASCADE` (not the drizzle table) and
     `obliterate` every BullMQ queue on the test Redis. Rolled-back transactions are not used: service code writes
     through other pool connections and its own `db.transaction` calls.
  5. **Queue recording.** Service code really enqueues to the test Redis. `queue-recorder.ts` reads `getJobs()` of
     every queue after the act and returns sorted `{queue, name, data}` with timestamped job ids normalized
     (`semantic-sync-<id>-<ts>` becomes `semantic-sync-<id>-*`). This is how semantic-schedule calls are recorded.
  6. **Seeds:** builders with max 30 rows per test. Until W4-01 merges, seeds avoid the `extra_content` pack type.
  7. **Self-test:** a live-looking URL, a non-`_test` name, a URL equal to one in the main checkout's `.env` (run from
     a worktree) and a non-56379 Redis all refuse.
  8. **If the migrator aborts on the empty DB:** record the failing migration and error in this PR's description, do
     not hand-patch the schema, open W0-08r, and add W0-08r to this wave's Deps (W0-08r does not depend on this wave,
     so there is no cycle). This wave merges after W0-08r.
- Verify: `STD`; `docker compose -p s4hub-test -f docker-compose.test.yml up -d`, then `npm run test:db`.
- Acceptance: guard self-test green; no test outside `tests/db/` can open a DB; a recorded semantic-schedule call
  appears in a sample test.
- Rollback: `REVERT`; `docker compose -p s4hub-test -f docker-compose.test.yml down -v`.
- Roadmap correction (W0-08a executor, 2026-12-14): the Files line named the guard self-test
  `tests/db/harness-guard.test.ts`, which no command would run: `npm test` skips `tests/db/**` (W0-01) and `--db`
  collects only `*.db.test.ts`. It is now `tests/db-harness-guard.test.ts` (DB-free, run by `npm test` on every PR).
  Step 3 says "once per run", but `node --test` runs each file in its own process, so the runner runs
  `tests/db/setup.ts` (drop schemas, migrate) once before the files; the sample test of the acceptance line is
  `tests/db/semantic-schedule.db.test.ts`. The Files line now lists both. Without `TEST_DATABASE_URL`/`TEST_REDIS_URL`
  the runner uses the TEST compose values (`127.0.0.1:55432/sims4_hub_test`, `127.0.0.1:56379`); the guard applies to
  them as to any value. Step 8 did not happen: the migrator completed on the empty DB, so W0-08r is not needed. One
  fresh-versus-live difference was hit on the way, for W0-08b: `translations.source_scope_key` has
  `DEFAULT 'BASE_GAME'` on live (`tests/fixtures/db/live-schema-objects.json`) and no default after the fresh replay, so
  the seeds set it explicitly.
- Split (W0-08a executor, 2026-12-14, size rule): the wave came to about 570 changed lines, so it merges as two PRs.
  W0-08a: the guard, `--db` runner, guard self-test, TEST compose and `test:db` (steps 1-2 and 7). W0-08a2 (Deps:
  W0-08a; same Files as the `tests/db/` part above): harness, seed, queue recorder, setup and the sample test (steps
  3-6 and the sample-test acceptance line). Until W0-08a2 merges, `npm run test:db` finds no test file and exits 1.

### W0-08b Fresh-DB replay check and CI `db` job
- Type: ops (test infra); Size: ~180; Deps: W0-08a; Parallel: yes with W0-09a (different files); OWNER-NOTIFY: no
- Goal: CI proof that the migration chain builds the live schema on an empty DB (db M5; SPEC constraint 9).
- Files: `tests/db/fresh-replay.db.test.ts`, `tests/db/fresh-replay-known-gaps.json` (new); `.github/workflows/ci.yml`
  (job `db`).
- Steps:
  1. **Fresh replay check:** compare the fresh catalog with `tests/fixtures/db/live-schema-objects.json`. Differences
     that W0-06 explains (for example the `free_pack` label, the trigram indexes) go into
     `fresh-replay-known-gaps.json`, each with the wave that removes it (W4-01, W4-02, W4-03); the test ignores
     exactly those objects and fails on any other difference. Each repair wave deletes its entries.
  2. **CI `db` job:** behind the tier-2 changed-paths gate on `pull_request`, always on `push`; service
     `pgvector/pgvector:pg16` with `POSTGRES_DB: sims4_hub_test` on port 55432 (the W1-05 gate allows a `_test` DB, so
     CI needs no bypass variable); Redis started by a step `docker run -d -p 127.0.0.1:56379:6379 redis:7-alpine`
     (a step, not a service container, so W1-03 can add `--requirepass s4hub-test`; service containers cannot take a
     command); steps: `npm ci`, migrate the empty DB, `npx drizzle-kit check`, `npm run test:db`. Run
     `drizzle-kit check` once locally first: if it fails because snapshots 0030-0036 are missing, keep that step
     `continue-on-error` and note it in `fresh-replay-known-gaps.json` for W4-04.
- Verify: `STD`; `npm run test:db` on TEST; CI `db` job.
- Acceptance: CI `db` job green on head; the replay test fails when a known-gaps entry is removed locally (shown in
  the PR, not committed).
- Rollback: `REVERT`.
- Roadmap correction (W0-08b executor, 2026-12-14): step 1 expected only differences that W0-06 explains. The replay
  found 24: the 17 W0-06 explains (W4-01 enum label, W4-02 three `ensure-workspace-performance.ts` trigram indexes,
  W4-03 five absent 0006/0020 indexes and the four FK name pairs) and 7 it does not: fresh has redundant auto-named
  `*_source_id_fkey` duplicates of `fk_dict_ref_embeddings_source`/`fk_dict_ref_index_failures_source` (inline
  `REFERENCES` in 0013/0015, never dropped by 0021/0024; live has only the named FKs), so W4-03 drops them with
  `DROP CONSTRAINT IF EXISTS` (a no-op on live) and adds no FK on live; the btree indexes `idx_semantic_translation_memory_english_text`/`_vietnamese_text` are on live and in `db/schema` but
  in no migration; `source_scope_key` of `translations` and `semantic_translation_memory` has `DEFAULT 'BASE_GAME'` on
  live only; `translations.dlc_tag` has that default on fresh only (0001). They are listed with `removedBy` W4-03,
  whose goal already covers objects this check records; W4-03 decides per entry which side moves. The test compares
  extension names, not versions (versions follow the Postgres image, not the migrations). `drizzle-kit check` passes
  today (journal-order warnings only), so the CI step is blocking and no W4-04 note was needed. A `differs` gap also
  records the live and fresh values, and the test fails when either changes. The live side is a static fixture, so any
  wave whose migration adds or changes a live object (W8-02, and W4-01..W4-03 where live moves) updates
  `tests/fixtures/db/live-schema-objects.json` in the same PR to the expected post-apply catalog, shown by the `D-PROC`
  rehearsal and confirmed by the after-merge read-back; otherwise its `fresh-only` objects fail the CI `db` job.

### W0-08r Fresh-path repair (only if the fresh replay aborts)
- Type: refactor (migration tooling; no live change); Size: ~150; Deps: W0-06, W0-07 (not W0-08a/b, so no cycle);
  Parallel: no (`db/`); OWNER-NOTIFY: no
- Start: only if W0-08a step 8 happened; otherwise the D1 owner marks it `skipped: replay completed`.
- Goal: the empty-DB replay completes without editing an applied migration or its journal entry (SPEC constraint 5).
- Files: `db/migrate.ts` and `db/fresh-bootstrap.sql` (new) or a guarded addition the W0-08a record calls for.
- Steps: add a step that runs only when `drizzle.__drizzle_migrations` is empty or absent (never on live, where it has
  rows) and creates exactly what the aborting migration expected; unit test that the live-shaped case skips it.
- Verify: `STD`; the empty-DB replay completes on TEST (`docker-compose.test.yml` may not exist yet: use a throwaway
  `docker run` of `pgvector/pgvector:pg16` on 127.0.0.1:55432 with DB `sims4_hub_test`).
- Acceptance: fresh replay completes; live path provably untouched (the test plus a read of the code path).
- Rollback: `REVERT`.

### W0-09a Protection matrix: `translation.service` writers
- Type: refactor (tests only); Size: ~300 plus fixtures; Deps: W0-08a, W0-11a (and W0-08r if opened); Parallel: yes
  with W0-04, W0-05, W0-08b, W0-10; OWNER-NOTIFY: no
- Goal: the rule that protects the 167k approved rows has behavioural tests before any writer moves (tests F2, arch A3,
  db M1).
- Files: `tests/db/approved-protection.db.test.ts`, `tests/db/seed-translation-statuses.ts`,
  `tests/fixtures/approved-protection.expected.json` (new).
- Steps:
  1. Seed one row per status (`pending`, `ai_translated`, `approved`, `human_edited`).
  2. Call every live `translations` writer in `services/translation.service.ts`: `upsertIngestedTranslation`,
     `upsertProjectSourceProjection`, `applyBatchGeneratedSuggestion`, `applyGeneratedFallbackResult`,
     `applyCandidateEvaluationResult`, `markCandidateEvaluationFailure`, `markBatchTranslationFailure`,
     `overrideTranslation`. `markBatchTranslationFailure` (called from `workers/batch-translate.worker.ts`) sets
     `status: 'needs_review'` filtered only by `translations.id`, with no protected-status guard: record today's outcome
     for the approved and human_edited seeds as it is (expected: overwritten unless the caller pre-filters; the worker
     call path is recorded too), mark that case in the expected JSON as the W1-07 target, and exclude it from the
     "keeps bytes" assertion of step 3 until W1-07 flips it. The dead writers
     (`upsertLot51EnglishProjection`, `applyEvaluationResult`, `insertFallbackTranslation`) are gone after W0-11a and
     are not part of the matrix.
  3. Assert approved and human_edited keep `vietnamese_text`, `status`, `last_edited_by`, `last_edited_at` byte for
     byte; record every other outcome (rows, `translation_versions`, audit rows, recorded queue jobs from W0-08a step 5)
     in the expected JSON from the current code.
- Verify: `STD` including `npm run test:db`.
- Acceptance: matrix green on unchanged code; expected JSON committed; any later diff to it is a review item. Every
  function in `services/translation.service.ts` that runs `.insert`, `.update` or `.delete` on `translations` is
  either in the matrix or named in the PR as dead (a grep table in the PR body proves it).
- Rollback: `REVERT`.
- Roadmap correction (W0-09a executor, 2026-12-14): step 3's "keeps bytes" rule cannot hold for `overrideTranslation`:
  it is the explicit admin override behind the deprecated `POST /api/translations/override` and sets the requested
  `status` and `vietnamese_text` by design (the matrix records approved and human_edited demoted to `needs_review`
  with new text, no `translation_versions` row, `last_edited_*` untouched, and a `semantic-remove` job for the approved
  row). It is excluded from that assertion like `markBatchTranslationFailure`, with its reason in the test's
  `KEEPS_BYTES_EXEMPT` map; every other outcome is still recorded. The fixture records the worker call path of
  `markBatchTranslationFailure` as `batchSelectionStatuses` (what `listTranslationsForBatchTranslation` returns for the
  seeded ids before the write: all four statuses, no status filter). This exemption touches data safety: the override
  loses the approved text for good (no `translation_versions` row, `audit_log` without the previous text) on a live
  admin route, so it was posted for orchestrator review in #98 with a proposed H-track follow-up `W1-09` (delete the
  deprecated route early, or guard protected rows and write a version row; Deps W0-09a, merged before D1).

### W0-09b Protection matrix: workspace and suggestion approval, `migrate-imports`
- Type: refactor (tests only); Size: ~280 plus fixtures; Deps: W0-09a, W0-11b; Parallel: yes with W0-10; OWNER-NOTIFY: no
- Files: `tests/db/approved-protection-approval.db.test.ts`, `tests/fixtures/approved-protection-approval.expected.json` (new).
- Steps: same seeds; call `approveWorkspaceString`, `unapproveWorkspaceString`, `bulkApproveTranslations`,
  `revertBulkApproval`, `bulkUnapproveTranslations` and suggestion approval, including the
  `alreadyApproved && !forceApprove` refusal; add the `migrate-imports` route behaviour as it is (guards only
  `approved`), marked as the W8-05 target. Same assertions and recording as W0-09a.
- Verify / Acceptance / Rollback: as W0-09a.
- Roadmap correction (W0-09b executor, 2026-12-16): the W0-09a "keeps bytes" rule cannot hold for a writer whose
  purpose is to change the status of the row it is called on (approve, unapprove, bulk approve and unapprove, bulk
  undo). For those rows the test holds `vietnamese_text` byte for byte and records the status and `last_edited_*`
  change; a protected row a writer skips or refuses keeps all four columns. Suggestion approval
  (`approveTranslationSuggestion`, and `finalizeWorkspaceOptionEvaluations` auto-approve with and without
  `forceApprove`) replaces the text by design and is recorded only. Each exception is in `PROTECTED_ROW_RULES` with its
  reason, and in the fixture. Found on the way: (1) the `alreadyApproved && !forceApprove` refusal checks only
  `approved`, so strict auto-approve replaces a `human_edited` row's text with the recommended option (its version row
  holds only the new text; `workers/evaluation.worker.ts` does not filter statuses before it); posted in #98 as a
  proposed H-track follow-up, shaped like W1-07. (2) `migrate-imports` skips only `approved`, but its repair UPDATE
  passes a JS `Date` in a raw `sql` template, which reaches Postgres as `Date.toString()` and is rejected in every time
  zone, so the route answers 500 and rolls back whenever a row needs repair. The matrix records that and holds the
  `human_edited` row to all four columns, so fixing that bug without the W8-05 guard fails this test. (3) The runner
  sets `SKIP_ENV_VALIDATION=1`, so `env.AUTO_APPROVE_MIN_SCORE_PERCENT` has no schema default in tests and strict
  auto-approve could never approve; the test pins the default (95). The fixture regenerates with
  `UPDATE_APPROVED_PROTECTION_APPROVAL_FIXTURE=1`, separate from the W0-09a variable.

### W0-09c Protection matrix: remaining workspace and suggestion writers
- Type: refactor (tests only); Size: ~380 plus fixtures (if over budget, split along the file boundary into W0-09c1 and
  W0-09c2, both before D1); Deps: W0-09b; Parallel: yes with W0-10, W0-12, W0-13a/b; OWNER-NOTIFY: no
- Goal: SPEC constraint 2: every writer of `translations`, `translation_versions`, `translation_suggestions` or
  `semantic_translation_memory` that a later wave moves (W7-03, W7-05) or edits (W5-03) has a DB characterization first.
- Files: `tests/db/approved-protection-writers.db.test.ts`, `tests/fixtures/approved-protection-writers.expected.json`
  (new).
- Steps: same seeds as W0-09a, plus one suggestion and one version row per seeded translation. Call, from
  `services/workspace.service.ts`: `ensureWorkspaceTargetForRowId` (insert and update paths), `autosaveWorkspaceString`
  (the human-edit path: `translations` update plus `translation_versions` insert), `deleteWorkspaceString`; from
  `services/translation-suggestions.service.ts`: `deleteTranslationHistory`, `recordWorkspaceOptionEvaluationScore`,
  `clearWorkspaceOptionEvaluationScore`, `clearWorkspaceEvaluationScores`, `finalizeWorkspaceOptionEvaluations`,
  `createTranslationSuggestion`, `createProcessingAiSuggestion`, `completeProcessingAiSuggestion`,
  `failProcessingAiSuggestion`, `updateTranslationSuggestion`, `deleteTranslationSuggestion`. Same assertions and
  recording as W0-09a. A writer that changes an approved or human_edited row without a guard is recorded as it is and
  listed in the PR body; each such case becomes an H-track follow-up row in Phase 1 (next free `W1-0x` id, posted in
  the tracking issue at once, Deps this wave, shaped like W1-07, merged before D1), never a fix in this PR. A live
  path that can demote or overwrite approved rows does not wait for Phase 8.
- Verify: `STD` including `npm run test:db`.
- Acceptance: matrix green on unchanged code; a grep of `.insert(`, `.update(`, `.delete(` on the four tables in both
  files is fully covered by W0-09a, W0-09b, W0-09c or W1-06 (table in the PR body).
- Rollback: `REVERT`.
- Roadmap correction (W0-09c executor, 2026-12-16): two protected-row exemptions are in `PROTECTED_ROW_RULES` with their
  reasons. (1) `deleteWorkspaceString` deletes approved and human_edited rows with their version and suggestion rows;
  posted in #98 as the proposed H-track follow-up `W1-11` (refuse protected rows) and kept as a fixture `targets` entry.
  (2) `autosaveWorkspaceString` overwrites the text of an approved row (status stays `approved`, no re-review) as the
  explicit human edit it is, but its new version row holds only the new text: the previous approved text survives only
  if an earlier version row holds it, which is not the case for rows written without one (`overrideTranslation`, see
  W0-09a). Posted in #98 as the proposed follow-up `W1-12` (write a version row for the previous text when none holds
  it). Also noted there, without a row: `deleteTranslationHistory` deletes any version row with no status check, which
  can remove the only copy of an approved row's previous text. The test pins `AUTO_APPROVE_MIN_SCORE_PERCENT` to the
  schema default (95), as W0-09b does, so `finalizeWorkspaceOptionEvaluations` records the live recommend path. The
  `onConflictDoUpdate` branch of the `ensureWorkspaceTargetForRowId` insert is reachable only by a race between its
  existence check and the insert and is not characterized.

### W0-09d Untouched-writers list and CI check
- Type: refactor (tests and CI only); Size: ~150; Deps: W0-09c; Parallel: yes with W0-10, W0-12, W0-13a/b;
  OWNER-NOTIFY: no
- Goal: SPEC constraint 2 as revised: every writer of the four tables is either characterized before a wave moves or
  edits it, or listed as untouched with a reason, and the list is enforced.
- Files: `tests/architecture/untouched-writers.json`, `scripts/check-untouched-writers.mjs`,
  `tests/architecture/untouched-writers.test.ts` (new); `.github/workflows/ci.yml` (one `pull_request` step).
- Steps:
  1. Repo-wide grep (`services/`, `app/`, `workers/`, `lib/`, `scripts/`, including `tx.` forms) of `.insert(`,
     `.update(`, `.delete(` on `translations`, `translationVersions`, `translationSuggestions`,
     `semanticTranslationMemory`. Every hit outside the W0-09a-c matrix and W1-06 goes into the JSON as
     `{file, symbol, tables, reason, characterizedBy: null}`. Known today: `services/project.service.ts`
     (mod-project delete), `services/semantic-memory.service.ts`, `services/dlc-context.service.ts`,
     `services/project-source.service.ts`, `services/dictionary.service.ts` (all three tables; not split, SPEC
     non-goal), `app/api/dictionary/strings/route.ts` (W3-10 characterizes it and sets `characterizedBy`),
     `app/api/debug/seed/route.ts` (deleted by W8-07), `scripts/ops/reevaluate-fallback-scores.ts`, and
     `scripts/qa/check-glossary-violations.ts` only while it exists (W1-08 deletes it and drops its entry; if W1-08
     merged first, it is not listed).
  2. `check-untouched-writers.mjs` reads `git diff --numstat origin/main...HEAD`: it fails when the PR adds lines to a
     listed file whose entry has `characterizedBy: null`. A PR that only deletes lines in such a file passes (dead-code
     waves such as W6-10b and W8-07). A wave that must edit a listed file needs a DB characterization merged in an
     earlier PR (SPEC constraint 7): `characterizedBy` names that test's path, and the check requires the path to
     exist at `git merge-base origin/main HEAD` (`git cat-file -e <base>:<path>`), not only at the PR head, so a test
     added in the same PR as the edit fails the check. A tests-only PR may set `characterizedBy` for a test it adds,
     because it adds no lines to the listed file.
  3. The test asserts the grep result equals the matrix list plus the JSON (a new writer anywhere fails until it is
     characterized or listed).
- Verify: `STD`; the check fails on a local commit that adds a line to a listed file, and on one that adds the line and
  the `characterizedBy` test together (both shown in the PR, not committed).
- Acceptance: list committed with a reason per entry; CI step blocking on `pull_request`.
- Rollback: `REVERT`.
- Roadmap correction (W0-09d executor, 2026-12-16): (1) The scan works per writer: `file#symbol`, the outermost named
  function around each `.insert(`/`.update(`/`.delete(` call (TypeScript AST, so multi-line and `tx.` forms count). The
  matrix list lives in the test as a `file#symbol` -> matrix test map; the two W1-06 writers point at
  `tests/db/bulk-delete.db.test.ts`, whose "names its writers" check applies once W1-06 merges that file. (2) A file
  is blocked while any of its entries has `characterizedBy: null`. (3) Not in the "known today" list:
  `scripts/qa/check-glossary-violations.ts` is gone (W1-08 merged first); `scripts/ops/seed-scratch-project.ts` (W0-13b)
  writes `translations` and is listed with `characterizedBy: tests/mcp-route-shapes.test.ts` (its `_scratch`-only
  refusal), so W3-09 can extend it. (4) The CI step runs in the `changes` job (full history, every PR, no `npm ci`) as
  `--base HEAD^1`: HEAD is the PR merge commit, so its first parent is the base and the diff equals
  `origin/main...HEAD`; run locally, the script defaults to `git merge-base origin/main HEAD`. Trade-off: when the
  step fails, `checks` and `db` are skipped, so the PR gets no code signal until the list issue is fixed (the merge
  stays blocked either way); a separate job would cost another runner start on every PR. (5) Review fixes: the
  script reads the list at the merge base (a base entry applies with its base `characterizedBy` even when the PR edits
  or drops it; entries the PR adds apply with their head value), and a set `characterizedBy` must name the writer's
  module path at the base. (6) Accepted risk: a deletion-only change to a listed file passes, as step 2 intends for
  dead-code waves, so a PR that only deletes a guard line inside an uncharacterized writer is not blocked by CI;
  the reviewer of such a PR checks that no deleted line sits inside a listed writer.

### W0-10 Node 24 everywhere
- Type: ops; Size: ~40 plus lockfile; Deps: W0-01, W0-03, W0-12; Parallel: yes with W0-04..W0-09c (`ci.yml`: one
  line); OWNER-NOTIFY: no
- Goal: the same runtime locally, in CI and in Docker (stack S1, ADR 0001: first stack change, own PR).
- Files: `Dockerfile`, `.github/workflows/ci.yml` (`node-version: 24`), `package.json` (`engines` `>=24 <25`,
  `@types/node` 24), `package-lock.json`, and the same `engines` and `@types/node` 24 in
  `mcp/sims4-hub-mcp-server/package.json` (today `@types/node ^20`, no `engines`) with its lockfile.
- Steps: bump; `npm ci --legacy-peer-deps` clean; smoke on SCRATCH: `scratch-stack.ps1 build` from this worktree,
  `restore`, `up`; open `/`, `/workspace`, call one read API, check the worker started and its queues connected; `down`.
- Verify: `STD`; SCRATCH smoke output pasted in the PR.
- Acceptance: CI green on Node 24; image builds; smoke passes on SCRATCH; no live deploy in this wave (D1 ships it).
- Rollback: `REVERT`.

### W0-11a Delete the three dead `translations` writers
- Type: refactor (dead code); Size: ~-310; Deps: W0-02b, W0-03; Parallel: yes with W0-04..W0-08b; OWNER-NOTIFY: no
- Goal: deadcode F7 first step: no stale writer to the live table remains to be called by mistake, and the matrix
  never has to pin dead code.
- Files: `services/translation.service.ts` (`upsertLot51EnglishProjection`, `applyEvaluationResult`,
  `insertFallbackTranslation`, and helpers only they use), tests whose only target is that code.
- Steps: repo-wide word search for each name (code, tests, MCP, scripts, docs) proves no caller; delete; list removed
  text asserts in the PR (shared rule exception); lower the ratchet baseline.
- Verify: `STD`; `git grep -nw` of each name returns only audit docs and this roadmap.
- Acceptance: the three functions are gone; typecheck and all tests green.
- Rollback: `REVERT`.

### W0-11b Delete dead `recordSuggestionEvaluationScore`
- Type: refactor (dead code); Size: ~-120; Deps: W0-02b, W0-03; Parallel: yes with W0-11a; OWNER-NOTIFY: no
- Files: `services/translation-suggestions.service.ts` (`recordSuggestionEvaluationScore` and helpers only it uses).
- Steps / Verify / Acceptance / Rollback: as W0-11a.
- Roadmap correction (W0-11b): the Verify grep also matches `docs/refactor/SPEC.md` (the stage-0 row of "Wave
  order" names the function). It now reads: `git grep -nw recordSuggestionEvaluationScore` returns only
  `docs/refactor/audit/*`, `docs/refactor/SPEC.md` and this roadmap. Evidence: the grep after the delete lists
  ROADMAP.md, SPEC.md, audit/deadcode-deps.md and audit/hotspots.md only. No text assert targeted the function, so
  none was removed and `tests/text-assert-baseline.json` is unchanged.

### W0-12 SCRATCH stack and DB-rollback rehearsal
- Type: ops; Size: ~320; Deps: W0-06; Parallel: yes with all Phase 0 waves except W1-02/W1-03 (`.env.example`);
  OWNER-NOTIFY: no
- Goal: a non-live runtime for every smoke, capture and E2E step (SPEC constraint 2), and a rehearsed `DB-ROLLBACK`.
- Files: `docker-compose.scratch.yml`, `scripts/ops/scratch-stack.ps1`, `docs/ops/scratch-stack.md` (new);
  `.gitignore` (`.env.scratch`).
- Steps:
  1. Compose file and script exactly as in "Environments" (standalone services, no `container_name`, loopback ports
     55433/56380/3100, image `:scratch`, DB `sims4_hub_scratch`, dead LLM URLs). `init` writes `.env.scratch` from
     `.env.example` with generated scratch secrets; `restore [-Dump <path>] [-NoMigrate]` works exactly as in
     "Environments": full-series dumps only, restore with cmd redirection into the scratch DB container, then
     `npm run db:migrate` from the calling worktree unless `-NoMigrate`. Before restoring, it checks that D: has at
     least twice the dump size free.
  2. Guard test: `scratch-stack.ps1 guard` refuses a live port (3000, 5433, 6379 or 16379), a `:local` image tag, a
     non-`_scratch` DB, a URL from the main checkout's `.env` when run from a worktree, and a slim dump (by purpose suffix and by a `.slim-fixups.sql` sibling) (Pester or a scripted
     self-test mode, like `backup-db.ps1 -SelfTest`).
  3. Rehearse `DB-ROLLBACK` once on SCRATCH: rename `sims4_hub_scratch` to `..._failed_<stamp>_scratch`, create,
     restore, compare SPEC step-3 queries with the dump baseline. Paste the timings.
  4. While SCRATCH is up, confirm `docker ps` still shows the live containers unchanged (names, ports, start times).
- Verify: `STD`; the rehearsal output and the before/after `docker ps` in the PR.
- Acceptance: SCRATCH comes up from a worktree without touching live containers; guard refusals proven (slim dump
  included); default `restore` picks a full-series dump even when a newer `DbBackupSlim` dump exists; rollback
  rehearsal timed and checksums equal.
- Rollback: `REVERT`; `scratch-stack.ps1 down`.

### W0-13a MCP `tools/list` contract snapshot
- Type: refactor (tests only); Size: ~150 plus fixtures; Deps: W0-03; Parallel: yes; OWNER-NOTIFY: no
- Goal: SPEC constraint 3 gets a check: the 45 tool names and input schemas (with defaults) cannot change silently.
- Files: `mcp/sims4-hub-mcp-server/tests/tools-list.test.ts`, `tests/fixtures/tools-list.default.json`,
  `tests/fixtures/tools-list.writes.json` (new, under the MCP package), MCP `package.json` (`test` script),
  `.github/workflows/ci.yml` (MCP test step).
- Steps: start `src/index.ts` over stdio with the SDK client (`StdioClientTransport`), hub URL forced to
  `http://127.0.0.1:1`, password from env only; call `listTools` with `SIMS4_MCP_ENABLE_WRITES` unset and `=1`; write
  name, description, `inputSchema` JSON per tool, sorted.
- Verify: `STD`; the test fails when one schema default is edited locally (shown in the PR, not committed).
- Acceptance: 45 tools in each snapshot; CI runs it.
- Rollback: `REVERT`.
- Roadmap correction (executor, 2026-12-14): the snapshots hold each tool's whole `tools/list` entry (`name`,
  `title`, `description`, `inputSchema`, `outputSchema` where set, `annotations`, `execution`), not only name,
  description and input schema, so the output schemas of SPEC constraint 3 are pinned too. The two snapshots are
  identical today: `src/index.ts` registers all 45 tools unconditionally and `SIMS4_MCP_ENABLE_WRITES` only gates
  calls (`runWriteApiTool`), so the writes snapshot guards against a future change that gates registration.
  The wave also adds `mcp/sims4-hub-mcp-server/tsconfig.test.json` (extends the package tsconfig, includes `tests/`)
  and runs it in the CI MCP typecheck step and in `STD`, because no other tsconfig covers the MCP tests.

### W0-13b MCP route response-shape fixtures
- Type: refactor (tests only); Size: ~280 plus fixtures; Deps: W0-12, W0-13a; Parallel: yes; OWNER-NOTIFY: no
- Goal: the output shapes of the routes the MCP client calls are pinned before W7 moves their services.
- Files: `scripts/ops/capture-mcp-route-shapes.ts`, `scripts/ops/seed-scratch-project.ts` (new: the program's only
  scratch seeder; refuses any DB not ending in `_scratch`), `tests/fixtures/mcp/route-shapes.json` (new).
- Steps: collect the routes from the `client.get|post|put|patch|delete(...)` calls in
  `mcp/sims4-hub-mcp-server/src/index.ts` (53 calls today: 27 get, 22 post, 2 patch, 2 delete; the two `patch` calls,
  `/api/glossary/:id` and `/api/workspace/suggestions/:id`, reach writers W7-05 moves); template paths normalized,
  `${id}` becomes `:id`; do not use `src/http-client.ts`, which holds no `/api/` path. Fixtures are keyed by
  `<METHOD> <path>`. A `--list` mode prints the distinct (method, path) pairs and, with `--count-calls`, the number of
  calls. On SCRATCH pinned as in "Pinned SCRATCH for baselines" (the W0-06 `RefactorBase` dump, which this wave's Deps
  guarantee exists), seed with `seed-scratch-project.ts`, then call each route with the arguments its tool uses
  (read routes first, write and destructive routes last, against the seeded project); reduce each JSON body to a shape
  (keys, value types, first array element's shape; ids and timestamps dropped) plus the status code; `--check` mode
  diffs against the fixture. The capture runs as in "HTTP captures and ops runs against SCRATCH": `--base-url
  http://127.0.0.1:3100` is required and any other base is refused before the first request; credentials come only
  from `.env.scratch`; a `--self-test` mode proves a base on port 3000 (and a missing `--base-url`) is refused without
  sending a request.
- Verify: `STD`; `--self-test` output; capture twice on two fresh restores of the pinned dump, identical; `--list --count-calls` equals
  `git grep -hoE "client\.(get|post|put|patch|delete)\(" mcp/sims4-hub-mcp-server/src/index.ts | wc -l`, and a
  hand-checked table of distinct (method, path) pairs in the PR body.
- Acceptance: a test asserts that the key set of `route-shapes.json` equals the distinct (method, path) pairs from
  `--list` (a new call, or an existing path with a new method, fails without a fixture), and that `--count-calls`
  (53 today) equals the number of `client.<identifier>(` calls in `src/index.ts` (54 today) minus the calls whose
  method is in an explicit non-HTTP allowlist in the test (today only `runtimeInfo`, a local method in
  `src/http-client.ts` that sends no request). The HTTP method set is read from the methods `src/http-client.ts`
  defines (`get`, `post`, `patch`, `delete`, and `put` if added); a `client.<m>(` call whose method is in neither set
  fails, instead of being skipped. Green on unchanged code; `MCP-CHECK` usable.
- Rollback: `REVERT`.
- Roadmap correction (executor, 2026-12-14): the 53 calls are 44 distinct (method, path) pairs (18 GET, 22 POST,
  2 PATCH, 2 DELETE); every template expression becomes `:id`. The acceptance test is `tests/mcp-route-shapes.test.ts`
  (new), reading the MCP sources through two new `tests/_lib/module-source.ts` keys. The seeder creates a `mod`
  project with one `mod_file` file and six `translations` rows: a vanilla pack file lists the restored game sources,
  where seeded rows never show. A shape replaces every value by its type; object keys that are ids, uuids or dates
  collapse to `<data-key>`. Besides the LLM-backed routes, these fixtures pin an error shape: `POST
  /api/ai/rag-traces/prune` (403, the SCRATCH web does not set `SIMS4_MCP_ENABLE_WRITES`), `GET /api/ops/jobs/:id`
  and its `cancel`/`retry` (404 on a missing job id, because a real job's state races the worker), and the
  reindex start `POST /api/dictionary/reference-reindex` and `runs/:id/resume` (412, the embedding preflight). An
  empty array pins no item shape: `GET /api/workspace/strings/:id/suggestions` is captured on the `read` row, which
  has no options, so the `listWorkspaceOptions` item shape is not pinned (the create response's `suggestion` is);
  W7-05 compares that item shape by hand before and after its move. `runs/:id/stop` and the failure `clear`/`retry`/`reset`
  calls use a run or source id that matches nothing, so they change no restored row. `restore` keeps the scratch Redis volume, so `MCP-CHECK` runs on
  a fresh stack: `down`, `restore -Dump <RefactorBase>`, `up`, `seed-scratch-project.ts`, then `--check`.
  Process state also feeds some shapes (`GET /api/ai/rag-health` fills its per-source cache stats after earlier
  calls). The wave split by the size rule: W0-13b1 (#124) adds the two tools, W0-13b2 the fixture, the test and this
  note.

## Phase 1: urgent hardening and gates

Small, independent changes that close the paths able to wipe or leak the approved data. Exit: security H1, H2 and H3
and ops F4 are closed; db H4 is closed for the wipe path (archive and token follow in W8-03a/b); `compose up` can no
longer migrate by side effect. db H1 and H2 close in Phase 4.

### W1-01 Delete `reset-vietnamese-targets.ts`
- Type: security-fix; Size: ~-200; Deps: W0-03; Parallel: yes with W1-02, W1-04, W1-05; OWNER-NOTIFY: no
- Goal: remove the one command that deletes every Vietnamese row (ops F4, deadcode F1, SPEC default 6).
- Files: `scripts/reset-vietnamese-targets.ts`, its `package.json` script, any docs or `Dockerfile` reference.
- Steps: grep every reference (scripts, docs, scheduled tasks under `Documents\ops`); delete; git history keeps it.
- Verify: `STD`; `git grep reset-vietnamese-targets` returns only this roadmap, SPEC and audit docs.
- Acceptance: file gone from repo and image.
- Rollback: `REVERT`.
- Roadmap correction (executor, 2026-12-14): the grep also matches `SPEC.md` (G8 acceptance line) and
  `AUDIT-SUMMARY.md`, which describe the deletion; the Verify line now reads "this roadmap, SPEC and audit docs".
  No `package.json` script, `Dockerfile` line or `Documents\ops` task referred to the file; the image drops it through
  the `COPY /app/scripts` line. Actual size is -70 lines, not ~-200.

### W1-02 Safe defaults in tracked `docker-compose.yml`
- Type: security-fix; Size: ~60; Deps: W0-00; Parallel: yes with W1-01, W1-04, W1-05; OWNER-NOTIFY: no
- Goal: a fresh clone no longer exposes Postgres, Redis or a default admin password (security H1, ops F8, SPEC default
  11), and no `compose up` can run the migrator by side effect (SPEC constraint 5).
- Files: `docker-compose.yml`, `.env.example`, `docs/` deploy notes.
- Steps: bind published ports to `127.0.0.1`; put the tunnel service behind a profile;
  `ADMIN_PASSWORD: ${ADMIN_PASSWORD:?}`; put `init-db` behind `profiles: [setup]` and remove `init-db` from the
  `depends_on` of `web` and `worker` (a fresh install runs `docker compose --profile setup run --rm init-db` once,
  documented in the deploy notes); keep the untracked override working: diff `LIVE-COMPOSE config` (read-only) with the
  main and the branch compose file.
- Verify: `STD`; the config diff shows only the intended keys (ports, tunnel profile, admin password, init-db profile
  and the two removed `depends_on` entries).
- Acceptance: tracked compose has no `0.0.0.0` port, no default password, and no service that depends on `init-db`;
  resolved live config unchanged except those keys. `DEPLOY` keeps `--no-deps` anyway (belt and braces).
- Rollback: `REVERT`.

### W1-03 Redis password for every consumer
- Type: security-fix; Size: ~120; Deps: W1-02, W0-12, W0-08b; Parallel: yes with W1-01 (not W1-04: both edit
  `lib/queue.ts`); OWNER-NOTIFY: yes (live step runs in D1)
- Goal: close the forged-job path (security H1, H2, SPEC default 12).
- Files: `docker-compose.yml` (redis `--requirepass ${REDIS_PASSWORD:?}`; the hard-coded `REDIS_URL` entries of `web`
  and `worker` become `redis://:${REDIS_PASSWORD}@redis:6379`, because compose `environment:` overrides `.env`),
  `docker-compose.scratch.yml`, `docker-compose.test.yml` (redis `--requirepass s4hub-test`), the CI `db` job's Redis
  step (`--requirepass s4hub-test`, `TEST_REDIS_URL=redis://:s4hub-test@127.0.0.1:56379`), every `REDIS_URL` default
  and consumer (`getRedisConnection` in `lib/queue.ts`, workers, scripts, MCP if any), `.env.example`, env schema.
  The redis `healthcheck` in `docker-compose.yml`, `docker-compose.scratch.yml` and `docker-compose.test.yml`: today
  `redis-cli ping` without auth, which fails (NOAUTH) once `--requirepass` is set, and `web`/`worker` wait on
  `condition: service_healthy`, so the next plain `compose up` (SCRATCH, TEST, a fresh install) would hang. New test:
  `["CMD-SHELL", "REDISCLI_AUTH=\"$$REDIS_PASSWORD\" redis-cli ping | grep -q PONG"]`, with `REDIS_PASSWORD` passed
  to the redis service's `environment:` (`s4hub-test` in the test file).
- Steps:
  1. Inventory consumers: `git grep -n REDIS_URL`, scheduled tasks, and tailnet clients of `tailscale serve --tcp`
     (`tailscale serve status`; each client that reads Redis through it, or "none"); list in the PR. The TEST and CI
     password is fixed and non-secret (throwaway loopback Redis); the W0-08a guard still checks port 56379 and passes
     unchanged; `npm run test:db` green with the password proves `getRedisConnection` sends it.
  2. Verify on SCRATCH only: Redis with a password; `docker inspect` health of the scratch redis is `healthy`; from the
     web and worker containers a one-line Node probe does AUTH plus `PING`, reads `getJobCounts()` of every real queue,
     and adds and completes a no-op job on the probe queue `s4hub-probe` (then obliterates it); unauthenticated
     `redis-cli -p 56380 PING` returns `NOAUTH`.
  3. Live (in D1, under `FREEZE`), in this order:
     a. Before the restart confirm every queue is empty, or that AOF or RDB persistence is on (`CONFIG GET
        appendonly`, `CONFIG GET save`).
     b. At `DEPLOY` step 3, before `DEPLOY` step 4 runs `LIVE-COMPOSE config` on the new compose (whose
        `${REDIS_PASSWORD:?}` would abort it): add the generated `REDIS_PASSWORD` key to the live `.env` (never
        printed). Only the new compose reads it; the running redis and the old `.env` `REDIS_URL` are unaffected. Do
        not change `REDIS_URL` yet: Redis 7 rejects `AUTH` while no password is set, so host scripts would break before
        the recreate.
     c. `LIVE-COMPOSE up -d --no-deps --no-build --force-recreate redis`. Right after it, rewrite the live `.env`
        `REDIS_URL` (read by host scripts and ops CLIs through `getRedisConnection`; compose `environment:` overrides
        it for web and worker) to the same host and port with the password, `redis://:<pw>@127.0.0.1:16379` (never
        printed). Re-apply `FREEZE` step 3's `pause()` to every queue (with the password) if the recreate lost the
        pause state (no persistence), before the worker starts.
     d. `LIVE-COMPOSE up -d --no-deps --no-build web worker`; repeat the step-2 probes (no Postgres access, no real
        queue job); add a host probe: from the main checkout, a one-line `npx tsx` probe that loads `.env` and calls
        `getRedisConnection()` then `PING` returns `PONG` (proves the rewritten `REDIS_URL`); unauthenticated
        `redis-cli -h 127.0.0.1 -p 16379 PING` from the host returns `NOAUTH` (connection refused is a failed probe,
        not a pass); `docker inspect --format '{{.State.Health.Status}}' sims4-redis` is `healthy`.
     e. In the same live step (SPEC default 12), update every tailnet consumer from step 1 with the password and probe
        it (AUTH plus `PING`), or record "no tailnet consumer" in the OWNER-NOTIFY "after" message.
- Verify: `STD` with `test:db` (TEST compose recreated with the password, its redis `healthy`); CI `db` job green;
  SCRATCH probe output in the PR.
- Acceptance: unauthenticated Redis access refused on SCRATCH, TEST and CI; every queue reachable with the password;
  the redis healthcheck reports `healthy` in all three compose files.
- Rollback: `REVERT`, remove `REDIS_PASSWORD` from `.env` and restore its previous `REDIS_URL` value (saved, unprinted,
  before step 3c), recreate redis, web, worker with the same `--no-deps` commands.
- Roadmap correction (executor, 2026-12-14): every Redis consumer goes through `getRedisConnection` (ioredis reads the
  password from the URL), so no consumer code, `lib/env.ts` default or MCP file changes; the password-less defaults now
  fail with `NOAUTH`. SCRATCH reads its own `SCRATCH_REDIS_PASSWORD` (written by `scratch-stack.ps1 init`; an older
  `.env.scratch` needs `down`, which skips the guard for such a file, then `init -Force`). The step-2 and step-3d probes are one committed script,
  `scripts/ops/redis-auth-probe.ts` (run with `docker exec <container> npx tsx scripts/ops/redis-auth-probe.ts`, or on
  the host): PING, `getJobCounts()` of the 7 real queues, one no-op job on `s4hub-probe` then `obliterate`, and
  `NOAUTH` for the same URL without the password. CI also checks `NOAUTH` on its TEST Redis.

### W1-04 Remove `baseUrl` from `workspace-bulk-ai` job data
- Type: security-fix; Size: ~60; Deps: W0-01; Parallel: yes with W1-01, W1-02, W1-05 (not W1-03: `lib/queue.ts`);
  OWNER-NOTIFY: no
- Goal: the worker never sends Basic credentials to a URL taken from job data (security H2).
- Files: the route that enqueues `workspace-bulk-ai`, `workers/workspace-bulk-ai.worker.ts`, `WorkspaceBulkAiJobData`
  in `lib/queue.ts`, a new test.
- Steps: stop writing `baseUrl`; the worker reads `SIMS4_HUB_URL` only and ignores a `baseUrl` field in jobs already
  queued; test with a fake job carrying a hostile `baseUrl`.
- Verify: `STD`.
- Acceptance: the test proves the hostile URL is never fetched; queue name and other payload fields unchanged.
- Rollback: `REVERT`.

### W1-05 Migrate gate and `db:push` removal
- Type: behavior-change (ops tooling); Size: ~200; Deps: W0-07, W0-08b; Parallel: yes with W1-01..W1-04; OWNER-NOTIFY: no
- Goal: no migration reaches the live DB without a fresh verified dump (db H3, M6, ops F9), while TEST, CI and SCRATCH
  rehearsals still migrate freely.
- Files: `db/migrate.ts`, `db/migrate-gate.ts` (new: a pure decision function), `package.json` (remove `db:push`),
  `tests/migrate-gate.test.ts` (new), `tests/fixtures/db/journal-copy.json` (copy of the real journal).
- Steps:
  1. **Pending list, by the migrator's own rule.** A journal entry is pending when its `when` (folderMillis) is greater
     than the newest `created_at` in `drizzle.__drizzle_migrations` (all entries when the table is absent or empty).
     No hash or name set difference: the 5 backward entries (0014, 0016, 0024, 0025, 0026; journal max 0036 at
     1779458400000) must show exactly as the migrator treats them. Print the list; exit 0 when it is empty.
  2. **Allowed without a dump**, in this order: the target DB name (parsed from `DATABASE_URL`, never printed in full)
     ends in `_scratch` or `_test`; or `drizzle.__drizzle_migrations` is absent or empty (a fresh DB has nothing to
     protect). No environment variable bypasses the gate (`MIGRATE_WITHOUT_BACKUP` is not added); CI and TEST pass
     because their DB is `sims4_hub_test`.
  3. **Otherwise** require a full-series dump (`PreMigration` or `PreDeploy` purpose, no `Slim` suffix, `.sha256`
     present) newer than 24 h in `MIGRATE_BACKUP_DIR` (default `D:\dev-cold`); else exit 1 with "apply migrations
     through D-PROC from the host".
  4. **Inside a container** (`init-db` run by hand with `--profile setup`): `D:\dev-cold` is not mounted, so with any
     pending migration on a non-fresh, non-`_scratch`/`_test` DB the gate exits 1 with the same message. After W1-02
     no service depends on `init-db`, and `DEPLOY` uses `--no-deps`, so this refusal never keeps `web` or `worker`
     from starting. Live migrations run only from the host in `D-PROC` step 5.
- Verify: `STD`; unit tests of the decision function: pending computed over the journal copy with `created_at` sets
  taken from W0-06 (0 pending on the live-shaped set, the right tail on a shorter set, the 5 backward entries never
  reported pending on the live-shaped set); `_scratch`/`_test` names allowed; fresh DB allowed; live name with no dump,
  a stale dump, a slim dump, or a dump without `.sha256` refused; fresh full dump allowed. On TEST: `db:migrate` on the
  migrated DB prints an empty list and exits 0; CI `db` job still replays.
- Acceptance: the gate behaves as above in unit tests, on TEST and in CI; nothing is run against live in this wave.
- Rollback: `REVERT`.

### W1-06 Bulk delete: unscoped branch throws, `scope: "all"` keeps protected rows
- Type: security-fix; Size: ~260; Deps: W0-04, W0-09b; Parallel: yes with W1-01..W1-05; OWNER-NOTIFY: yes (notice
  only, no live step: it states the interim UX below)
- Goal: close the largest live data-loss path now instead of after Phase 7 (security H3, db H4 wipe path).
- Files: `services/workspace.service.ts` (`bulkDeleteTranslations`, `bulkDeleteWorkspaceStringsByFilter` only),
  `app/api/workspace/strings/bulk-delete/route.ts` (accepts optional `includeApproved: boolean`; the response gains
  `skippedProtected: number`, an added field; no MCP tool calls this route), `app/workspace/page.tsx` (the bulk-delete
  result message only), `tests/workspace-scope-where.test.ts`, `tests/db/bulk-delete.db.test.ts` (new).
- Steps:
  1. First commit: DB test of today's behaviour (unscoped call deletes everything in scope; `scope: "all"` deletes
     approved and human_edited rows).
  2. Second commit: the type-allowed unscoped `tx.delete(translations)` branch throws; `scope: "all"` excludes
     `approved` and `human_edited` unless `includeApproved: true` is passed; the test flips to the new behaviour. Use
     the existing protected-status pattern of the file (W5-03 later centralizes it).
  3. Third commit (SPEC G8, UI in the same PR): the page's "delete entire scope" action (it sends `scope: 'all'` with
     the current status filter) shows the deleted count and, when `skippedProtected > 0`, how many approved or
     human-edited rows were kept. The page never sends `includeApproved`.
  4. W7-03 later moves this code verbatim; W8-03a/b add the archive and the token.
- Interim UX, accepted on purpose: from this wave until W8-03b, the UI cannot bulk-delete approved or human_edited rows
  (with status filter `approved` the action deletes 0 rows and reports them as kept). The PR body and the OWNER-NOTIFY
  notice say so, so it is not reported as a regression.
- Verify: `STD` with `test:db`; `npm run build`; W0-09a-c expected JSON unchanged; on SCRATCH, the scope delete with
  status filter `approved` reports 0 deleted and N kept.
- Acceptance: unscoped call throws; approved and human_edited rows survive `scope: "all"` without the flag; the UI
  shows the kept count.
- Rollback: `REVERT`.
- Roadmap correction (W1-06 executor, 2026-12-16): step 2 said "use the existing protected-status pattern of the
  file", but `services/workspace.service.ts` had no inline protected-status list; the wave uses the raw-SQL form of
  `services/translation.service.ts` (`status in ('approved', 'human_edited')`), which W5-03 replaces with
  `protectedStatusSql`. The no-WHERE branch is unreachable through the public function (the scope clause is always
  present, as the W0-04 test shows), so the guard is the exported `requireBulkDeleteWhere`, unit-tested directly. The
  id delete (`bulkDeleteTranslations`) keeps its behaviour, recorded in the DB test; W8-03a/b add its archive and token.

### W1-07 `markBatchTranslationFailure` skips protected rows
- Type: security-fix; Size: ~80; Deps: W0-09a, W0-13b; Parallel: yes with W1-01..W1-06 (`services/translation.service.ts`
  is claimed by this wave only); OWNER-NOTIFY: no
- Goal: SPEC constraint 2, the gap W0-09a recorded, closed before D1 like W1-06 (Phase 1's rule: close the paths able
  to wipe or leak the approved data now). Today `app/api/workspace/batch-translate/route.ts` enqueues any selected
  ids through `listTranslationsForBatchTranslation` (filtered by id only, approved rows included); on any LLM failure
  `workers/batch-translate.worker.ts` calls `markBatchTranslationFailure`, whose `.update(translations).set({ status:
  'needs_review' })` is filtered only by `translations.id`. An LLM timeout during a batch that contains approved rows
  demotes them out of the approved-only export, with no `translation_versions` row and no `version` bump (only an
  `audit_log` row `translation.batch_ai_failed`).
- Files: `services/translation.service.ts` (`markBatchTranslationFailure` only: add to its WHERE the file's existing
  inline protected-status pattern, `status not in ('approved', 'human_edited')`, as W1-06 does; W5-03 later replaces
  it with `protectedStatusSql`), W0-09a expected JSON (that case only), `tests/db/approved-protection.db.test.ts`.
- Steps: first commit shows today's overwrite in the matrix case; second commit adds the guard and flips the case to
  "kept"; the worker call sites in `workers/batch-translate.worker.ts` are unchanged (job outcome and logs recorded).
  Whether the `audit_log` row is still written for a skipped protected row is recorded as the new behaviour in the
  test, not changed silently.
- Verify: `STD` with `test:db`; only the `markBatchTranslationFailure` approved/human_edited cases change in the
  expected JSON; `MCP-CHECK`.
- Rollback: `REVERT`.
- Roadmap correction (executor, 2026-12-16): the "first commit shows today's overwrite" step was already merged by
  W0-09a (#123): the expected JSON records `status: needs_review` on the approved and human_edited rows and lists the
  writer in `keepsBytesExempt` as the W1-07 target. This wave is therefore one change commit: the guard, the
  exemption removed (the writer is now held to the keeps-bytes assertion) and the two row outcomes flipped to `{}`.
  The `audit_log` row `translation.batch_ai_failed` is still written for a skipped protected row (it records the
  failed AI run, not a status change); the fixture keeps all four audit rows. No scope, data-safety or SPEC change.

### W1-08 Delete `scripts/qa/check-glossary-violations.ts`
- Type: security-fix (dead code with a live write path); Size: ~-90; Deps: W0-03; Parallel: yes with W1-01..W1-07;
  OWNER-NOTIFY: no
- Goal: close an unguarded `translations` writer before D1. With `--apply` the script sets `status = 'needs_review'`
  on every matched row whose status is not already `needs_review`, approved rows included, matched with unescaped
  `ilike` (audit `database.md` and `architecture.md` findings on this file); it also loads `.env.local` with
  `override: true`. No `package.json` script names it; `scripts/ops/glossary-impact-audit.ts`
  (`ops:glossary-impact-audit`) replaces its read-only use.
- Files: `scripts/qa/check-glossary-violations.ts` (deleted); `scripts/test-glossary-status.ts` (its entry in the
  accepted-status file list only); `tests/architecture/untouched-writers.json` (its entry, if W0-09d merged first).
- Steps: repo-wide word search proves no caller outside audit docs, this roadmap and the test list entry; delete the
  file; remove its path from the `for (const file of [...])` list in `scripts/test-glossary-status.ts` (shared rule
  exception: its only target is the deleted file; the PR lists it); drop its untouched-writers entry if present.
- Verify: `STD`; `git grep -nw check-glossary-violations` returns only `docs/`.
- Acceptance: the file and every code reference are gone; the other accepted-status asserts in
  `scripts/test-glossary-status.ts` are unchanged.
- Rollback: `REVERT`.
- Roadmap correction (at execution): the Files line missed `tests/_lib/module-source.ts`. W0-02a (#108) added a
  `scripts/qa/check-glossary-violations.ts` key to `MODULE_SOURCES`, and `git grep -nw check-glossary-violations` lists
  it, so the wave drops that one key too. `tests/text-assert-baseline.json` stays as it is: the ratchet counts
  `assert.match` calls in the source, and the loop in `scripts/test-glossary-status.ts` keeps its one call.
  `tests/architecture/untouched-writers.json` does not exist yet (W0-09d not merged), so there is no entry to drop.

### W1-09 Harden: delete the deprecated translation override route and `overrideTranslation`
- Type: security-fix; Size: ~-180; Deps: W0-09a; Parallel: yes with W1-01..W1-08, except files shared with W1-07
  (`services/translation.service.ts` is single-claim: wait for W1-07's claim if open); OWNER-NOTIFY: no
- Goal: close the live path that overwrites approved and human_edited text with no `translation_versions` row (audit
  security L6, the W0-09a matrix finding). `POST /api/translations/override` (admin session, deprecated, sunset
  2026-12-31) calls `overrideTranslation`, which sets the requested `status` and `vietnamese_text` filtered only by id
  and writes an `audit_log` row without the previous text, so the approved text is lost for good. No UI, MCP or script
  calls the route (approved by the orchestrator in #98 from the W0-09a proposal; removed here instead of in W8-07).
- Files: `app/api/translations/override/route.ts` (deleted); `services/translation.service.ts` (`overrideTranslation`
  and its now unused `semantic-memory.service` import only); `tests/db/approved-protection.db.test.ts` and
  `tests/fixtures/approved-protection.expected.json` (the `overrideTranslation` import, writer and `KEEPS_BYTES_EXEMPT`
  entries only).
- Steps: repo-wide search (`git grep`, the graphify graph, `mcp/`, `scripts/`, `Documents\ops`) proves the route is
  the only caller of `overrideTranslation` and nothing calls the route; delete both; drop the `overrideTranslation`
  matrix case and its exemption (shared rule exception for dead code: the PR lists each removed assert). The other
  seven matrix cases stay byte for byte.
- Verify: `STD` with `test:db`; `git grep -n -e overrideTranslation -e translations/override` returns only `docs/`.
- Acceptance: the route and function are gone; the W0-09a fixture differs only by the removed `overrideTranslation`
  entries.
- Rollback: `REVERT`.

Any further unguarded writer recorded by W0-09c gets its own Phase 1 row (`W1-10`...) with the same shape, merged
before D1.

### W1-10 Strict auto-approve skips `human_edited` rows unless `forceApprove`
- Type: security-fix; Size: ~30 plus fixture lines; Deps: W0-09b; Parallel: yes with W1-11 (#138) and the proposed #98 follow-up W1-12 (no shared code file;
  `services/translation-suggestions.service.ts` is claimed by this wave only); OWNER-NOTIFY: no
- Goal: SPEC constraint 2, the gap W0-09b recorded, closed before D1 (approved by the orchestrator in #98 from the
  W0-09b proposal). `finalizeWorkspaceOptionEvaluations` refused strict auto-approve (`autoApprove: true` without
  `forceApprove`) only for `approved` rows, so the evaluation worker and `POST /api/workspace/evaluate` with
  `autoApprove` replaced a `human_edited` row's text with the recommended option through `approveTranslationSuggestion`
  (status `approved`, a version row holding only the new text). `workers/evaluation.worker.ts` does not filter statuses
  before the call.
- Files: `services/translation-suggestions.service.ts` (`finalizeWorkspaceOptionEvaluations` only: the refusal covers
  `approved` and `human_edited`, the file's protected-status pair; W5-03 later replaces it with the shared helper),
  `tests/db/approved-protection-approval.db.test.ts` (the `finalizeWorkspaceOptionEvaluations autoApprove` rule and
  target), `tests/fixtures/approved-protection-approval.expected.json` (those entries and that writer's outcome),
  `scripts/test-evaluation-guards.ts` (the one text assert on the refusal expression, re-pointed to the new name).
- Steps: one change commit, as W1-07: today's overwrite is already in the merged W0-09b fixture (`approvalStatus:
  'approved'` with the suggestion text on the human_edited row, plus its version row, audit row and semantic-index
  job). The guard returns `approvalStatus: 'skipped'` (`autoApprovedOptionKey: null`) for a human_edited row, like an
  approved one; the rule exemption and target are removed, so the row is held to all four protected columns; the
  fixture is re-recorded. `forceApprove` (explicit best, bulk `evaluate_approve`) keeps replacing approved and
  human_edited text, recorded under its own rule. The non-protected score columns the function writes on every row
  (`candidate_scores`, `confidence_score`, `evaluated_at`, ...) are unchanged.
- Verify: `STD` with `test:db`; only the `finalizeWorkspaceOptionEvaluations autoApprove` human_edited outcome, its
  rule and target, and the reason text of the `forceApprove` rule change in the W0-09b expected JSON; the W0-09a and
  W0-09c expected JSON are unchanged; the new fixture fails against the old service on the human_edited row.
- Rollback: `REVERT`.

### W1-11 Harden: workspace string deletes refuse approved and human_edited rows
- Type: security-fix; Size: ~120 plus fixture; Deps: W0-09c; Parallel: yes with W1-10 (no shared code file); OWNER-NOTIFY:
  no
- Goal: SPEC constraint 2, the W0-09c finding, widened by the orchestrator in #98 (issuecomment-7759454522) to the
  follow-up W1-06 left. `deleteWorkspaceString` (`DELETE /api/workspace/strings/[id]`, the workspace "delete string"
  dialog) and the id-based `bulkDeleteTranslations` (`POST /api/workspace/strings/bulk-delete` with `ids`) delete any
  row, approved and human_edited included; the version and suggestion rows go with it (FK cascade) and the audit row
  keeps no text, so the approved text is gone for good.
- Files: `services/workspace.service.ts` (`deleteWorkspaceString`, `bulkDeleteTranslations` only),
  `app/workspace/page.tsx` (bulk-delete confirm text only), `tests/db/approved-protection-writers.db.test.ts` and
  `tests/fixtures/approved-protection-writers.expected.json` (`deleteWorkspaceString` rule, target and outcome only),
  `tests/db/bulk-delete.db.test.ts` (id-delete cases).
- Steps: one change commit (the W0-09c fixture and the W1-06 DB test already record today's deletes). Both functions
  read `status` with `SELECT ... FOR UPDATE` and throw a `ValidationError` (HTTP 400 through `formatErrorResponse`)
  telling the user to unapprove first when a row is approved or human_edited; the id delete refuses the whole selection
  when one picked row is protected and deletes nothing. The `ValidationError` is rethrown instead of wrapped in
  `DatabaseError`. The W0-09c rule and target for `deleteWorkspaceString` go, so the matrix holds it to the keeps-bytes
  assertion; the fixture records the refusal. The scope delete confirm text no longer says every row is deleted (W1-06
  keeps protected rows), and the id confirm text says a selection with a protected row is refused. W5-03 later
  replaces the inline status check with its shared helper; W8-03a/b keep the refusal.
- Verify: `STD` with `test:db`; `npm run build`; only the `deleteWorkspaceString` entries change in the W0-09c expected
  JSON; W0-09a/b expected JSON unchanged. No `MCP-CHECK`: no MCP tool calls either delete route.
- Acceptance: deleting an approved or human_edited row, alone or in a selection, returns 400 and leaves every row,
  version and suggestion in place; unprotected rows still delete.
- Rollback: `REVERT`.

### W1-12 Harden: autosave keeps the previous protected text in a version row
- Type: security-fix; Size: ~80 plus fixture lines; Deps: W1-11 (both edit `services/workspace.service.ts`);
  Parallel: no (`services/workspace.service.ts` is single-claim); OWNER-NOTIFY: no
- Goal: SPEC constraint 2, the W0-09c finding, narrowed by the orchestrator in #98 (issuecomment-7759454522).
  `autosaveWorkspaceString` (workspace editor autosave, `PATCH /api/workspace/strings/[id]`, `POST /api/translations`)
  overwrites the text of an approved or human_edited row and writes a version row holding only the new text. The
  previous text survived only if an earlier `translation_versions` row held it; rows with none (imported rows, older
  writers such as the removed `overrideTranslation`) lost it for good on the first autosave. Edits of approved rows stay
  allowed (explicit human edit, status behaviour unchanged).
- Files: `services/workspace.service.ts` (`autosaveWorkspaceString` only),
  `tests/db/approved-protection-writers.db.test.ts` (the `autosaveWorkspaceString` rule reasons and one new behaviour
  case), `tests/fixtures/approved-protection-writers.expected.json` (those rule reasons only).
- Steps: one change commit (today's autosave outcome is in the merged W0-09c fixture). The row is read `FOR UPDATE`;
  for an approved or human_edited row with a non-empty text that no version row of that translation holds exactly, a
  version row with that text is inserted first (`edit_source` `pre_autosave`, `edited_by` the row's `last_edited_by`),
  in the row's own version slot when free, else in the next slot (the autosave version then moves up by one). Other
  statuses and rows whose text a version row already holds behave as before. The audit row is unchanged.
- Verify: `STD` with `test:db`; the new case shows the old text recoverable after an autosave on an approved row with
  no version row, the next-slot case on a human_edited row, no extra row on a second autosave, and no change for a
  pending row; only the two `autosaveWorkspaceString` rule reasons change in the W0-09c expected JSON (the matrix seeds
  already hold each text in a version row, so the recorded outcome is unchanged); W0-09a/b expected JSON unchanged;
  the new case fails against the old service. No `MCP-CHECK`: no MCP tool calls the autosave routes.
- Acceptance: after any autosave of an approved or human_edited row, its previous text is in `translation_versions`.
- Rollback: `REVERT`.

### D1 Deploy gate 1
- Type: ops (live deploy); Deps: every W0-* and W1-* row merged or skipped (W1-01..W1-12); OWNER-NOTIFY: yes
- Steps: `DEPLOY`, with W1-03 step 3b (`REDIS_PASSWORD` into `.env`) at `DEPLOY` step 3, before the step-4
  `LIVE-COMPOSE config`, and W1-03 steps 3c-3e (redis recreate, `.env` `REDIS_URL` rewrite, probes including the host
  probe, tailnet consumers) at `DEPLOY` step 5; then the status-sync docs PR.
- Acceptance: approved checksum and per-status counts identical before and after; Redis refuses unauthenticated access
  on `127.0.0.1:16379` (`NOAUTH`, not connection refused) and `sims4-redis` health is `healthy`; `/workspace` loads;
  CI green on main; `docker ps -a --filter name=sims4-init-db` shows no run newer than the one
  recorded in `DEPLOY` step 1 (no `init-db` start during the deploy); `LIVE-COMPOSE config` shows no `depends_on`
  on `init-db`.

## Phase 2: dependency diet

Exit: `npm ls langchain @langchain/community @langchain/openai @langchain/ollama` is empty; image smaller; base images
pinned by digest (W2-04); the dictionary ingest keeps `human_edited` rows (W2-05b).

W2-04 and W2-05a/b joined this phase in revision 6 so they ship at D2: W2-04 is supply-chain hygiene next to the
dependency work, and W2-05a/b close a live overwrite path that must not stay open until D3.

### W2-01 Remove dead LangChain packages, declare deps, `.dockerignore`
- Type: refactor; Size: ~80 plus lockfile; Deps: D1; Parallel: yes with Phase 3; OWNER-NOTIFY: no
- Goal: stack S2, S4, deadcode F3, F9, F10, F11, ops F16, F17.
- Files: `package.json`, `package-lock.json`, `.dockerignore`, `docs/npm-audit-risk-register.md`, `docs/mcp.md`,
  `.agent/` (untrack).
- Steps: uninstall `langchain`, `@langchain/community`, `@langchain/openai`; declare `sharp`; move
  `@types/papaparse` to devDependencies; complete `.dockerignore`; refresh the audit register from `npm audit`.
- Verify: `STD`; `npm ci --legacy-peer-deps` clean; `scratch-stack.ps1 build` succeeds; image size before and after.
- Acceptance: packages gone; build context under 50 MB; register matches `npm audit`.
- Rollback: `REVERT`, `npm ci`.
- Roadmap correction (W2-01 executor, 2026-12-16): split by the size rule. `git rm -r --cached .agent` deletes 38,541
  lines in 199 tracked kit files, which `Size: ~80 plus lockfile` did not count. W2-01a: the package changes,
  `.dockerignore` and the audit register. W2-01b: the `.agent/` untrack, its `.gitignore` line and `docs/mcp.md`; it
  cannot split further, so it waits for an orchestrator ruling on the size budget (#98). `.npmrc` is not tracked
  (only the main checkout has it), so the verify runs `npm ci --legacy-peer-deps` with the flag on the command line.
  Ops F17's `Dockerfile` `chown -R nextjs:nodejs /app` layer (use `COPY --chown` on the runner's `npm ci` stage) is
  out of W2-01a because `Dockerfile` is not in its Files; W2-03 takes it, since it already edits that `npm ci` line.
  W2-02 depends on W2-01a only; W2-01b blocks nothing but the Phase 2 deploy row.

### W2-02 Remove `ChatOllama` helpers and `@langchain/ollama`
- Type: refactor; Size: ~200; Deps: W2-01; Parallel: yes with Phase 3 except W3-07; OWNER-NOTIFY: no
- Goal: the think-default test checks the real `fetch` path (stack S3, deadcode F4).
- Files: `services/ollama.service.ts` (`getChatModel`, `getRerankModel`, caches), `scripts/test-ollama-think-default.ts`,
  `package.json`, `package-lock.json`.
- Steps: move each assertion to `invokeOllamaChatText` with the fetch stub first (same PR, before deletion); delete the
  helpers; uninstall `@langchain/ollama`.
- Verify: `STD`.
- Acceptance: think-default assertions run against fetch bodies; no caller of the deleted helpers.
- Rollback: `REVERT`, `npm ci`.
- Roadmap correction (W2-02 executor, 2026-12-16): `scripts/test-local-ai-optional.ts` also calls both helpers
  (`assert.rejects(ollama.getChatModel(), ...)` and `getRerankModel()`), so it joins the Files line; its two rejects
  go with the deleted code, and the same not-configured guard stays asserted on the live paths in that file
  (`invokeOllamaChatText` for the chat model, `rerankWithCrossEncoder` for the rerank model). The step "move each
  assertion to `invokeOllamaChatText`" needs no new line: `scripts/test-ollama-think-default.ts` already asserts
  `think: false` by default and `think: true` on opt-in against the stubbed `/api/chat` fetch bodies, so the PR only
  drops the two `getChatModel` asserts. The think-default rationale comment moves from `getChatModel` to the `think`
  line of `invokeOllamaChatText`, which pointed at it. The four removed asserts (two `getChatModel` think-default
  checks, two not-configured rejects) are behavioural checks whose only target is the deleted helpers, so W2-02 falls
  under the dead-code exception of "Tests are never weakened" in Shared rules, like the waves listed there.

### W2-03 Drop `legacy-peer-deps` or register each conflict
- Type: ops; Size: ~30; Deps: W2-02; Parallel: yes; OWNER-NOTIFY: no
- Goal: stack S4, S10.
- Files: `.npmrc`, `Dockerfile`, `.github/workflows/ci.yml`, `docs/npm-audit-risk-register.md`.
- Steps: in a throwaway clone, `npm ci` without the flag; if clean, remove it everywhere; otherwise keep it and record
  each conflict in the register.
- Verify: `STD`; `scratch-stack.ps1 build`.
- Acceptance: flag gone, or every remaining conflict documented.
- Rollback: `REVERT`.
- Roadmap correction (orchestrator, 2026-12-16): the D1-scope summary in #98 (issuecomment-7759454522) deferred "Node
  digest pin and MCP npm audit -> W2-03 scope", but this section never contained them. They are W2-04's scope, with
  the CI token hardening deferred from W0-01 (issuecomment-7700429299); W2-03 stays as written above.
- Roadmap correction (W2-03 executor, 2026-12-16): `.npmrc` is not tracked (only the main checkout has it, as the
  W2-01 note says), so the PR drops the flag from `Dockerfile` and `ci.yml`, and the line `legacy-peer-deps=true` is
  deleted from the main checkout's `.npmrc` after merge. The flagless `npm ci` is clean and re-resolving without the flag
  leaves `package-lock.json` byte-identical, so the lockfile is not edited. The PR also carries the ops F17 item the
  W2-01 note assigned here: the runner stage runs `npm ci` as `nextjs` after a non-recursive `chown` of `/app`, and the
  `RUN chown -R nextjs:nodejs /app` layer is gone; the image check compares file owners under `/app` and the size.

### W2-04 Pin base image digests, MCP `npm audit`, CI token hardening
- Type: ops; Size: ~120 plus the MCP lockfile; Deps: W2-03; Parallel: yes with Phase 3 and W2-05a/b; OWNER-NOTIFY: no
  (yes only if step 4 adds a D2 live step)
- Goal: follow-ups deferred by the W0-01 and W0-10 reviews (#98, #117): reproducible base images, every known critical
  and high advisory in the MCP server tree fixed or registered, and a least-privilege CI token.
- Files: `Dockerfile` (`FROM` line), `docker-compose.yml`, `docker-compose.scratch.yml`, `docker-compose.test.yml`
  (`image:` lines only), `.github/workflows/ci.yml` (whole file: `permissions`, every `uses:` and the `db` job service
  image), `mcp/sims4-hub-mcp-server/package.json`, `mcp/sims4-hub-mcp-server/package-lock.json`,
  `docs/npm-audit-risk-register.md`. Claim `env:SCRATCH` for the build and `MCP-CHECK`.
- Steps:
  1. Pin by digest (`name:tag@sha256:<digest>`, tag kept for readers): `node:24-alpine` in the `Dockerfile` `base`
     stage; `redis:7-alpine` and `pgvector/pgvector:pg16` in the three compose files and the CI `db` service;
     `cloudflare/cloudflared:latest` (the opt-in `tunnel` profile) in `docker-compose.yml`. For Redis, pgvector and
     cloudflared use the digest the live containers run today (read-only `docker inspect --format '{{.Image}}'` and
     `docker image inspect --format '{{json .RepoDigests}}'`), so the pin changes no engine at D2; for Node use the
     digest the current `:local` build used. One table in the PR body: image, tag, digest, source of the digest.
  2. MCP advisories: `npm audit` in `mcp/sims4-hub-mcp-server` (2026-12-16: 2 critical, `cross-spawn` and
     `proxy-addr`; 7 high, among them the direct dependencies `@modelcontextprotocol/sdk` and `zod`, then `body-parser`,
     `express-rate-limit`, `fast-uri`, `hono`, `ip-address`). Fix with `npm audit fix` (never `--force`) or a bump of the
     direct dependency inside its current major; after each bump run the MCP tests and `MCP-CHECK`. A bump that changes
     either `tools-list` snapshot or a route-shape fixture is reverted (MCP schemas are frozen) and the advisory goes in
     the register instead. Every advisory left open gets a register row: package, advisory id, dependency path, severity,
     reachable from the MCP server or not, why not fixed.
  3. CI: workflow-level `permissions: contents: read` (a job that needs more gets its own job-level block, named in the
     PR); `persist-credentials: false` on every `actions/checkout`; every `uses:` pinned to a full commit SHA with the
     tag in a trailing comment (`actions/checkout@<40-hex> # v4`).
  4. Postgres password: the tracked `docker-compose.yml` sets `POSTGRES_PASSWORD: postgres` and binds
     `127.0.0.1:5433`. Read-only check of the live stack: `docker port` of the live db container and the db `ports` in
     `LIVE-COMPOSE config`. If every binding is `127.0.0.1`, record "not changed, localhost only" in the PR body and in
     the register. If any binding is wider (`0.0.0.0`, a LAN or tailnet address), add a "D2 live step" note under this
     section: D2 rotates the password at `DEPLOY` step 5 (new value in the live `.env` and `DATABASE_URL`, never
     printed, OWNER-NOTIFY before and after), and post the same in the tracking issue.
- Verify: `STD`; `scratch-stack.ps1 build` and `up` with the pinned images (`docker compose ... config` shows the
  digests); `MCP-CHECK`; the MCP `npm audit` output before and after in the PR; `git grep -nE "uses: [^@]+@v[0-9]"
  .github/workflows` prints nothing; CI green on the PR with the read-only token.
- Acceptance: no unpinned image in `Dockerfile`, the three compose files or CI; every critical and high MCP advisory
  fixed or in the register; checkout keeps no token; the Postgres decision recorded.
- Rollback: `REVERT` (the MCP lockfile restores with `npm ci` in the MCP folder).
- Roadmap correction (W2-04 executor, 2026-12-16): no `cloudflared` container or image exists on this PC (the
  `tunnel` profile is not running), so there is no live digest to copy. The pin uses the registry digest that
  `cloudflare/cloudflared:latest` resolves to today, which is release `2026.12.0`, and names that version tag instead
  of `latest` so the tag and digest agree. The CI `db` job also starts Redis with a `docker run ... redis:7-alpine`
  step (not a service container); it gets the same Redis pin, since the acceptance covers every image in CI. Step 1's
  "digest the current `:local` build used" is the current `node:24-alpine` index: its amd64 layers equal the first
  four layers of `:local`. No scope, data-safety or SPEC change.

### W2-05a Dictionary ingest protection DB characterization
- Type: refactor (tests only); Size: ~250 plus fixtures; Deps: D1; Parallel: yes with Phase 3 and W2-04; OWNER-NOTIFY:
  no
- Goal: W2-05b edits `services/dictionary.service.ts`, whose three writer entries in
  `tests/architecture/untouched-writers.json` have `characterizedBy: null`, so the W0-09d check blocks any added line
  there until a characterization is merged in an earlier PR (SPEC constraint 7). This wave pins today's protection
  outcome of both ingest paths.
- Files: `tests/db/dictionary-ingest-protection.db.test.ts`,
  `tests/fixtures/dictionary/ingest-protection.expected.json` (new); `tests/architecture/untouched-writers.json`
  (`characterizedBy` and `reason` of the `upsertDictionaryRecords`, `ingestSimpleVietnameseTranslations` and
  `markTranslationsStaleForChangedSources` entries).
- Steps:
  1. Seed one translation per status (`approved`, `human_edited`, `needs_review`, `ai_translated` and the other
     statuses of the W0-09 seed helper `tests/db/seed-translation-statuses.ts`) on base-game or expansion pack keys only:
     the `FP`/`EC` prefixes map to the `extra_content` label, which a fresh DB lacks until W4-01 (W5-09 covers those;
     W5-09 correction: the ingest path writes no pack-type value).
  2. Run each ingest path with a differing Vietnamese text for every seeded row: `upsertDictionaryRecords` through
     `ingestTranslationDictionaryPayload` (its in-loop `existing?.status === 'approved'` branch, then the
     `onConflictDoUpdate` that sets `vietnameseText` from `excluded` and `status: 'needs_review'`), and
     `ingestSimpleVietnameseTranslations` (its `existing.status === 'approved'` branch, then the direct `update` that
     sets `vietnameseText` and `status: 'needs_review'`). One more case per path changes the English source so
     `markTranslationsStaleForChangedSources` runs.
  3. Record per row: `vietnamese_text`, `status`, `updated_at` changed or not, `last_target_import_state`, versions and
     suggestions added. Today an approved row keeps its text and gets a candidate; a `human_edited` row is overwritten
     and set to `needs_review` (the finding W2-05b fixes).
  4. Set `characterizedBy` of the three entries to the new test (this PR adds no line to the service file).
- Verify: `STD` with `test:db`; expected JSON produced by unchanged code.
- Acceptance: both paths pinned for every seeded status; the three entries carry `characterizedBy`.
- Rollback: `REVERT`.
- Roadmap correction (W2-05a executor, 2026-12-16): (1) step 2's "one more case per path changes the English source"
  cannot run inside either path: `ingestTranslationDictionaryPayload` drops non-Vietnamese rows and
  `ingestSimpleVietnameseTranslations` never calls `markTranslationsStaleForChangedSources`, which runs only from the
  source branch of `upsertDictionaryRecords`. Each source-change case now calls `ingestSourceDictionaryPayload` with a
  changed English text first, then the path's ingest. (2) Step 1's seeds come from the test itself, not from
  `seedTranslationStatuses`: both paths match a row through an active English `lot51_string_sources` row and the
  vanilla project's pack file, which that helper does not create. The test seeds one row for every status in
  `TRANSLATION_STATUSES` (the helper's four plus `needs_review` and `rejected`) on `BASE_GAME`. (3) Recorded besides
  step 3's columns: on a source change the approved row keeps text and status but gets a new `updated_at` and
  `evaluation_reason`, and a `semantic-remove` job is queued for it. (4) The test sets the
  `DICTIONARY_REFERENCE_VECTOR_LOCALES` and `DICTIONARY_REFERENCE_AUTO_INDEX_ON_UPLOAD` schema defaults, since the runner
  skips env validation and the source branch throws without the first. Scope, data safety and SPEC are unchanged.

### W2-05b Dictionary ingest keeps `human_edited` rows
- Type: behavior-change; Size: ~60 plus fixture lines; Deps: W2-05a; Parallel: yes with Phase 3 and W2-04;
  OWNER-NOTIFY: no
- Goal: an urgent live overwrite path. Both ingest paths in `services/dictionary.service.ts` protect only `approved`;
  a `human_edited` row (an autosaved reviewer draft, `autosaveWorkspaceString` in `services/workspace.service.ts`) is
  overwritten with the imported text and set to `needs_review` on the next dictionary or simple Vietnamese upload.
- Files: `services/dictionary.service.ts` (`upsertDictionaryRecords` and `ingestSimpleVietnameseTranslations`, the
  protection checks only), `tests/fixtures/dictionary/ingest-protection.expected.json` (the `human_edited` cases),
  `tests/db/dictionary-ingest-protection.db.test.ts` (one new assertion per path).
- Steps: one change commit. A module-local helper `isIngestProtectedStatus(status)` (`approved` or `human_edited`;
  W5-03 later replaces it with `isProtectedStatus`) replaces both `=== 'approved'` checks, so a `human_edited` row
  takes the approved branch: text, status and `updated_at` untouched, the imported text added as a candidate, the
  import-state columns set to `candidate_added` as for approved rows. The protected counter and diagnostics sample keep
  their names (HTTP and MCP shapes are frozen); only their counts include `human_edited` rows now. Other statuses
  behave as before.
- Verify: `STD` with `test:db`; in the expected JSON only the `human_edited` cases change (text, status and
  `updated_at` untouched, candidate added) on both paths; approved and every other status unchanged; the new assertion
  fails against the old service; `untouched-writers` check passes (W2-05a merged).
- Acceptance: no ingest path changes the text or status of an approved or human_edited row.
- Rollback: `REVERT`.
- Roadmap correction (W2-05b executor, 2026-12-16): Deps now W2-05a and W2-06. After W3-11 the four `delegating`
  entries of `services/dictionary.service.ts` had `characterizedBy: null`, so the untouched-writers check (list read at
  the merge base) failed any added line in the service; W2-06 (#159) characterized them first. The new assertion runs
  on all six cases of the shared test (W2-05a's four plus W2-06's `combined` and `sourcesMissing`); in the expected JSON
  only the `human_edited` rows of the five target-ingest cases change (`sourcesMissing` runs no target ingest). Scope,
  data safety and SPEC are unchanged.

### W2-06 Dictionary ingest delegating entries characterization
- Type: refactor (tests only); Size: ~50 plus fixture lines; Deps: W2-05a; Parallel: yes with Phase 3 and W2-04;
  OWNER-NOTIFY: no
- Goal: added by the W2-05b executor under "Characterize first" (2026-12-16). Since W3-11 the four
  `services/dictionary.service.ts` entries under `delegating` in `tests/architecture/untouched-writers.json`
  (`ingestDictionaryPayload`, `ingestSourceDictionaryPayload`, `ingestTranslationDictionaryPayload`,
  `markMissingDictionarySourcesForRun`) have `characterizedBy: null`, and the W0-09d check reads that list at the merge
  base, so W2-05b cannot add a line to the service until an earlier PR sets them.
- Files: `tests/db/dictionary-ingest-protection.db.test.ts` (two new cases),
  `tests/fixtures/dictionary/ingest-protection.expected.json` (the two new cases), `tests/architecture/untouched-writers.json`
  (`characterizedBy` of the four entries).
- Steps: on W2-05a's per-status seeds, add the case `combined` (`ingestDictionaryPayload` with a differing Vietnamese
  text for every seeded row) and the case `sourcesMissing` (a final `merge_mark_missing` source upload of one unrelated
  English string in the same pack and locale, so every seeded source is marked missing and
  `markMissingDictionarySourcesForRun` stale-marks its translation). Record both on unchanged code; set the four
  entries' `characterizedBy` to the test (the W2-05a cases already call the other two entries directly).
- Verify: `STD` with `test:db`; the four W2-05a cases in the fixture unchanged.
- Acceptance: the four delegating entries carry `characterizedBy`; no production line changes.
- Rollback: `REVERT`.

## Phase 3: characterization before each hotspot moves

Tests only (W3-05 also exports three private helpers). Each must merge before the wave that refactors its target.

### W3-01 Golden fixtures for the 7 prompt templates
- Type: refactor (tests only); Size: ~200 plus fixtures; Deps: D1; Parallel: yes with W3-02..W3-09; OWNER-NOTIFY: no
- Goal: prompt bytes are pinned before `@langchain/core` leaves (stack S5, deadcode F5, arch A8).
- Files: `tests/prompt-golden-*.test.ts`, `tests/_lib/prompt-golden.ts`, `tests/fixtures/prompts/*.txt` (new).
- Steps: render all 7 `PromptTemplate.fromTemplate` sites with fixed inputs and commit the rendered text:
  1. `services/batch-translation.service.ts` `generateBatchTranslations` (one prompt);
  2. `services/evaluation.service.ts` `evaluateTranslationCandidates` (`evalPrompt`);
  3. `evaluateWorkspaceOptionsBatch` (`evalPrompt`) and 4. its `retryEvalPrompt`;
  5. `evaluateSingleTranslationText` (`evalPrompt`);
  6. `invokeTieBreakJudge` (`prompt`);
  7. `services/pronoun.service.ts` `predictVietnamesePronoun` (`prompt`; the third `@langchain/core` importer).

  Also pin `getFormatInstructions()` of each of the 6 `StructuredOutputParser.fromZodSchema` parsers, one fixture per
  schema: `batchTranslationSchema`, `candidateEvaluationSchema`, `workspaceOptionBatchEvaluationSchema` (shared by
  sites 3 and 4), `singleCandidateEvaluationSchema`, `tieBreakSchema`, `pronounPredictionSchema`. The inputs must
  include values with braces: `{0.SimFirstName}`, `{M0.}{F0.}`, a literal `{englishText}` inside a value, and JSON
  with braces, so W5-07 proves LangChain f-string semantics (substituted values are never re-parsed). If a site is
  reachable only through an LLM call, capture the rendered string with a `globalThis.fetch` stub that records the
  request body (the W3-02 technique), not by changing production code.
- Verify: `STD`; `git grep -n "PromptTemplate.fromTemplate\|StructuredOutputParser.fromZodSchema" -- services lib app
  workers` lists exactly these 7 and 6 sites (table in the PR body).
- Acceptance: 7 templates plus 6 format-instruction outputs pinned byte for byte, brace cases included.
- Rollback: `REVERT`.
- Roadmap correction (W3-01 executor, 2026-12-16): (1) Files adds `tests/fixtures/prompts/.gitattributes` (`*.txt
  -text`): this repo has no `.gitattributes` and `core.autocrlf=true` checkouts would turn the LF fixtures into CRLF
  and fail the byte compare on Windows. (2) All 7 sites are reachable only through an LLM call, so every prompt is the
  recorded `/api/chat` body; the runner's dead DB makes the context pack fall back to its empty sections, which the
  fixtures include. The tie-break swapped pass is pinned too (8 prompt fixtures). (3) The 6 schemas are module-private,
  so each format-instruction fixture is the tail of a recorded prompt (every template ends with
  `{format_instructions}` and a newline); sites 3 and 4 share one fixture and the test checks both against it.

### W3-02 Evaluation flow LLM-replay test
- Type: refactor (tests plus one optional seam); Size: ~400 plus fixtures; Deps: D1; Parallel: yes; OWNER-NOTIFY: no
- Goal: the auto-approve decision is pinned end to end (tests F6).
- Files: `tests/evaluation-flow.test.ts`, `tests/fixtures/llm/eval-*.json`, `eval-*.expected.json` (new);
  `services/evaluation.service.ts` only if a seam is needed: an optional trailing parameter for `buildAiContextPack`
  defaulting to the current function.
- Steps: stub `globalThis.fetch` with recorded `/api/chat` replies (valid batch, missing option, malformed, timeout);
  run `evaluateWorkspaceOptionsBatch` and `evaluateTranslationCandidates`; snapshot results without timings; convert
  the timeout/think/`numPredict` text asserts in `scripts/test-evaluation-guards.ts` into fetch-body asserts.
- Verify: `STD`.
- Acceptance: both flows pinned; text-assert baseline lowered for the converted asserts.
- Rollback: `REVERT`.

### W3-03 Workspace scope and freshness SQL snapshots, list/count DB test
- Type: refactor (tests only); Size: ~400 plus fixtures; Deps: D1; Parallel: yes; OWNER-NOTIFY: no
- Goal: SQL text of the hot filters and the three freshness SQL copies is pinned (tests Proposal 2 workspace, arch A9).
- Files: `tests/workspace-scope-sql.test.ts`, `tests/fixtures/workspace/scope-sql.json`,
  `tests/fixtures/evaluation/freshness-sql.json`, `tests/db/workspace-list.db.test.ts` (new).
- Steps: `.toSQL()` for about 12 filter combinations (review-signal, source-changed, pack filters) and for each
  freshness SQL copy; DB test of `listWorkspaceStrings` and `countWorkspaceStrings` on seed rows (ids, order,
  `displayStatus`).
- Verify: `STD` with `test:db`.
- Acceptance: snapshots committed and green.
- Rollback: `REVERT`.
- Roadmap correction (orchestrator, 2026-12-16): PR #129 added `sort: 'visibility'` to `listWorkspaceStrings` (a
  `leftJoin` of `gameStringContexts` and a `buildVisibilityScoreSql` `ORDER BY`, only when that sort is chosen, with an
  offset cursor from `parseVisibilityOffset`). The `.toSQL()` combinations include `sort=visibility` with and without a
  pack filter, and the list DB test pins one visibility-sorted page and its `nextCursor` beside the default order
  (`tests/db/workspace-visibility.db.test.ts` from #129 already covers the score; do not duplicate it).
- Roadmap correction (W3-03 executor, 2026-12-16): the list and count builders are built inside
  `listWorkspaceStrings`/`countWorkspaceStrings`, and the freshness SQL copies sit in module-private functions
  (`getScoreFreshnessHealth`, `getScoreFreshnessSummary`, `listEligibleRows`), two of them in ops scripts, and
  `approve-current-eligible-run.ts` runs `main()` on import, so there is no builder to call `.toSQL()` on. The test
  records the SQL text and params the real `db` sends through a fake postgres.js transport (the same text `.toSQL()`
  gives), and loads the three private functions by transpiling their module source (through `readModuleSource`)
  with stubbed prompt, model, ops, fs and env imports; the approve script runs as a `--dry-run` with no HTTP. The
  rag-health copy is pinned twice (prompt hash loaded, prompt load failed), the approve copy with and without
  `--start-after-id`. Scope unchanged; no production code edited. Split by the size rule: W3-03a (the SQL test and
  both fixtures, 324 counted lines) and W3-03b (`tests/db/workspace-list.db.test.ts`, 213 lines).

### W3-04 DB-backed STBL export characterization
- Type: refactor (tests only); Size: ~300 plus fixtures; Deps: D1; Parallel: yes; OWNER-NOTIFY: no
- Goal: row selection of the export is pinned (tests F5b).
- Files: `tests/db/stbl-export.db.test.ts`, `tests/fixtures/stbl/expected-export.json` (new).
- Steps: seed approved, superseded, retired, empty and duplicate rows; call `exportWorkspaceStbl` and
  `exportWorkspacePackageBundle`; read back with `package-readback`; compare with the expected `{instanceId: text}`;
  add a DB-backed success case for the mod override.
- Verify: `STD` with `test:db`.
- Acceptance: approved-only, lifecycle, recency-wins, empty-drop, test mode and bundle instance all pinned.
- Rollback: `REVERT`.
- Roadmap correction (W3-04 executor, 2026-12-16; no change to scope, data safety or SPEC): (1) no source lifecycle is
  called "superseded" or "retired" in the code: `loadStblExportRows` keeps a row only when its source has
  `coalesce(source_lifecycle, 'active') = 'active'`, and the only other value the code writes is `missing`. The test
  seeds `missing`, an arbitrary `retired`, no source, a source in another scope, and a `sourceId` whose lot51 row is
  `missing` while a project source string for the key is active (the lot51 row decides). (2) "Recency wins" is not
  reachable in the export: `preflightStblEntries` reports every duplicate key but the last as a `duplicate_key` error,
  so `exportWorkspaceStbl` and `exportWorkspacePackageBundle` throw `ValidationError`. The test pins that block and
  that preflight keeps the newest row of a key (order `instanceId`, `updatedAt`, `id`: the older row carries a
  protected-syntax mismatch that would show as a warning if it were kept). (3) The fixture also pins
  `exportWorkspacePackage` (single-file package instance) and `exportWorkspaceModOverride` normal and test mode, with
  the package date stamp normalized; `human_edited` rows are not exported (approved only).

### W3-05 Dictionary parser and pack-sync characterization (no DB)
- Type: refactor (tests plus `export` keywords); Size: ~300 plus fixtures; Deps: D1; Parallel: yes; OWNER-NOTIFY: no
- Goal: tests F7, the no-DB half of the dictionary row of Proposal 2. The DB ingest half is W5-09 (it needs the W4-01
  enum label on a fresh DB: `services/pack-sync.service.ts` writes `extra_content`).
- Files: `services/pack-sync.service.ts` (export `preserveExistingWhenMissing`, `hasSteamMetadata`,
  `applyPackSyncProtection`; no other change), `scripts/test-pack-sync-safety.ts` (its source-regex block becomes
  table-driven calls), `tests/fixtures/dictionary/*.csv`, `tests/dictionary-parse.test.ts`.
- Steps: parser tests on 5 sample files (CSV, TSV, BOM, broken row, hex keys); table tests of the three helpers.
- Verify: `STD`.
- Acceptance: pinned; text-assert baseline lowered for pack-sync.
- Rollback: `REVERT`.
- Roadmap correction (W3-05 executor, 2026-12-16): the "dictionary parser" is two service functions,
  `parseDictionaryUploadPayload` (source upload, rows mapped as `app/api/ingest/source/route.ts` maps them) and
  `parseSimpleVietnameseRows`; `expected.json` pins only their output. The upload itself reads files in the browser
  (`parseUploadCsv` and `buildParsedResult` in `components/UploadCenterPage.tsx`: exact header check, trim only), not
  through `parseTabularArrayBuffer`, which only the converter and project file import use. The test uses
  `parseTabularArrayBuffer` as a vehicle to turn the samples into rows; the five samples (`source.csv`,
  `vietnamese.tsv`, `bom.csv`, `broken-row.csv`, `hex-keys.csv`) give the same parser output through the browser
  reader's Papa config, checked once at review. The browser CSV stage stays uncharacterized: pinning it needs its code
  moved out of the component, and SPEC rules out splitting `UploadCenterPage` in this program. A new `.gitattributes`
  line marks `tests/fixtures/dictionary/**` `-text` so the CRLF, LF and BOM bytes are identical on Windows checkouts
  and in CI. `scripts/test-pack-sync-safety.ts` drops the 13 source regexes that only described the
  three helpers (77 to 64 text asserts); the regexes on other code stay.

### W3-06 Env loader and ops CLI flag characterization
- Type: refactor (tests only); Size: ~300; Deps: D1; Parallel: yes; OWNER-NOTIFY: no
- Goal: pin which `DATABASE_URL` each entry style resolves, and how each ops script parses flags today (ops F1, F10,
  F11, deadcode F16, SPEC defaults 7 and 14).
- Files: `tests/env-loader.test.ts`, `tests/ops-cli-flags.test.ts`, `tests/fixtures/ops-cli/*.json` (new).
- Steps: temp-dir `.env`/`.env.local` fixtures for both entry styles; for each ops script, record the parsed options
  for `--x y`, `--x=y`, missing and unknown flags; inventory flags and scheduled tasks used by callers outside the repo
  (scripts and tasks under `Documents\ops`) into the fixture, and add any task or supervisor missing from the W0-06
  FREEZE task inventory to that subsection.
  Flag parsing is recorded only by calling a parse function in-process: an exported parse function whose module guards
  `main()` behind its `process.argv[1]` check (today `parseSweepArgs` in `approved-quality-sweep.ts`,
  `parseApprovedWarningReviewArgs` in `approved-warning-review.ts`, `parseReevaluateFallbackArgs` in
  `reevaluate-fallback-scores.ts`) or a parse-only seam (the script's existing parse code exported unchanged from a
  module that runs nothing at import). The test never imports a module that calls `main()` at top level (today, for
  example, `approve-current-eligible-run.ts`, `approved-memory-propagation-run.ts`, `glossary-impact-audit.ts`) and
  never spawns an ops script: either would run the script against whatever DB and hub URL the env holds. A script whose
  parse code cannot be reached this way is listed in the fixture as not characterized, with the reason (a later wave
  that changes its parsing treats it as uncovered under executor step 2).
- Verify: `STD`.
- Acceptance: both pinned; outside-caller flag list committed; `git grep` shows no `spawn`/`exec` of `scripts/ops/`
  and no import of a top-level-`main()` module in `tests/ops-cli-flags.test.ts`.
- Roadmap correction (W3-06 executor, 2026-12-16): the Files line did not name the files the Steps' parse-only seam
  and the source scan need. What it says now, for W3-06 only: Files also covers the `export` keyword on the existing
  `parseArgs` of `evaluation-quality-review.ts`, `full-game-automation-run.ts`, `quality-evaluation-run.ts`,
  `quality-translate-evaluate-run.ts`, `stale-score-reevaluation-run.ts` and `translation-draft-model-ab.ts` (each already
  guards `main()`), two `tests/_lib/module-source.ts` keys (`redis-auth-probe.ts`, `seed-scratch-project.ts`) and the
  FREEZE task inventory note in `docs/refactor/audit/database.md`; the fixtures are `parse-cases.json` (recorded) and
  `inventory.json` (flag-free, not-characterized and outside-caller lists). Evidence: those six parsers were private;
  the source scan reads modules only through `readModuleSource` (W0-02a ratchet). No scope, data-safety or SPEC change.
- Rollback: `REVERT`.

### W3-07 Slot-pool order characterization
- Type: refactor (tests only); Size: ~200; Deps: D1, W2-02; Parallel: yes except with W2-02; OWNER-NOTIFY: no
- Goal: pin priority order (Ollama) and FIFO (OpenModel, NineRouter), timeout and abort of the 4 pools (hotspots M3).
- Files: `tests/slot-pools.test.ts` (new).
- Steps: drive each pool's exported wrapper with fake tasks and fake timers; record start order, timeout rejection and
  abort behaviour per pool.
- Verify: `STD`.
- Acceptance: green on the 4 current pools.
- Rollback: `REVERT`.

### W3-08 Dictionary-reference runs, reset and failures DB characterization
- Type: refactor (tests only); Size: ~380 plus fixtures; Deps: D1; Parallel: yes; OWNER-NOTIFY: no
- Goal: SPEC constraint 7 for plan 8: hotspots table "4" lists runs, reset, failures and the indexer among the
  transactional moves; the only existing test covers failure classification (tests F2 table, about 28 %).
- Files: `tests/db/dictionary-reference.db.test.ts`, `tests/fixtures/dictionary-reference/*.expected.json` (new).
- Steps: on seeded sources and embedding rows (small vectors through the real column type): run lifecycle
  (create, progress, stop, resume, `serializeRun` output); `resetDictionaryVectorIndex` for a source subset and for
  all (the target of `sims4_dictionary_reference_reset`), including `removeDictionaryReindexQueueJobs` as recorded
  queue jobs; failure record, list, clear and retry (recorded queue jobs). Expected JSON from current code.
- Verify: `STD` with `test:db`.
- Acceptance: runs, reset and failure paths pinned and green.
- Rollback: `REVERT`.
- Roadmap correction (W3-08 executor, 2026-12-16): the reset function is `resetDictionaryReferenceVectorIndex` (not
  `resetDictionaryVectorIndex`); its scopes are `selected`, `run`, `pack`, `locale`, `model` and `all`, all pinned.
  "Small vectors" cannot go through the real column: `embedding` is `vector(4096)` and
  `validateDictionaryEmbeddingVector` requires `EMBEDDING_VECTOR_DIMENSIONS`, so seeded and stubbed vectors are full
  length (rows are read back with `vector_dims`, not the values). The failure writer
  `recordDictionaryReferenceIndexFailure` is private, so failures are recorded through the indexer
  (`reindexDictionaryReferenceBatch` with a `globalThis.fetch` Ollama stub: a valid vector, a non-finite vector, and a
  503), plus a third run that pins the quarantine skip (the test turns the recorded non-finite row into another
  non-retryable code first, because a non-finite row whose message names no `raw_preserve` attempt is not a
  quarantine). The `stopping` branch of `requestDictionaryReferenceReindexRunStop` and the
  stale-stop queue activity use a processor-less BullMQ `Worker` (`getNextJob`) to make a job active. Fixtures are
  `tests/fixtures/dictionary-reference/{runs,reset,failures}.expected.json`. No scope or data-safety change.

### W3-09 Network capture script and baselines for the page splits
- Type: refactor (test tooling); Size: ~350 plus fixtures; Deps: D1; Parallel: yes; OWNER-NOTIFY: no
- Goal: the Phase 9 network capture is a committed tool, so no W9 executor designs it.
- Files: `tests/e2e/capture-network.mjs`, `tests/fixtures/network/{workspace,prompts,ai-tasks}.json` and
  `tests/fixtures/network/{workspace,prompts,ai-tasks}.aria.json` (new); `scripts/ops/seed-scratch-project.ts` (from
  W0-13b, extended); `package.json` (devDependency `playwright`, pinned; script `e2e:capture`);
  `docs/ops/scratch-stack.md` (one section).
- Steps:
  1. Extend the W0-13b seeder, do not write a second one: a `--page-fixture` option adds a second deterministic
     project (40 strings across all statuses, suggestions, one gendered and one token string) and leaves the W0-13b
     project untouched, so `MCP-CHECK` fixtures do not change (run `MCP-CHECK` capture to prove it).
  2. `capture-network.mjs` logs in with the scratch admin, drives a scripted session per page (workspace: open,
     filter, select, edit draft, approve, unapprove, bulk approve 3, bulk undo; prompts: open, switch, reset dialog
     cancel; ai-tasks: open list, open one run), records every `/api/` request (URL, method, body) and, after each
     scripted step, a Playwright aria snapshot of the page; it normalizes ids, timestamps, session values and relative
     times in both, and in `--check` mode diffs both against the fixtures. This catches render and state regressions
     that send the same requests. It requires `--base-url http://127.0.0.1:3100` and refuses any other base before
     opening a page, reads the scratch admin credentials only from `.env.scratch`, and a `--self-test` mode proves a
     base on port 3000 is refused.
  3. Baselines captured from main on SCRATCH pinned as in "Pinned SCRATCH for baselines" (`restore -Dump
     <RefactorBase>`, both seeder projects); run twice on two fresh restores, identical.
- Verify: `STD` (the script is outside the `npm test` glob); `--self-test` output; two identical captures pasted.
- Acceptance: `NET-CHECK` usable for W9-01..W9-06.
- Rollback: `REVERT`.
- Roadmap correction (orchestrator, 2026-12-16): the workspace session also switches the list to `sort=visibility`
  (added by PR #129) and loads the next page with its offset cursor, so the visibility request and its rendered order
  are in the baseline.
- Roadmap correction (W3-09 executor, 2026-12-16, no scope or data-safety change): (1) the list pages with
  `page`/`pageSize` query parameters, not a cursor, and 40 rows fit the default page of 50, so the session sets the
  page size to 10 before it loads page 2. (2) A restore has an empty Redis, so there is no AI task to open: the
  ai-tasks session opens a semantic-index job the workspace session queued, and `NET-CHECK` runs the three pages once
  each, in the order workspace, prompts, ai-tasks, on one fresh restore (a second run on the same restore differs,
  since the workspace session writes). (3) "Switch" on the prompts page switches the prompt model config and the reset
  dialog is the dictionary vector reset, cancelled. (4) Requests the page sends on a timer (queue status, job list,
  full-translate state, RAG health) are listed once per page as `polled`; every other request is listed once per step,
  sorted, since concurrent fetches have no stable order. (5) The seeder's suggestions make `main` a
  `translationSuggestions` writer, so its `tests/architecture/untouched-writers.json` entry lists that table.

### W3-10 Route-level writer and refusal characterization for W9-07
- Type: refactor (tests only); Size: ~350 plus fixtures (split `W3-10a`/`b` by the size rule); Deps: D1 (W0-08a,
  W0-09d inside); Parallel: yes; OWNER-NOTIFY: no
- Goal: SPEC constraint 7 for W9-07a-c: every route those waves thin out is characterized in an earlier PR, so the
  expected JSON is recorded from unchanged code and proven green on main before any route logic moves.
- Scope: every `app/api/**/route.ts` that imports `@/db` or `drizzle-orm` today (the files W6-04 will allowlist and
  W9-07a-c will thin out); the exact list goes in the claim and the PR body.
- Files: `tests/db/route-writers.db.test.ts`, `tests/db/dictionary-strings-route.db.test.ts`,
  `tests/route-refusals.test.ts` (new), `tests/fixtures/routes/*.expected.json` (new),
  `tests/architecture/untouched-writers.json` (`characterizedBy` for the route entries this wave covers).
- Steps:
  1. Handlers are called directly with `NextRequest`, as W0-05 calls the converter route.
  2. DB characterization (TEST): for each scoped route whose handler itself writes `translations`,
     `translation_versions`, `translation_suggestions` or `semantic_translation_memory` (not through a service already
     in the W0-09 matrix): success path on seeded rows, recording rows changed, `updatedAt`, and approved and
     human_edited `vietnamese_text` and `status` as they are today. `app/api/dictionary/strings/route.ts` `DELETE`:
     both the delete-all branch (touches every row with a `sourceId`, approved rows included) and the scoped branch.
  3. Refusal tests (no DB): 400 for invalid bodies or params and 404 for missing ids on every write handler in scope,
     with exact response bytes (SPEC default 16).
  4. Set `characterizedBy` for the covered `untouched-writers.json` entries (this PR adds no line to those route files,
     so the W0-09d check passes).
- Verify: `STD` with `test:db`; the expected JSON is produced by unchanged code and committed.
- Acceptance: every scoped route has refusal tests and, if it writes a protected table itself, a DB characterization;
  all green on main before W9-07a-c branch.
- Rollback: `REVERT`.
- Roadmap correction (W3-10 executor, 2026-12-16): (1) Scope is 17 route files (`git grep` for `@/db` or
  `drizzle-orm` imports under `app/api/**/route.ts`); the write handlers among them are `POST /api/debug/seed`,
  `DELETE /api/dictionary/strings`, `POST /api/ingest/lookup`, `PATCH`/`DELETE /api/packs/[id]`,
  `POST /api/packs/unmapped/[id]/map`, `DELETE /api/packs/unmapped/[id]`, `POST /api/prompts`,
  `POST /api/workspace/migrate-imports` and `POST /api/workspace/queue-status`. (2) Step 2: the handlers that write a
  protected table themselves are `DELETE /api/dictionary/strings` (`tests/db/dictionary-strings-route.db.test.ts`),
  `POST /api/debug/seed` (re-points rows without a project or file, protected rows included; pinned in
  `tests/db/route-writers.db.test.ts` although W8-07 deletes it) and `POST /api/workspace/migrate-imports` (already
  pinned at route level by the W0-09b matrix, not repeated). (3) Step 3: the 404 answers come after a query, so they
  are pinned in `tests/db/route-writers.db.test.ts`, not in the DB-free `tests/route-refusals.test.ts`. Not every
  refusal is a 400 today: invalid JSON on `dictionary/strings`, `ingest/lookup`, `prompts` and the map route, and a
  non-numeric id on both `packs/unmapped` routes, answer 500 `INTERNAL_ERROR`; the tests pin today's bytes. Error
  bodies are recorded with `NODE_ENV=production` (the live mode; other modes add stack traces). `debug/seed`,
  `migrate-imports` and `queue-status` have no refusal path. (4) Fixtures: `tests/fixtures/routes/refusals.expected.json`,
  `route-writers.expected.json`, `dictionary-strings.expected.json`; `characterizedBy` set for the
  `app/api/dictionary/strings/route.ts` and `app/api/debug/seed/route.ts` entries. (5) Split by the size rule (about
  480 counted lines): W3-10a holds the DB-free `tests/route-refusals.test.ts`, its fixture and this correction; W3-10b
  holds the two DB test files, their fixtures and the `characterizedBy` entries.

### W3-11 Approve-best DB characterization and delegating-writers scan
- Type: refactor (tests only); Size: ~300 plus fixtures; Deps: D1; Parallel: yes with W3-01..W3-10, W3-12;
  OWNER-NOTIFY: no
- Goal: `bulkApproveHighestScoredTranslations` (approve-best, `POST /api/workspace/strings/bulk-approve-best`, in
  `services/translation-suggestions.service.ts`) writes `translations`, `translation_versions` and
  `translation_suggestions` only through `approveTranslationSuggestion` and `autoApproveWorkspaceOption`, so the W0-09d
  scan (direct `.insert(`/`.update(`/`.delete(` calls) misses it: it is in neither the W0-09 matrix nor
  `untouched-writers.json`. W7-05 moves it and W8-10/W8-11 change it, so its outcome is pinned first.
- Files: `tests/db/approve-best.db.test.ts`, `tests/fixtures/approve-best.expected.json` (new);
  `tests/architecture/untouched-writers.test.ts` and `scripts/check-untouched-writers.mjs` (the delegating list);
  `tests/architecture/untouched-writers.json` (a `delegating` array).
- Steps:
  1. DB characterization on seeded rows: one row per status with a rank-1 `autoApproveEligible` candidate score
     pointing at a `ready` suggestion, one pointing at a history option (the `autoApproveWorkspaceOption` path), and the
     skip cases (no scores, rank 1 not eligible, the pet-breed deferral of `shouldDeferUnchangedPetBreedAutoApproval`,
     unparsable option id). Record per row: text, status, version rows, materialized suggestions, audit rows, recorded
     semantic jobs, and the returned counts. Today approved rows are skipped and `human_edited` rows are approved over
     (the finding W8-11 fixes).
  2. Delegating writers: the scan also lists every function outside the matrix writers' own file group that calls a
     matrix writer or an `untouched-writers.json` writer (today, for example, `bulkApproveHighestScoredTranslations`,
     `finalizeWorkspaceOptionEvaluations` and `services/approved-consistency.service.ts` calling
     `approveTranslationSuggestion`). Each goes in the new `delegating` array as `{file, symbol, calls, characterizedBy}`;
     the test fails on a delegating caller that is not listed, and the CI check treats a listed entry with
     `characterizedBy: null` like an untouched writer (no added lines until characterized). The exact list goes in the
     PR body.
- Verify: `STD` with `test:db`; expected JSON produced by unchanged code; the scan test fails on a local commit that
  adds an unlisted caller of `approveTranslationSuggestion` (shown in the PR, not committed).
- Acceptance: approve-best pinned for every seeded status and skip case; delegating writers listed and enforced;
  `bulkApproveHighestScoredTranslations` has `characterizedBy` set to the new test.
- Rollback: `REVERT`.
- Roadmap correction (W3-11 executor, 2026-12-16): (1) "outside the matrix writers' own file group" is applied as:
  every function in the scanned directories (`scripts/test-*` excluded: tests call writers on purpose) that calls a
  matrix or listed writer, directly or through another delegating function, unless the caller is itself a matrix or
  listed writer (its own entry covers its outcome). `finalizeWorkspaceOptionEvaluations` is such a matrix writer and
  reaches `approveTranslationSuggestion` only through `autoApproveWorkspaceOption`, so it is not listed and
  `autoApproveWorkspaceOption` is. (2) The list file becomes `{ "writers": [...], "delegating": [...] }`;
  `check-untouched-writers.mjs` also reads the bare array an older merge base has. (3) The test drives the route
  handler, so `POST /api/workspace/strings/bulk-approve-best` is characterized with the service; the route schema
  refuses ids that are not positive integers (pinned as a 400 case), so the service's own id filter is pinned by one
  direct call. (4) The scan lists 64 delegating functions; the null entries gate 36 files no null writer entry
  gated before (the four workers, most workspace routes, `services/approved-consistency.service.ts`), and keep
  `services/dictionary.service.ts` gated after W2-05a. Waves whose Files line names such a file (W2-05b, W5-03, W7-11,
  W8-03b, W8-11, W8-14, and the W9-07 globs) need a characterization merged first; flagged in the tracking issue.

### W3-12 Mod-project delete DB characterization
- Type: refactor (tests only); Size: ~200 plus fixtures; Deps: D1; Parallel: yes with W3-01..W3-11; OWNER-NOTIFY: no
- Goal: `deleteProjectCascade` (`services/project.service.ts`, `DELETE /api/projects/[projectId]`) deletes every
  translation of a mod project, approved rows included, and is listed in `untouched-writers.json` with
  `characterizedBy: null`. W8-14 changes it, so today's outcome is pinned first.
- Files: `tests/db/project-delete.db.test.ts`, `tests/fixtures/project-delete.expected.json` (new);
  `tests/architecture/untouched-writers.json` (`characterizedBy` of the `deleteProjectCascade` entry).
- Steps: seed a mod project (files, source strings, translations in every status with versions and suggestions) and a
  second project that must stay untouched; call `deleteProjectCascade` and record the rows left in `translations`,
  `translation_versions`, `translation_suggestions`, `semantic_translation_memory`, `project_source_strings`,
  `project_files`, `projects`, the `project.deleted` audit row and the returned summary; the refusals (missing project:
  `NotFoundError`; non-mod project: `ValidationError`) through the route handler with exact response bytes.
- Verify: `STD` with `test:db`; expected JSON produced by unchanged code.
- Acceptance: delete outcome and refusals pinned; the entry carries `characterizedBy`.
- Rollback: `REVERT`.

### D2 Deploy gate 2
- Type: ops (live deploy); Deps: every W2-* and W3-* row merged or skipped (W2-01..W2-05b, W3-01..W3-12);
  OWNER-NOTIFY: yes
- Steps: `DEPLOY`, plus the Postgres password rotation at `DEPLOY` step 5 only if W2-04 recorded a "D2 live step"
  (live db port bound beyond localhost); status-sync docs PR.
- Acceptance: as D1 (checksum identical, `/workspace` loads, CI green).

## Phase 4: migration chain repairs (live DB)

Every wave here is `db-schema`, OWNER-NOTIFY, idempotent, and a no-op on live unless W0-06 proved an object missing.
Sequential (all touch the journal). Each PR is rehearsed on SCRATCH before merge; nothing is applied to live until
W4-05 applies all four in one `D-PROC` session (one dump, one writer freeze). No gate deploy happens between W4-01's
merge and W4-05. Never edit an applied migration or journal entry.

### W4-01 `sims_pack_type` enum repair and orphan `0012` removal
- Type: db-schema; Size: ~60; Deps: D2; Parallel: no (journal); OWNER-NOTIFY: yes (at W4-05)
- Goal: db H2.
- Files: new migration (guarded `DO $$ ... IF EXISTS label 'free_pack' THEN ALTER TYPE ... RENAME VALUE ... END IF $$`),
  delete `db/migrations/0012_rename_freepack.sql`, update the W0-07 allow-list, remove its entry from
  `tests/db/fresh-replay-known-gaps.json`.
- Steps: `D-PROC` "before merge" rehearsal only.
- Verify: `STD` with CI `db` job; rehearsal output in the PR; `pg_enum` on fresh equals the W0-06 live labels.
- Acceptance: fresh and live (rehearsed) have the same labels; approved checksum identical on the rehearsal.
- Rollback: `REVERT` (not live-applied until W4-05; the W4-05 rollback rules apply after that).

### W4-02 Trigram indexes as a migration
- Type: db-schema; Size: ~40; Deps: W4-01; Parallel: no; OWNER-NOTIFY: yes (at W4-05)
- Goal: db M7, ops F9: the 3 indexes from `ensure-workspace-performance.ts` exist on fresh DBs.
- Files: new migration with `CREATE INDEX IF NOT EXISTS` (same names and definitions as live); the ensure script keeps
  working as a no-op; known-gaps entries removed.
- Steps: `D-PROC` "before merge" rehearsal; time it (lock window on live is zero if the indexes exist). `IF NOT
  EXISTS` silently keeps an invalid index: an index W0-06 recorded with `indisvalid = false` is W4-03's job.
- Verify / Acceptance / Rollback: as W4-01; after W4-05, `pg_index.indisvalid` is true for all 3 on live.

### W4-03 Repair migration for objects proven missing (conditional)
- Type: db-schema; Size: ~60; Deps: W4-02; Parallel: no; OWNER-NOTIFY: yes (at W4-05)
- Goal: db H1: objects that the 5 backward journal entries may have skipped, or that the W0-08b replay check recorded,
  plus any index W0-06 recorded as invalid (guarded `DROP INDEX IF EXISTS` and re-create with the live definition,
  only when `indisvalid` is false).
- Steps: if W0-06 and `fresh-replay-known-gaps.json` show nothing left, mark `skipped: none missing` with the evidence
  link. Otherwise one idempotent migration (`IF NOT EXISTS` / guarded `DO` blocks) for exactly those objects; the
  known-gaps file ends empty; `D-PROC` "before merge" rehearsal.
- Verify / Acceptance / Rollback: as W4-01.

### W4-04 Snapshot rebaseline, schema-declared indexes, generate-empty check
- Type: db-schema; Size: ~150 plus snapshot JSON; Deps: W4-03; Parallel: no; OWNER-NOTIFY: yes (at W4-05)
- Goal: db H3, SPEC G3: `drizzle-kit generate` emits nothing.
- Files: new migration whose SQL is `SELECT 1;` with a full snapshot; GIN and HNSW indexes declared in `db/schema/**`
  with the live names and definitions. The live dictionary-reference HNSW index is a partial expression index:
  `USING hnsw ((subvector("embedding", 1, 512)::vector(512)) vector_cosine_ops) WHERE "embedding_model" = ... AND
  "embedding_input_version" = ...` (migration `0020_dictionary_reference_subvector512_hnsw.sql`), not a plain
  `vector(4096)` index. CI `db` job asserts `drizzle-kit generate --out <temp>` writes nothing, and makes
  `drizzle-kit check` blocking.
- Fallback: if drizzle-kit 0.31 cannot represent an index so that `generate` stays empty, keep that index
  migration-only (not declared in `db/schema`), list it in `docs/refactor/schema-exclusions.md`, and make the
  generate-empty assertion ignore exactly the statements for listed indexes.
- Steps: `D-PROC` "before merge" rehearsal.
- Verify: `STD`; CI generate-empty and check steps blocking.
- Acceptance: generate emits nothing (or only listed exclusions) on a fresh DB; approved checksum identical on the
  rehearsal.
- Rollback: as W4-01.
- Roadmap correction (executor, at W4-04): Files said CI "makes `drizzle-kit check` blocking". It already was: W0-08b
  added the `db` job step without `continue-on-error`, so W4-04 only adds the blocking generate-empty step
  (`npm run db:check-generate-empty`, `scripts/check-drizzle-generate-empty.ts`). The fallback was not needed: drizzle-kit
  0.31 represents every index (the HNSW one as an `sql` expression with its operator class and `WHERE`), so
  `docs/refactor/schema-exclusions.md` is not created. The snapshot comes from a normal `drizzle-kit generate` whose SQL
  is then replaced by `SELECT 1;`: `generate --custom` copies the previous (0029) snapshot instead of the schema.

### W4-05 Live apply of W4-01..W4-04
- Type: db-schema (live apply, no PR except the status line); Deps: W4-04 (W4-03 merged or skipped); Parallel: no;
  OWNER-NOTIFY: yes
- Steps: `D-PROC` "after merge" at the merge sha of W4-04, which contains all four migrations; the rehearsal in step 4
  applies all of them to the restored copy in one run.
- Acceptance: approved checksum and per-status counts identical; one new `__drizzle_migrations` row per applied
  migration (3 or 4); `pg_enum` and indexes on live equal the fresh replay.
- Rollback: inside the `D-PROC` `FREEZE` window (before its `FREEZE` step 7b): `DB-ROLLBACK`, then `REVERT` of the four PRs in
  reverse order. After unfreezing: fix-forward only (the migrations are additive or no-ops on live; no app code
  depends on them), per `DB-ROLLBACK` "After unfreezing".

## Phase 5: domain core

Pure modules with direct tests (SPEC G4, G2 prompt layer). Exit: goldens byte-identical, `npm ls @langchain` empty.

**`domain/` import rule (all Phase 5 waves, enforced by W6-04/W9-08):** a file under `domain/` imports only other
`domain/` files, `zod`, Node built-ins, and `import type` from `types/` and `contracts/`. No `db`, `env`, `ollama`,
`queue`, `services/` or `lib/` import (a moved block's `@/lib/textUtils` or `@/lib/protected-syntax` import is
repointed to `domain/text/`, which W5-00 creates). A block that needs anything else stays where it is and is named in
the PR body.

**Worker image (D3 and later):** the worker runs from TS source (`package.json` `"worker": "tsx run-worker.ts"`), and
the `Dockerfile` runtime stage copies only listed top-level folders. Every new top-level folder that `run-worker.ts`
reaches (`domain` from W5-00, `contracts` from W6-01 or whichever wave first creates it with a runtime import) gets a
`COPY --from=builder --chown=nextjs:nodejs /app/<folder> ./<folder>` line in the same PR; W5-00's test enforces it.

### W5-00 `domain/text/` moves and worker image `domain` folder
- Type: pure-move; Size: ~60 non-move lines; Deps: D2; Parallel: no (first `domain/` wave; W5-01, W5-03, W5-04a and
  W5-07 depend on it); OWNER-NOTIFY: no
- Goal: the two pure text helpers that moved domain blocks import (`decodeSimsText`, `compareProtectedSyntax`,
  `stripSimsProtectedSyntax`) live in `domain/` before anything moves next to them, so the W9-08 boundary allowlist can
  end empty; the worker image can resolve `domain/`.
- Files: `git mv lib/textUtils.ts lib/protected-syntax.ts lib/evaluation-mode.ts` into `domain/text/` (the first two;
  both pure, `protected-syntax` imports only `textUtils`) and `domain/evaluation/mode.ts` (the third; pure, 12 lines);
  one-line re-exports at every old path; module map in `tests/_lib/module-source.ts`; `Dockerfile` (one `COPY` line for
  `/app/domain`); `tests/architecture/dockerfile-worker-folders.test.ts` (new).
- Steps:
  1. The moves and shims.
  2. `Dockerfile`: `COPY --from=builder --chown=nextjs:nodejs /app/domain ./domain` beside the other source folders.
  3. The test walks the static imports reachable from `run-worker.ts` (relative and `@/` paths, `import type`
     excluded), collects their top-level folders, and asserts the `Dockerfile` runtime stage has a `COPY` line for each.
- Verify: `STD`; `MOVE-CHECK`; on SCRATCH: `scratch-stack.ps1 build` from this worktree, `restore`, `up`; the worker log
  shows every queue of `lib/queue.ts` registered and no module-resolution error; `getJobCounts()` reads from the worker
  container for every queue; `down`. Output in the PR.
- Acceptance: the shims keep every old import working; the folder test is green and fails when the new `COPY` line is
  removed locally (shown in the PR, not committed); the SCRATCH worker starts.
- Rollback: `REVERT`.
- Roadmap correction (2026-12-16, at execution): (1) `run-worker.ts` loads every worker through
  `await import('./workers/...')`, so a walk of static imports only reaches `lib/` and never `workers/`, `services/`
  or `domain/`; the test also follows string-literal `import()` calls (still excluding `import type` / `export type`).
  (2) No test reads the three moved files as text (no key for them in `tests/_lib/module-source.ts`, and the only path
  references are imports that the shims keep working), so the module map is unchanged.

### W5-01 `domain/stbl/` file moves
- Type: pure-move; Size: ~40 non-move lines; Deps: W5-00; Parallel: yes with W5-03, W5-07; OWNER-NOTIFY: no
- Goal: arch A7, first half.
- Files: `git mv` `lib/stbl-writer.ts`, `lib/package-writer.ts`, `lib/stbl-preflight.ts`,
  `scripts/release/package-readback.ts` (reader + refpack), `scripts/release/mod-override.ts` into `domain/stbl/`;
  one-line re-exports at every old path; module map in `tests/_lib/module-source.ts`. `stbl-preflight`'s
  `./protected-syntax` import is repointed to `domain/text/` (an import line, allowed by `MOVE-CHECK`).
- Verify: `STD`; `MOVE-CHECK`; W5-00's Dockerfile folder test green; on SCRATCH: `scratch-stack.ps1 build` + `up`,
  the worker log shows every queue registered, and `getJobCounts()` reads from the worker (output in the PR).
- Acceptance: goldens and all export tests unchanged; `domain/stbl/` imports only what the `domain/` rule allows.
- Rollback: `REVERT`.
- Roadmap correction (2026-12-16, at execution): no test reads the five moved files as text (no key for them in
  `tests/_lib/module-source.ts`; every path reference is an import the shims keep working), so the module map is
  unchanged. `mod-override`'s two `../../lib/` imports are repointed to `./` (import lines, like `stbl-preflight`'s).

### W5-02 STBL codec consolidation and `services` off `scripts/release`
- Type: refactor; Size: ~300; Deps: W5-01; Parallel: yes with W5-07 (not W5-03: both edit
  `services/workspace.service.ts`); OWNER-NOTIFY: no
- Goal: both instance-key parsers in one module (kept as two functions: they disagree); the XML codec leaves the
  converter route; nothing in `services/` imports `scripts/release/*`.
- Files: `domain/stbl/xml-codec.ts`, `domain/stbl/instance-key.ts` (new), `app/api/converter/convert/route.ts`,
  the `scripts/release/*` imports of `services/workspace.service.ts`, `domain/stbl/*`.
- Steps: move `buildStblXml`/`parseStblXml`; move `toHexInstanceId` (from the converter route) and `parseStblKey` (from
  `domain/stbl/stbl-writer.ts`) verbatim into `domain/stbl/instance-key.ts` as two named exports, re-exported where
  they were. They are not unified: `toHexInstanceId` reads bare digits as decimal (`'123'` gives `'0x0000007B'`),
  returns a string and passes unknown text through; `parseStblKey` tests hex before decimal (`'123'` gives `0x123`),
  returns a number and throws on unknown text. A table test pins both functions on the same inputs (`0x`-prefixed hex,
  bare hex letters, a digit-only key, empty and unknown text), recording the divergence. Repoint imports. Any
  unification is a separate `Harden:`/`behavior-change` row with an owner-visible reason, not part of this program.
- Verify: `STD`; goldens byte-identical (W0-05 includes a digit-only key); `git grep "scripts/release" services/` empty.
- Acceptance: as goal; W0-05 and W3-04 fixtures unchanged; the divergence table test green.
- Rollback: `REVERT`.
- Roadmap correction (2026-12-16, at execution; ruled in #98, option A): `buildStblXml` and `parseStblXml` call
  `XMLBuilder`/`XMLParser` from `fast-xml-parser`, which the `domain/` import rule (Phase 5 header, SPEC G4) does not
  list. Moved verbatim as the steps and SPEC G4 ("`domain/stbl/` holds ... xml codec") say, `domain/stbl/xml-codec.ts`
  imports `fast-xml-parser`: a pure, I/O-free parser, like `zod`. The orchestrator allowed that package in this one file;
  W6-04 names the exception in the import rule and its lint config. The route imports the codec and `toHexInstanceId` from `domain/stbl/`; nothing else
  imported the route's private helpers, so no re-export is needed there. The table test is
  `tests/stbl-instance-key.test.ts` (it also pins `'4294967295'`: decimal max for one, out of range as hex for the other).

### W5-03 `domain/translation-status.ts`
- Type: refactor; Size: ~300; Deps: D2 (W0-09a/b, W0-11a inside), W0-09c, W5-00; Parallel: yes with W5-01, W5-07 (not W5-02:
  `services/workspace.service.ts`); OWNER-NOTIFY: no
- Goal: arch A3: `PROTECTED_STATUSES`, `isProtectedStatus()`, `protectedStatusSql(column)` replace every inline copy.
- Files: `domain/translation-status.ts` (new, with unit test), `services/translation.service.ts` (the protected-status
  checks inside `applyBatchGeneratedSuggestion`, `applyGeneratedFallbackResult`, `applyCandidateEvaluationResult`,
  `markCandidateEvaluationFailure`, and the W1-07 check in `markBatchTranslationFailure`), the W1-06 check in the bulk-delete functions,
  the W2-05b helper `isIngestProtectedStatus` in `services/dictionary.service.ts`, other inline copies found by grep
  (exact list posted in the claim before branching; `services/evaluation.service.ts` copies included, since W5-04a
  waits for this wave); `tests/architecture/approved-status-literal.test.ts` (allowlist of files that may contain
  `status: 'approved'` today; shrinks later).
- Steps: one call site per commit; `.toSQL()` text identical for each SQL site.
- Verify: `STD` with `test:db` (W0-09a-c matrix green, expected JSON unchanged).
- Acceptance: no inline protected-status list left outside the module.
- Rollback: `REVERT`.
- Roadmap correction (2026-12-16, at execution): (1) the `domain/` import rule forbids `drizzle-orm` under `domain/`,
  so `domain/translation-status.ts` holds `PROTECTED_STATUSES`, `isProtectedStatus()` and the SQL list text
  `PROTECTED_STATUS_SQL_LIST`, and the drizzle helpers `protectedStatusSql(column)` and its `not in` twin
  `unprotectedStatusSql(column)` sit in `services/translation-status-sql.ts`, beside `services/workspace-review-signal-sql.ts`.
  (2) In a single-table select list drizzle writes a top-level column as `"status"` but a column inside a nested SQL
  object as `"translations"."status"`, so the `protectedTotal` count filter of `bulkDeleteWorkspaceStringsByFilter`
  keeps the column at top level and inlines only `PROTECTED_STATUS_SQL_LIST`; `tests/translation-status.test.ts` pins
  the `.toSQL()` text of every SQL form against the old copies. (3) `services/evaluation.service.ts` held no inline copy.
  (4) The module-local helpers `isProtectedFromDelete` (workspace deletes) and `isIngestProtectedStatus` (dictionary
  ingest) are each removed in one commit with their callers. (5) `tests/architecture/approved-status-literal.test.ts`
  scans production source only (not `tests/` or `*.test.ts`, which seed approved rows); its allowlist today is
  `services/translation-suggestions.service.ts` and `services/workspace.service.ts`.

### W5-04a `domain/evaluation/`: schemas, output parse, known-term data
- Type: pure-move; Size: block moves plus ~80; Deps: W5-03, W5-00, D2 (W3-02 inside); Parallel: yes with W5-01,
  W5-02, W5-07; OWNER-NOTIFY: no
- Goal: arch A4, hotspots plan 4 (pure rows only).
- Files: from `services/evaluation.service.ts`: the block from `rubricSchema` through
  `parseWorkspaceOptionBatchEvaluationOutput`, and the block from `VIETNAMESE_COMMON_WORDS` through
  `composeKnownTermReasoning` (it ends right before `stripProtectedSyntax`, the first symbol of W5-04b), into `domain/evaluation/{schemas,llm-output-parse,known-term-policies}.ts`; barrel re-exports in the
  old file; `contracts/evaluation-context.ts` (new, type-only) if step 1 needs it.
- Steps:
  1. First commit, type-only moves: the moved blocks use `AiContextPack` (from `./ai-context-pack.service`),
     `RagRetrievalBudgetProfile` (from `./rag-retrieval.service`) and types from `@/types`. `@/types` stays (allowed as
     `import type`); `EvaluationMode` is already in `domain/evaluation/mode.ts` (W5-00). Move the `AiContextPack` and
     `RagRetrievalBudgetProfile` declarations (and only the types they reference) verbatim into
     `contracts/evaluation-context.ts` with `export type { ... }` re-exports at the old places. If that type tree is
     over about 150 lines, leave the types where they are and keep every block that needs them in the service (named
     in the PR body; W7-04 moves it into `services/evaluation/`). A block whose only reason to stay is the env
     threshold follows W5-04c.
  2. Verbatim moves; `decodeSimsText` and protected-syntax imports repointed to `domain/text/`; no `db`, `env`,
     `ollama`, `queue`, `services/` or `lib/` import in `domain/evaluation/`.
- Verify: `STD`; `MOVE-CHECK`; W3-02 snapshots unchanged; W5-00's Dockerfile folder test green (it covers `contracts/`
  only if a runtime import reaches it; type-only files are erased by `tsx`).
- Acceptance: domain files follow the `domain/` import rule (Phase 5 intro).
- Rollback: `REVERT`.
- Roadmap correction (2026-12-16, at execution): (1) No `contracts/evaluation-context.ts`: no moved block uses
  `RagRetrievalBudgetProfile` (only `EVALUATION_RAG_BUDGET_PROFILE`, which stays), and the only declarations that need
  `AiContextPack` are `EvaluationGlossaryMatch` and `EvaluationSafetyOptions`, whose type tree is far over 150 lines,
  so those two stay in the service for W7-04. (2) The moved `extractNumberField` calls `escapeRegExp`, which sits in
  the W5-04b range, so `escapeRegExp` moves here into `llm-output-parse.ts` and the service imports it back. (3) The
  first block splits at those two types: `schemas.ts` holds `rubricSchema` through `LlmEvaluationDraft` (including
  `reconcileWorkspaceOptionBatchScores`), `llm-output-parse.ts` holds `extractModelTextContent` through
  `parseWorkspaceOptionBatchEvaluationOutput`. (4) Moved lines stay verbatim: names the service still needs are exported
  by one `export { ... }` list at the end of each domain file. (5) `tests/_lib/module-source.ts`: the
  `services/evaluation.service.ts` key now lists the service plus the three domain files (`test-rag-quality-lab`
  asserts known-term policy text).

### W5-04b `domain/evaluation/`: deterministic checks, safety, candidate policy
- Type: pure-move; Size: block moves plus ~80; Deps: W5-04a; Parallel: as W5-04a; OWNER-NOTIFY: no
- Files: from `services/evaluation.service.ts`: the deterministic checks from `stripProtectedSyntax` through
  `validateReasoningGroundingWithMetadata`, `validateReasoningGrounding` and `buildBlockedReason`; `inspectTranslationCandidate` through `shouldUseDeterministicWorkspaceScore` and its pure
  helpers; `toCandidateScore` through `applyCandidateCloseTiePolicy`; into
  `domain/evaluation/{deterministic-checks,safety,candidate-policy}.ts`, **except** the functions that read
  `env.AUTO_APPROVE_MIN_SCORE_PERCENT` (today `finalizeCandidateEvaluation` and `applyCandidateCloseTiePolicy`; the
  claim lists the grep result), which stay in the service for W5-04c. `test-evaluation-guards` imports the moved domain
  functions directly; its env stubs stay until W5-04c.
- Verify / Acceptance / Rollback: as W5-04a.
- Roadmap correction (2026-12-16, at execution): (1) `toCandidateScore` stays in the service: its `metadata` parameter
  is typed `ReturnType<typeof buildEvaluationMetadata>` from `lib/evaluation-metadata`, which `domain/` may not import;
  `candidate-policy.ts` starts with `getCandidateScorePercent` only and W5-04c adds the env functions. (2)
  `deterministicBlockedEvaluation` (inside the `inspectTranslationCandidate` range) calls `finalizeCandidateEvaluation`,
  so it stays in the service with it. (3) `SCORE_WEIGHTS` moves into `safety.ts` with `weightedRubricScore`, its only
  user ("pure helpers"). (4) `EvaluationGlossaryMatch` and `EvaluationSafetyOptions`, which W5-04a left in the service,
  move verbatim into `deterministic-checks.ts`; a separate type-only commit then declares `EvaluationGlossaryMatch` by
  its two fields (`{ englishTerm: string; vietnameseTerm: string }`, the same fields `Pick<AiContextPack[...]>` gave)
  so the file imports no service type. Without it every deterministic check and `inspectTranslationCandidate` would
  have to stay in the service. The service still passes `contextPack.glossaryMatches` to these functions, so the
  compiler keeps checking the two shapes agree.

### W5-04c Env threshold as a parameter for the candidate policy
- Type: refactor; Size: ~150; Deps: W5-04b; Parallel: as W5-04a; OWNER-NOTIFY: no
- Goal: SPEC G4 (no `env` in `domain/evaluation/`, guards tested without env stubs) without changing any call site.
- Files: `services/evaluation.service.ts` (the functions W5-04b left for the threshold),
  `domain/evaluation/candidate-policy.ts`, `scripts/test-evaluation-guards.ts`.
- Steps: each such function moves into `domain/evaluation/candidate-policy.ts` with one added parameter
  `minScorePercent: number` in place of the `env.AUTO_APPROVE_MIN_SCORE_PERCENT` reads; the service keeps an exported
  wrapper with the old name and signature that passes `env.AUTO_APPROVE_MIN_SCORE_PERCENT` (same value, read at the
  same point as today). `test-evaluation-guards` calls the domain functions with `95` (its current stub value) and
  drops the `AUTO_APPROVE_MIN_SCORE_PERCENT` stub if nothing else needs it.
- Commits (SPEC constraint 1, per commit): first a move-only commit (the functions moved verbatim into
  `domain/evaluation/candidate-policy.ts` with a re-export at the old place) that passes `MOVE-CHECK`; then a separate
  change commit (the `minScorePercent` parameter, the wrappers, the test edits).
- Verify: `STD`; `MOVE-CHECK` on the move commit; W3-02 snapshots unchanged; a test calls each wrapper and the domain
  function with the env value and asserts equal results.
- Acceptance: no `env` reference under `domain/`; service call sites unchanged.
- Rollback: `REVERT`.

### W5-05 Score freshness TS and SQL in one place
- Type: refactor; Size: ~200; Deps: W5-04b; Parallel: no with W5-06 (both edit
  `scripts/ops/approve-current-eligible-run.ts`, which holds a freshness SQL copy); yes with W5-07; OWNER-NOTIFY: no
- Goal: arch A9: `freshScoreSql`/`staleScoreSql` beside `isCandidateScoreStale`, parity test; the 3 SQL copies use
  them with identical SQL text. The fallback-path divergence is preserved and documented in the test, not fixed.
- Files: `domain/evaluation/freshness.ts` (new), the three files holding the SQL copies (claim lists them).
- Verify: `STD`; `tests/fixtures/evaluation/freshness-sql.json` unchanged.
- Acceptance: one definition; parity test green.
- Rollback: `REVERT`.

### W5-06 `domain/approval-policy/` shared with ops scripts
- Type: refactor; Size: ~350; Deps: W5-04c; Parallel: yes with W5-07 (not W5-05: shared approval ops script);
  OWNER-NOTIFY: no
- Goal: ops F2, hotspots M5, plan 7 approval-policy row: `HARD_BLOCKERS`, `hasHardBlocker`, `scorePercent`,
  `normalizeCandidateScores`, thresholds, `isSafeAutoApprovalCandidate`, ranking, `RECOMMENDED_SCORE_PERCENT`.
- Files: `domain/approval-policy/*`, `services/translation-suggestions.service.ts` (barrel), the 5 approval ops
  scripts, `app/workspace/page.tsx` (its `RECOMMENDED_SCORE_PERCENT` constant only).
- Steps: parity test runs the old copies and the new module over the guard fixtures before the copies are deleted
  (same PR); `glossary_locked_missing` per the W0-06 fact (remove from scripts if no persisted score carries it,
  otherwise add to `EvaluationRiskFlag`); no selection changes. Thresholds follow W5-04c: the domain functions
  (`isSafeAutoApprovalCandidate` and the others that today read `env.AUTO_APPROVE_MIN_SCORE_PERCENT` in
  `translation-suggestions.service.ts`) take `minScorePercent` as a parameter; the service passes
  `env.AUTO_APPROVE_MIN_SCORE_PERCENT` through same-name wrappers, and service-level code that reads it inline (for
  example `finalizeWorkspaceOptionEvaluations`) stays in the service. The ops scripts pass the value they use today.
  `domain/approval-policy/` exports literal constants only (`RECOMMENDED_SCORE_PERCENT` and similar), never `env`.
- Verify: `STD`; parity test.
- Acceptance: one policy module; the 5 scripts and the page import it.
- Rollback: `REVERT`.
- Roadmap correction (2026-12-24, at execution): (1) The 5 approval ops scripts are the `HARD_BLOCKERS` holders of ops F2: `full-game-automation-run`, `quality-evaluation-run`, `quality-translate-evaluate-run`, `stale-score-reevaluation-run`, `translation-draft-model-ab`. Their copies become `domain/approval-policy/ops-guards.ts` (kept apart from the service policy: the script `normalizeCandidateScores` also requires `id`, and the script `scorePercent` does not clamp); the service policy becomes `domain/approval-policy/auto-approval.ts`. (2) `HARD_BLOCKERS` is now the service's `HARD_APPROVAL_RISK_FLAGS` (the same 7 flags once `glossary_locked_missing` is dropped); the two `hasHardBlocker` variants differ only by `String(flag)`, identical for string flags, and the shared one keeps `String(flag)`. (3) `glossary_locked_missing` also leaves `full-game-readiness-report.ts` (one line) and the `classifyManualReview` check of `stale-score-reevaluation-run.ts`, whose `@ts-expect-error` and `docs/refactor/typecheck-baseline.md` row go with it. (4) `rankWorkspaceScores`, `getOptionTrustRank` and `getOptionUpdatedAtMs` stay in the service: they take `WorkspaceOptionDto`, which the service declares (W7 splits it). Only `isApprovalCandidateForMode` needs a same-name service wrapper; `isSafeAutoApprovalCandidate` has no other service caller. (5) The guard fixtures of `scripts/test-evaluation-guards.ts` are inline and not importable, so `tests/approval-policy-parity.test.ts` runs the frozen old copies (`tests/fixtures/approval-policy/legacy-copies.ts`) and the new module over a generated table of 4,500 candidates. (6) `tests/_lib/module-source.ts`: the `quality-evaluation-run` key also lists `ops-guards.ts` (`test-rag-quality-lab` asserts `function hasHardBlocker`).
- Follow-up (behavior-change, not scheduled): merge the `ops-guards.ts` `scorePercent` and `isNotScored` into the clamped `candidateScorePercent` and `isCandidateNotScored` of `auto-approval.ts`, after a read-only data check that no stored `absoluteScore` or `scorePercent` in `candidate_scores` is above 100 or below 0. This closes the rest of ops F2.

### W5-07 `domain/prompts/` local template and parser
- Type: refactor; Size: ~400; Deps: D2 (W3-01, W2-02 inside), W5-00; Parallel: yes with W5-01..W5-06 except while W5-04a-c
  hold `services/evaluation.service.ts` (claim); OWNER-NOTIFY: no
- Goal: stack S5, ADR 0001 step 3.
- Files: `domain/prompts/*` (template strings moved verbatim, local `render`, local `getFormatInstructions` and JSON
  output parser), the 7 call sites named in W3-01: `services/batch-translation.service.ts` (1),
  `services/evaluation.service.ts` (5), `services/pronoun.service.ts` (1). Claim all three files.
- Commits (SPEC constraint 1, per commit): first a move-only commit (the template strings moved verbatim into
  `domain/prompts/`, re-exported at their old place) that passes `MOVE-CHECK`; then the change commits below.
- Steps: swap one call site per commit; the renderer never re-parses substituted values (W3-01 brace cases); the local
  format instructions equal the 6 W3-01 format-instruction fixtures byte for byte; the parser accepts every input the
  LangChain parser accepted, in a table test with rows for all 6 schemas (`batchTranslationSchema`,
  `candidateEvaluationSchema`, `workspaceOptionBatchEvaluationSchema`, `singleCandidateEvaluationSchema`,
  `tieBreakSchema`, `pronounPredictionSchema`).
- Verify: `STD`; `MOVE-CHECK` on the move commit; W3-01 fixtures byte-identical (7 prompts, 6 format instructions).
- Acceptance: no `@langchain/core` import left in app code (`git grep -l "@langchain/core"` over `services lib app
  workers scripts` empty).
- Rollback: `REVERT`.
- Roadmap correction (2026-12-16, at execution): (1) the 7 templates were inline template literals inside `PromptTemplate.fromTemplate()`
  calls, not exported symbols, so nothing is re-exported at the old place: the move commit puts them verbatim in
  `domain/prompts/templates.ts` and each call site keeps one line that names the constant. (2) The six output schemas
  were module-private; the parser table test imports them, so each gets an `export` keyword where it is (W5-04a still
  moves the evaluation ones). (3) The local parser keeps LangChain's parse-error text byte for byte, troubleshooting
  URL suffix included, because job failure reasons carry it; dropping it is a later deliberate change. (4) The format
  instructions come from `z.toJSONSchema(schema, { io: 'input' })` with every object closed
  (`additionalProperties: false`), which equals LangChain's output on all 6 schemas.

### W5-08 Uninstall `@langchain/core`
- Type: refactor; Size: ~10 plus lockfile; Deps: W5-07; Parallel: yes; OWNER-NOTIFY: no
- Files: `package.json`, `package-lock.json`.
- Verify: `STD`; `npm ls @langchain` empty; `scratch-stack.ps1 build`.
- Acceptance / Rollback: as goal / `REVERT`, `npm ci`.
- Roadmap correction (W5-08 executor, 2026-12-16): `npm ls @langchain` fails on npm 12 (`EINVALIDTAGNAME`: a bare
  scope is read as a package name with a tag), so the check is `npm ls @langchain/core` printing `(empty)` plus no
  `langchain` match in `npm ls --all --json`; both hold after the uninstall.

### W5-09 Dictionary ingest DB characterization (moved from W3-05)
- Type: refactor (tests only); Size: ~250 plus fixtures; Deps: D2, W4-01; Parallel: yes; OWNER-NOTIFY: no
- Goal: the DB half of tests F7, on a fresh schema that has the `extra_content` label.
- Files: `tests/db/dictionary-ingest.db.test.ts` (new), fixtures from W3-05.
- Steps: DB ingest twice (merge, then `merge_mark_missing` over 2 chunks) asserting lifecycle, `source_import_runs`
  and approved rows surviving.
- Verify: `STD` with `test:db`.
- Acceptance: pinned and green; must merge before W9-07b.
- Rollback: `REVERT`.
- Roadmap correction (orchestrator, 2026-12-16): this wave runs after W2-05b (D2), so it characterizes the post-W2-05b
  behaviour (approved and human_edited rows keep text and status on both paths) and covers
  `ingestSimpleVietnameseTranslations` as well as the `upsertDictionaryRecords` merge and `merge_mark_missing` runs,
  now including `FP`/`EC` pack keys (the `extra_content` label exists after W4-01). It extends W2-05a's seeds instead
  of writing new ones and does not repeat W2-05a's per-status protection cases.
- Roadmap correction (W5-09 executor, 2026-12-16): (1) Files: `tests/db/dictionary-ingest.db.test.ts` and
  `tests/fixtures/dictionary/ingest.expected.json` (new); "extends W2-05a's seeds" is done by moving W2-05a's
  `seedIngestRows` into `tests/db/seed-dictionary-ingest.ts` with one generalization (a list of (pack, status) specs,
  W2-05a's call as the default; non-BASE_GAME texts carry the pack name), so W2-05a's fixture stays byte-identical.
  The W3-05 CSV samples are not used: the ingest functions take already-mapped rows, and the browser CSV stage stays
  uncharacterized as the W3-05 correction says.
  (2) The dictionary ingest path writes no `sims_pack_type` value (pack keys are text in `lot51_string_sources` and
  `project_files`; only `syncSimsPacks` writes the enum), so FP/EC keys never needed W4-01; the test still runs on
  `FP01` and `EC01`. (3) One scenario: a merge source upload (unchanged, changed and new keys), a
  `merge_mark_missing` upload of one run over 2 chunks (nothing is marked before the final chunk; it marks only the
  left-out keys of the packs the run saw, so the unsent `EC01` pack stays active), then
  `ingestTranslationDictionaryPayload` and `ingestSimpleVietnameseTranslations` (a missing source is an orphan).
  Recorded after each step: source lifecycle, `source_import_runs` and seeded translation changes; at the end inserted
  translations, versions, suggestions, audit rows and queued jobs. Approved and human_edited rows keep text and status.

### D3 Deploy gate 3
- Type: ops (live deploy); Deps: every W4-*, W5-* row merged or skipped (W4-05 done); OWNER-NOTIFY: yes
- Steps: `DEPLOY`; status-sync docs PR.
- Acceptance: as D1; goldens unchanged on main.

## Phase 6: boundaries and ops hygiene

SPEC G5 (warn level), G7. Exit: 0 cycles; boundary lint warnings only on allowlisted files.

### W6-01 `contracts/` for workspace DTOs
- Type: refactor; Size: ~400 (mostly type moves); Deps: D3, W5-02, W5-06; Parallel: yes with W6-02, W6-05a-c, W6-06,
  W6-07a/b; OWNER-NOTIFY: no
- Goal: arch A12, hotspots M4, L4: workspace list, detail, approval and option DTOs declared once; one
  `normalizeDisplayStatus` and `getErrorMessage`.
- Files: `contracts/workspace.ts`, `contracts/workspace-options.ts` (new); in `app/workspace/page.tsx` the DTO types
  `WorkspaceListItem`, `WorkspaceDetail`, `WorkspaceMutationResponse` and the other response types declared before
  `SaveState`; `hooks/workspace/*`; type exports of `services/workspace.service.ts` and
  `services/translation-suggestions.service.ts`; `Dockerfile` (`COPY --from=builder --chown=nextjs:nodejs
  /app/contracts ./contracts`, unless an earlier wave added it).
- Verify: `STD`; W5-00's Dockerfile folder test green; on SCRATCH: `scratch-stack.ps1 build` + `up`, the worker log
  shows every queue registered, and `getJobCounts()` reads from the worker (output in the PR).
- Acceptance: page, hooks and services import one declaration; no runtime import from `contracts/` into `db`/services;
  the worker image contains `contracts/`.
- Rollback: `REVERT`.
- Roadmap correction (W6-01, 2026-12-25): the `Files` line named no home for `getErrorMessage`. The six service copies of
  hotspots M4 plus the ones in `workers/dictionary-reference-index.worker.ts` and `app/api/ollama/models/route.ts` now
  import one `getErrorMessage` from `lib/errors.ts`. `services/dictionary-reference-memory.service.ts` keeps its database
  error unwrapping as `getRootErrorMessage`. The copy in `scripts/ops/quality-translate-evaluate-run.ts` stays for
  W6-05a, which holds that file. `getErrorMessage` in `app/ai-tasks/page.tsx` reads a response payload and is a
  different function. No scope change: the goal already asks for one `getErrorMessage`.
- Split (W6-01, 2026-12-25, size budget): the approval DTOs go to **W6-01b**, a follow-up PR right after this one:
  `WorkspaceStatusMutationResult`, `WorkspaceBulkApproveResult`, `WorkspaceBulkApprovalRevertResult` and
  `WorkspaceBulkUnapproveResult` in `services/workspace.service.ts` build on payload types declared in
  `contracts/workspace.ts`, and the unused `WORKSPACE_DISPLAY_STATUSES` goes. Types only, no runtime change.

### W6-02 Full-translate run-state contract and `lib/runtime-paths.ts`
- Type: refactor; Size: ~300; Deps: D3; Parallel: yes with W6-01, W6-05a-c; OWNER-NOTIFY: no
- Goal: arch A11, deadcode F15, ops F5, SPEC default 15: one module for paths, JSON shape and `runId` normalization,
  used by route, worker and CLI; paths default to today's `.omx` locations.
- Files: `services/full-translate/run-state.ts`, `lib/runtime-paths.ts` (new), the route, worker and CLI that define
  the contract today (`app/api/workspace/full-translate/*`), `app/ai-tasks/page.tsx` readers if they hard-code paths.
- Verify: `STD`; a test writes a run-state file through the module and reads it with the old reader logic; on SCRATCH
  with run-state files copied (read-only copy) from the main checkout's `.omx` into the scratch web container's path,
  the AI tasks page lists them.
- Acceptance: one definition; existing run files readable.
- Rollback: `REVERT`.
- Roadmap correction (W6-02 executor, 2026-12-24): the Files line puts the whole contract under
  `app/api/workspace/full-translate/*`, but only the route side lives there (`shared.ts`, `route.ts`, `stop/route.ts`);
  the worker side is `workers/workspace-bulk-ai.worker.ts` (its own state and report dir constants, path helpers and
  `normalizeFullTranslateRunId`) and the CLI is `scripts/ops/full-game-automation-run.ts` (its own `StopRequest` type,
  dir constants, path helpers, stop-file readers and state writer). The wave edits those two files as well.
  `app/ai-tasks/page.tsx` hard-codes no run-state path (it reads `/api/workspace/full-translate`), so it is unchanged.
  The CLI's `RunState` stays in the CLI (it carries CLI-only fields); `writeRunState` takes the module's
  `FullTranslateRunState`, so the compiler checks that the CLI's shape still satisfies the readers' contract. The
  override is the env var `SIMS4_HUB_RUNTIME_DIR` (unset or blank: `.omx`). The text assert on the literal
  `path.join('.omx', 'state', 'full-game-automation-runs')` in `scripts/test-rag-quality-lab.ts`, and the three on the
  report file names and `stopRequestPath` that now live in the module, are replaced by the behavioural default-path
  test in `tests/full-translate-run-state.test.ts` (baseline 633 -> 629). The SCRATCH check
  needs no restore: `GET /api/workspace/full-translate` reads only the run-state files and BullMQ, and
  `docker-compose.scratch.yml` mounts no `.omx`, so the copies go in with `docker cp`. Scope, data safety and SPEC are
  unchanged.

### W6-03 Break service cycles, `madge` in CI
- Type: refactor; Size: ~200; Deps: W6-01; Parallel: yes with W6-05a-c..W6-08; OWNER-NOTIFY: no
- Goal: arch A5, A14, stack S6 first half: type edges go through `contracts/`, runtime cycle broken, review-signal
  constants move from `components/` to `domain/review-signals/` so the worker no longer imports UI code.
- Files: the cycle members reported by `npx madge --circular --extensions ts,tsx services lib workers`, review-signal
  modules, `.github/workflows/ci.yml` (madge step), `package.json` (devDependency `madge`).
- Verify: `STD`; madge reports 0.
- Acceptance: 0 cycles enforced in CI; `STD` includes madge from here on.
- Rollback: `REVERT`.
- Roadmap correction (2026-12-25, at execution): (1) madge without a tsconfig skips every `@/` import (140 files, 89
  skipped, 3 cycles); with `tsconfig.json` it sees 177 files and 4 cycles. The setting lives in `.madgerc` (new), so the
  `STD` command stays as written. (2) The runtime cycle `translation-suggestions -> rag-health -> ops ->
  translation-suggestions` is cut at its first edge: the memory-trust and RAG-quality queries move verbatim from
  `services/rag-health.service.ts` to `services/rag-memory-trust.service.ts` (new), which needs neither file.
  Audit A5 suggested changing `ops.service` instead; that also changes `scripts/ops/approved-quality-sweep.ts`, which
  W6-06 and W6-05b hold. (3) The type edges go through `contracts/translation-input.ts` (new) and the existing
  `contracts/workspace-options.ts`. (4) `components/workspace/review-signals.ts` moves whole, with its test, to
  `domain/review-signals/`: the thresholds and the pure function that uses them stay together; no importer of the old
  path is left, so it gets no re-export. (5) Item (2) is a narrow exception to the SPEC non-goal "No split of
  `rag-health`": only the memory-trust and RAG-quality block leaves the file, because it is the first edge of the
  runtime cycle; the rest of `rag-health` is not split. The PR moves in its first commit and changes in the second
  (SPEC constraint 1). Data safety is unchanged.

### W6-04 Boundary lint in warn mode with allowlist
- Type: ops; Size: ~150; Deps: W6-03; Parallel: yes with W6-05a-c..W6-11b; OWNER-NOTIFY: no
- Goal: SPEC dependency rules 1-7 as `no-restricted-imports` per folder at warn level; the allowlist lists today's
  violators (the `app/api` files importing `@/db` or `drizzle-orm`, others found).
- Files: `eslint.config.mjs`, `tests/architecture/boundary-allowlist.json` (read by the config).
- Verify: `STD`; `npx eslint .` warnings only on allowlisted files.
- Acceptance: a new violation outside the allowlist fails CI (`--max-warnings` tied to the allowlist count).
- Rollback: `REVERT`.
- Roadmap correction (W6-04, 2026-12-25, at execution): (1) Only allowlisted files get the rules at warn level; every
  other file gets them as errors, so `npx eslint .` already fails locally on a new violation. The allowlist maps each
  file to its number of violations; CI passes the sum to `--max-warnings`, and
  `tests/architecture/boundary-lint.test.ts` (new, not in the `Files` line, like the `ci.yml` lint step) fails when a
  count differs from the code. A wave that cleans a file removes its entry and edits neither `ci.yml` nor the config.
  CI also fails a PR that raises the total, and the test also counts a violation that a comment hides.
  (2) The patterns also cover `import()`, through `no-restricted-syntax`. (3) `contracts/` may use `import type` from
  `types/`, as `domain/` may (SPEC G4); rule 2 of AUDIT-SUMMARY does not name that folder. (4) SPEC G5 also forbids
  `next` in `services`, `lib`, `db` and `workers`; that is included. (5) Not expressed in lint: "through their facade"
  in rule 4 (the facades come with Phases 7 and 8). (6) Domain exception, as W5-02 asked: `domain/stbl/xml-codec.ts`
  alone may import `fast-xml-parser`. (7) Today's list has 24 files with 55 violations: 17 `app/api` files that import
  the DB, `app/api/workspace/approved-quality-audit/route.ts` (imports `scripts/`), and six files that no later wave
  clears, although W9-08 needs an empty list: `app/page.tsx`, `app/dashboard/page.tsx` and `app/packs/page.tsx` (server
  components that call a service), `contracts/workspace.ts` (two types from `lib/`), `lib/api-response.ts`
  (`next/server`) and `lib/knowledge-sync.manager.ts` (calls a service). They need a row before W9-08. Scope, data
  safety and SPEC constraints are unchanged.

### W6-05a `scripts/ops/_lib`: cli and hub-client, approval scripts
- Type: refactor; Size: ~350; Deps: D3 (W3-06, W5-06 inside); Parallel: yes with W6-01..W6-04; OWNER-NOTIFY: no
- Goal: ops F1, F11 (structure only): `scripts/ops/_lib/{cli,hub-client}.ts` built from the duplicated code with
  today's lenient parsing kept exactly (unknown flags still ignored).
- Files: `scripts/ops/_lib/cli.ts`, `scripts/ops/_lib/hub-client.ts` (new), the 5 approval ops scripts.
- Steps: one script per commit; W3-06 fixtures identical for every case including unknown flags.
- Verify: `STD`; W3-06 test unchanged.
- Rollback: `REVERT`.

### W6-05b `scripts/ops/_lib`: run-state and reports, remaining scripts
- Type: refactor; Size: ~350; Deps: W6-05a; Parallel: as W6-05a; OWNER-NOTIFY: no
- Files: `scripts/ops/_lib/{run-state,reports}.ts` (new), the remaining `scripts/ops/*.ts` that duplicate them.
- Steps / Verify / Rollback: as W6-05a.
- Dependency (W0-09d): `scripts/ops/reevaluate-fallback-scores.ts` is in `tests/architecture/untouched-writers.json`
  (`markLegacyFallbackScoresNotScored`, `characterizedBy: null`) and the CI check blocks added lines in the whole
  file. Either merge a DB characterization of that writer and set `characterizedBy` in an earlier tests-only PR, or
  leave this file out of the wave.
- Split (W6-05b, 2026-12-25, characterize-first rule): W3-06 pins only the flags of the scripts whose parser can be
  called, and nothing pinned the requests, state files and report files this wave moves. **W6-05b1** (tests only) adds
  `tests/ops-run-output.test.ts`: one small run of `main()` per script against fakes, with the hub requests, console
  lines, exit code and every file under `.omx` recorded in `tests/fixtures/ops-cli/run-output.json`. **W6-05b2** is the
  refactor; that fixture and the W3-06 ones stay unchanged in it.
- Roadmap correction (W6-05b, 2026-12-25): `scripts/ops/reevaluate-fallback-scores.ts` stays out of the wave (the
  second choice above). W6-05b2 waits for W6-06, which holds the env loader lines of the same scripts; the W6-06
  `Parallel` line already keeps the two apart.

### W6-05c Strict flag parsing in `scripts/ops/_lib/cli.ts`
- Type: behavior-change (unknown flags exit 2); Size: ~120; Deps: W6-05b; Parallel: yes; OWNER-NOTIFY: no
- Goal: SPEC default 7: `node:util parseArgs` `strict: true`; both `--x y` and `--x=y`; flag names, defaults and
  editor ids unchanged; write-by-default kept.
- Files: `scripts/ops/_lib/cli.ts`, `tests/ops-cli-flags.test.ts` fixture for the unknown-flag case.
  Scripts that still parse flags on their own after W6-05b, which a strict `cli.ts` alone does not reach (W6-05b,
  2026-12-25): `scripts/ops/glossary-impact-audit.ts` (whole parser, no run-output characterization yet: add a case to
  `tests/ops-run-output.test.ts` first), and the `readNumber` of `scripts/ops/approved-quality-sweep.ts` and
  `scripts/ops/evaluation-quality-review.ts`.
- Steps: before merge, confirm every outside caller in the W3-06 inventory uses only known flags (list in the PR).
  Same W0-09d dependency as W6-05b for `scripts/ops/reevaluate-fallback-scores.ts`.
- Verify: `STD`; W3-06 fixtures identical except the unknown-flag case, which now exits 2.
- Acceptance: all ops scripts reject unknown flags; outside callers verified.
- Rollback: `REVERT`.
- Roadmap correction (W6-05c, 2026-12-25): (1) the Verify line named only the unknown-flag case, but `strict: true` and
  the Goal also change these recorded cases: `--x=y` is now read (it was ignored), and a value flag without its value
  (`--x=` too), a switch with a value (`--dry-run=7`) and a stray argument exit 2. Every `--x y` case of a value flag
  and every default is unchanged. (2) The acceptance line covers all ops scripts, so the flag-free ones, `glossary-term-suggestions.ts` (it
  exited 1) and the two SCRATCH tools use `parseFlags` too. `reevaluate-fallback-scores.ts` stays lenient until W6-06c
  characterizes it; that wave then moves it to `parseFlags`. (3) `full-game-automation-run.ts` calls
  `buildApprovedWarningReviewReport()`, whose default argument parsed the command line of the run around it, so a strict
  parser would have ended the run halfway; the caller now passes the report path.

### W6-06 One env loader and redacted DB banner
- Type: refactor; Size: ~300; Deps: D3 (W3-06 inside); Parallel: yes with W6-01..W6-04 and W6-05c (not W6-05a/b:
  both edit dotenv entry points under `scripts/ops`); OWNER-NOTIFY: no
- Goal: ops F10, deadcode F16, SPEC default 14: one loader honoring `.env.local` exactly where `db/index.ts` does
  today; ops scripts print a redacted DB target (host and DB name only) to stderr, never stdout.
- Files: `lib/env-loader.ts` (new), `db/index.ts`, the entry points that call `dotenv` today (claim lists them).
- Verify: `STD`; W3-06 env test unchanged.
- Acceptance: one loader; every entry style resolves the same `DATABASE_URL` as before.
- Rollback: `REVERT`.
- Roadmap correction (W6-06, 2026-12-25): `scripts/etl/load-locale-strings.ts` and
  `scripts/ops/reevaluate-fallback-scores.ts` still import `dotenv/config` (the second also `lib/load-local-env.ts`) and
  print no DB banner: both are in `tests/architecture/untouched-writers.json` with `characterizedBy: null`, so the CI
  check blocks added lines. New wave **W6-06c** (row added in the next status sync; Deps: W6-06): a tests-only PR
  characterizes both writers, then a refactor PR moves them to `lib/env-loader-config.ts` and `printDbTarget()`, and a
  separate behavior-change PR moves `reevaluate-fallback-scores.ts` to `parseFlags` and drops its exemptions in
  `tests/ops-cli-flags.test.ts` and `tests/ops-run-output.test.ts` (the acceptance line of W6-05c).
- W6-06c notes (2026-12-30): (1) `lib/load-local-env.ts` is deleted with the refactor PR, its last importer was
  `reevaluate-fallback-scores.ts`. (2) The characterization (`tests/db/script-writers.db.test.ts`) pins three faults of
  that script as they are, each a behavior-change of its own: `--queue --dry-run` still queues and `--mark-not-scored`
  writes under a summary that says `dryRun: true`; `--report` is read but the report goes to the default path; a row
  whose best remaining score is a fraction ends `--mark-not-scored` with a failed query (`confidence_score` is an
  integer). (3) A fractional `--limit` is now rounded down, as in the other scripts on the shared `readNumber`.

### W6-06b Env loader: shell env wins over `.env.local`
- Type: behavior-change; Size: ~80; Deps: W6-06; Parallel: yes with W6-07a..W6-11b (not W6-05a/b, which edit dotenv
  entry points under `scripts/ops`); OWNER-NOTIFY: no
- Goal: `db/index.ts` and 10 scripts (2026-12-16) load `.env.local` with `dotenv.config({ path: '.env.local', override:
  true })`, so a value set in the shell (a `DATABASE_URL` pointing at TEST or SCRATCH, for example) is silently replaced
  by the file's value and the command runs against the database `.env.local` names. After W6-06 that rule lives in one
  place, `lib/env-loader.ts`; this wave drops `override: true` there, so the precedence is shell, then `.env.local`,
  then `.env`. SPEC default 14 governs W6-06 (the refactor keeps today's behaviour); this is the separate behaviour
  change it leaves room for.
- Files: `lib/env-loader.ts`, `tests/env-loader.test.ts` (the W3-06 cases whose expected value changes),
  `docs/ops/` env note if one names the old precedence (claim names it).
- Steps: one change commit; grep that no entry point still calls `dotenv.config` with `override` (W6-06 moved them all).
  Outside callers recorded by W3-06 (scheduled tasks under `Documents\ops`) are checked for a shell `DATABASE_URL` that
  differs from `.env.local`; any found is listed in the PR body, since it now wins.
- Verify: `STD`; the W3-06 env test shows the old (file wins) and new (shell wins) result for a shell-set
  `DATABASE_URL`; every case without a shell value resolves as before.
- Acceptance: no `override: true` left; a shell-set value is never replaced by `.env.local`.
- Rollback: `REVERT`.
- Roadmap correction (W6-06b, 2026-12-25): (1) removing `override: true` alone would let `.env` win over `.env.local`,
  because the loader read `.env` first; `loadEnvWithLocal()` now passes dotenv both paths, `.env.local` first. (2) Files
  also covers `tests/env-loader-equivalence.test.ts` (added by W6-06, compares the loader with the old calls) and one
  comment in `scripts/run-tests.mjs` that named the old rule. (3) "No `override: true` left" is about code: two tests
  keep the old calls as the "before" case. (4) One case without a shell value changes: the ETL scripts that the
  host-run knowledge-sync worker spawns inherit the `.env` values the worker loaded with `loadLocalEnvFile()`, so with
  both files present they now use the worker's database instead of the one in `.env.local`.

### W6-07a Worker registry table
- Type: refactor; Size: ~200; Deps: D3; Parallel: yes with W6-01..W6-06; OWNER-NOTIFY: no
- Goal: ops F13 (structure only): `run-worker.ts` builds its workers from a registry table; identical startup log
  lines, queue names, options and shutdown behaviour as today.
- Files: `run-worker.ts`, `workers/registry.ts` (new), `tests/worker-registry.test.ts` (new: registry entries equal
  today's queue names and options).
- Verify: `STD`; on SCRATCH the worker's startup log lines equal main's (diff in the PR).
- Rollback: `REVERT`.

### W6-07b Worker clean shutdown
- Type: behavior-change (shutdown); Size: ~150; Deps: W6-07a; Parallel: yes except with W6-08 (compose); OWNER-NOTIFY: no
- Goal: shutdown timeout; closes Redis and the DB pool; compose `stop_grace_period: 60s` and `init: true`.
  `maxStalledCount` unchanged (SPEC default 20).
- Files: `run-worker.ts`, `docker-compose.yml` (worker service keys), `docker-compose.scratch.yml`, a shutdown test
  with a fake worker.
- Verify: `STD`; on SCRATCH: start the worker, enqueue a short job on the probe queue `s4hub-probe` (a registry entry
  enabled only when `SCRATCH_PROBE_QUEUE=1`, absent from live env), `docker compose -p s4hub-scratch stop worker`,
  confirm the job finished or returned to the queue and the process exited inside the grace period.
- Acceptance: clean exit within 60 s; old behaviour (hard kill) shown in the test's first commit.
- Rollback: `REVERT`.
- Roadmap correction (2026-12-25): the compose keys also set the worker `command` to `node --import tsx run-worker.ts`
  instead of `npm run worker`. The `tsx` CLI sends SIGKILL to its child when the child does not answer SIGTERM within
  about 60 ms, so a busy worker is still killed at once with `init` and the grace period alone. Evidence in the SCRATCH
  worker container, one script that blocks the event loop for 300 ms at a time: `tsx` exits 143 after 77 ms and the
  handler never runs; `node --import tsx` runs the handler and exits 0. Extra files: `workers/registry.ts`,
  `workers/scratch-probe.worker.ts` (the probe queue), `tests/run-worker-shutdown.test.ts`,
  `tests/worker-registry.test.ts`, `Dockerfile` (two comments). The worker now listens on `s4hub-probe` on SCRATCH, so
  `scripts/ops/redis-auth-probe.ts` (W1-03) uses its own queue `s4hub-auth-probe`; the MCP `expectedWorkerCommand` hint
  names both commands.

### W6-08 Compose env anchor and env schema parity
- Type: ops; Size: ~150; Deps: W6-07b; Parallel: yes with W6-01..W6-06; OWNER-NOTIFY: no
- Goal: ops F7: `x-app-env` anchor with identical values; `PROCESS_QUEUES` and `ALLOW_LOCAL_DICTIONARY_WORKER` in the
  env schema; `.env.example` parity test.
- Files: `docker-compose.yml`, `lib/env.ts`, `.env.example`, `tests/env-example-parity.test.ts` (new).
- Verify: `STD`; `LIVE-COMPOSE config` (read-only) resolved env per service identical before and after (diff in the PR).
- Acceptance: as goal.
- Rollback: `REVERT`.

### W6-09a Delete dead UI files and `data/tokens.json`
- Type: refactor (dead code); Size: about 400 deletions; Deps: D3; Parallel: yes with W6-01..W6-08; OWNER-NOTIFY: no
- Goal: deadcode F6, F8 (first part).
- Files: the 7 dead UI files of deadcode F6, `data/tokens.json`, tests whose only target is a deleted file.
- Steps: per-file grep proves no importer; removed text asserts listed (shared rule exception); baseline lowered.
  If the deletions exceed about 400 lines, move files to W6-09c.
- Verify: `STD`; `npx knip` shows these files gone.
- Rollback: `REVERT`.
- Roadmap correction (W6-09a executor, 2026-12-24): the "7 dead UI files" of F6 include `lib/xml-dlc-parser.ts`,
  which W6-09b owns, and the other six plus `data/tokens.json` are 1,394 lines, not about 400 (`wc -l` on
  origin/main cc4d0e3). Per the step above, this wave deletes only the Token group: `components/editor/TokenMenu.tsx`,
  `components/editor/TokenProvider.tsx`, `lib/tokens.ts` and `data/tokens.json` (388 lines; their only importers are
  each other, `git grep` finds no other reference outside `docs/refactor/`, and no text assert targets them, so the
  baseline is unchanged). `components/CsvUploadPage.tsx`, `lib/csv-upload.ts` and
  `hooks/workspace/useWorkspaceInsights.ts` (1,006 lines) move to W6-09c. `data/` keeps four files, so the
  `Dockerfile` `COPY ... /app/data` still has a source. "F8 (first part)" in the Goal line and "F13" in W6-09b's
  Files line both mean the orphan ETL scripts of deadcode F8, which W6-09b owns; W6-09a has no F8 item.

### W6-09b Delete `xml-dlc-parser` and orphan ETL scripts
- Type: refactor (dead code); Size: about 400 deletions; Deps: D3; Parallel: yes with W6-09a; OWNER-NOTIFY: no
- Files: `xml-dlc-parser` (deadcode F6) and the orphan ETL scripts of deadcode F8; npm scripts for loaders that stay.
- Steps / Verify / Rollback: as W6-09a.
- Roadmap correction (2026-12-24, at execution): the Files line pointed at deadcode F13, which lists only untracked
  local files and `.agent/`; the orphan ETL scripts are deadcode F8. It now says F8. Per F6 (`lib/xml-dlc-parser.ts`),
  F8 (the three scripts) and a repo-wide grep at
  `origin/main` cc4d0e3 (no importer, npm script, test or doc reference), this wave deletes `lib/xml-dlc-parser.ts`,
  `scripts/parse_ini.ts`, `scripts/etl/check-table.ts` and `scripts/etl/import-glossary.ts`, and adds npm scripts
  `etl:load-string-contexts`, `etl:load-locale-strings` and `qa:bench-rag` for the loaders that stay.
  `embed-knowledge-base.ts` and `extract-glossary-candidates.ts` stay (F8: owner question; still read by
  `scripts/test-knowledge-sync-progress.ts`); `scripts/qa/check-glossary-violations.ts` is already gone. `csv-parse`
  (only user was `import-glossary.ts`) stays installed: removing it edits `package-lock.json`, which this wave does not
  claim; W6-09c owns the uninstall. `scripts/etl/glossary_candidates_final.csv` (367 lines, only reader was
  `import-glossary.ts`) is dead data; it moves to W6-09c by the size rule, which deletes it instead of moving it to
  `data/` as ops F18 suggests.

### W6-09c Delete remaining dead files, add `knip.json`
- Type: refactor (dead code); Size: ~150 plus deletions up to about 400; Deps: W6-09a, W6-09b; Parallel: yes;
  OWNER-NOTIFY: no
- Goal: deadcode F17, ops F18: empty `docker` file, stale cleanup audit, any overflow from W6-09a/b; `knip.json` with
  an informational CI step. Untracked local files stay (SPEC default 23). From W6-09b: delete
  `scripts/etl/glossary_candidates_final.csv` (dead data, not moved to `data/`) and uninstall `csv-parse`
  (`package.json`, `package-lock.json`; deadcode F8 line 161).
- Verify: `STD`; `npx knip` unused files = 0.
- Rollback: `REVERT`.
- Roadmap correction (W6-09c executor, 2026-12-25): the deletions are 1,551 lines, not "up to about 400" (`wc -l` on
  origin/main 4ca66e5), so the size rule splits the wave into three PRs. W6-09c1: the glossary CSV (367) and `csv-parse`.
  W6-09c2: `docker`, `docs/repo-cleanup-audit.md` (178), `hooks/workspace/useWorkspaceInsights.ts` (147) with its text
  assert in `scripts/test-glossary-status.ts`, its `tests/_lib/module-source.ts` key and its baseline count; `knip.json`,
  `knip` as a devDependency and the CI step. W6-09c3: `components/CsvUploadPage.tsx` (677) and `lib/csv-upload.ts` (182,
  imported only by that page). One file of 677 lines cannot fit the budget, so W6-09c3 needs an orchestrator size ruling
  before merge, like W2-01b. `npx knip` reports 0 unused files only after W6-09c3, with the W6-09c2 `knip.json` naming
  the entry files that default knip cannot see (the MCP server, spawned or hand-run scripts, `tests/db/setup.ts`).
  W6-10a and W6-10b depend on W6-09c1 and W6-09c2 only; W6-09c3 blocks only D4. The `knip.json` entries
  `embed-knowledge-base.ts` and `extract-glossary-candidates.ts` are provisional: the owner question of deadcode F8
  (are they still run by hand?) is open, so a "0 unused files" report does not prove these two are alive.

### W6-10a Delete dead exports: translation and suggestion services
- Type: refactor (dead code); Size: ~-250; Deps: W6-09c, W6-01; Parallel: yes with W6-10b; OWNER-NOTIFY: no
- Goal: deadcode F7 (the writers went in W0-11a/b): `getTranslationGroup`, `listTranslations`,
  `findDuplicateInstanceIds` in `services/translation.service.ts`; `getMemorySuggestionsForString`,
  `listTranslationSuggestions` in `services/translation-suggestions.service.ts`.
- Verify: `STD` with `test:db`; protection matrix expected JSON unchanged (no matrix row calls these readers).
- Rollback: `REVERT`.

### W6-10b Delete dead exports: dictionary, context, rag, lib, schema
- Type: refactor (dead code); Size: ~-350; Deps: W6-09c; Parallel: yes with W6-10a; OWNER-NOTIFY: no
- Files: the remaining deadcode F7 names: `ingestDictionaryPayload`, `formatHexDictionaryKey`,
  `getTranslationContext`, `formatDebugErrorResponse`, `getPackOptionByTag`, `suggestTabularColumns`,
  `getRagTrustLevel`, `buildRagEvidenceSummary`, `scheduleDictionaryReferenceRemoval`, `getDefaultDictionaryFallbacks`,
  `isDedicatedTranslationDraftModel`, `previewPronounNormalization`, `MIN_VECTOR_SIMILARITY`, `vectorDimensions`, and
  `parseTabularFile` in `lib/tabular-upload.ts`. The `combined` case of
  `tests/db/dictionary-ingest-protection.db.test.ts` with its fixture entry, and the `ingestDictionaryPayload` entry in
  `tests/architecture/untouched-writers.json`.
- Verify: `STD` with `test:db`.
- Rollback: `REVERT`.
- Roadmap correction (2026-12-24): (1) `parseTabularFile` lost its last caller with W6-09c3 and is deleted here.
  (2) W2-06 added a DB test case, `combined`, whose only target is `ingestDictionaryPayload`; it goes with the
  function. Its recorded fixture was identical to the `dictionary` case, which stays and runs the same parse and upsert
  through `ingestTranslationDictionaryPayload`, so no recorded outcome is lost. (3) With
  `scheduleDictionaryReferenceRemoval` gone, nothing queues the `remove` action of the dictionary reference queue; its
  worker branch stays, because this wave deletes exports only.

### W6-10c Remove `export` from in-file-only names
- Type: refactor; Size: ~120; Deps: W6-10a, W6-10b, W6-02 (it restructures `app/api/workspace/full-translate/shared.ts`,
  so the knip delta is computed on the right base); Parallel: yes; OWNER-NOTIFY: no
- Goal: the 60 in-file-only exports lose `export` (15 of them in `app/api/workspace/full-translate/shared.ts`; recount
  that file's names after W6-02).
- Verify: `STD`; knip unused exports dropped by at least 83 since W6-10a started.
- Rollback: `REVERT`.
- Roadmap correction (W6-10c executor, 2026-12-25): the list is now what `npx knip --include exports` reports, not the
  audit's 60 names. knip listed 107 value exports before W6-10a and 88 after W6-10b (4 of them in `shared.ts`, not 15).
  Every one was checked: none is imported anywhere, so the names that also appear in other files (separate copies,
  `assert.match` on a bare name, comments) lose `export` too. `scripts/etl/wiki-knowledge-utils.ts` also drops 9 unused
  re-exports from `lib/context-provider/wiki.ts`, which kept 6 in-file-only names of that file exported. Left exported:
  `JOB_STATUSES`, `TRANSLATION_SUGGESTION_STATUSES`, `WORKSPACE_EMPTY_REASONS` (`types/index.ts`; used only as types, so
  without `export` they are eslint warnings), `tokens` (`lib/design-tokens.ts`; the deprecation note of `adminTokens`
  points to it) and `scoreSims4Relevance` (`lib/context-provider/wiki.ts`; dead, not in-file-only: a later wave may
  delete it). `backfillTranslationContextTags` (`services/dlc-context.service.ts`) keeps it until a DB test characterizes
  that file: `scripts/check-untouched-writers.mjs` refuses any added line there. `SCRATCH_BASE_URL`, `SEED_FILE_SLUG`
  and `SEED_ROWS` in `scripts/ops/` also keep it: the two files are newer than the audit and W6-05c edits them at the
  same time. The 79 unused exported types are not part of this wave.

### W6-11a Wiki run fingerprint: extract both builders verbatim
- Type: pure-move; Size: block moves plus ~80; Deps: D3; Parallel: yes; OWNER-NOTIFY: no
- Goal: SPEC default 13, step 1 (arch A15): the route's and the archive service's fingerprint and bucket builders move
  verbatim into `domain/knowledge/wiki-run-fingerprint.ts` as two functions, with a test pinning each one's output.
- Files: `app/api/knowledge/wiki-runs/route.ts`, `services/wiki-run-archive.service.ts`,
  `domain/knowledge/wiki-run-fingerprint.ts` and its test (new).
- Verify: `STD`; `MOVE-CHECK`.
- Rollback: `REVERT`.

### W6-11b Wiki run fingerprint: one function including `namespaceScope`
- Type: behavior-change; Size: ~100; Deps: W6-11a; Parallel: yes; OWNER-NOTIFY: no
- Goal: SPEC default 13: both callers use one fingerprint that includes `namespaceScope`. Bucket logic stays as is
  (out of the default's scope). Knowledge runs only; no translation table is touched.
- Verify: `STD`; the test shows old outputs (two builders) and the new single output.
- Rollback: `REVERT`.

### D4 Deploy gate 4
- Type: ops (live deploy); Deps: every W6-* row merged or skipped (W6-06b included); OWNER-NOTIFY: yes
- Steps: `DEPLOY` (compose changes from W6-07b and W6-08 apply here; `LIVE-COMPOSE config` diff checked); status-sync PR.
- Acceptance: as D1; worker stops within the grace period on the post-deploy restart.

## Phase 7: god modules behind facades

SPEC G6, hotspots plans 2, 4, 6, 7, 8. Old files stay as barrels so no importer changes. Every wave: `STD` (madge
included), `MOVE-CHECK`, `MCP-CHECK`. Exit: no new file under `services/<context>/` over 1,000 lines; matrix, goldens
and MCP fixtures unchanged. Phase 8 waves may run beside Phase 7 under claims.

### W7-01 Workspace service: pure parts
- Type: pure-move; Size: block moves plus ~60; Deps: D4; Parallel: yes with W7-04..W7-07; OWNER-NOTIFY: no
- Files: from `services/workspace.service.ts`: `makeTargetRowId` through `getPageSize` into
  `services/workspace/row-id.ts`; `buildWorkspaceScopeWhere` and the SQL filter builders after it (up to
  `deriveWorkspaceDisplayStatus`) into `filters-sql.ts`; `deriveWorkspaceDisplayStatus` and `toWorkspaceListItem` into
  `list-item.ts`.
- Verify: `STD`; `MOVE-CHECK`; W3-03 SQL snapshots unchanged.
- Acceptance / Rollback: 23 importers unchanged / `REVERT`.
- Roadmap correction (W7-01 executor, 2026-12-25): (1) 23 files import the barrel today (21 under `app/api`, the
  bulk-AI worker, `scripts/release/export-package.ts`), not 21. (2) madge counts type imports as edges, so the types the
  moved code needs move with it: the filter types (`WorkspaceAiScoreFilter`, `WorkspaceListOptions`,
  `WorkspaceFilterScope`, `WorkspaceStatusFilter`, `WorkspaceSourceStateFilter`) into `filters-sql.ts` and
  `WorkspaceListItem` into `list-item.ts`; the barrel re-exports the ones it exported before. (3) Three interfaces and
  two functions that sit inside the named ranges but belong to later blocks stay in `workspace.service.ts`:
  `WorkspaceDictionarySyncResult`, `sanitizeExportFilename` and `resolveWorkspaceAssignment` (W7-02a),
  `WorkspaceFocusResolveInput` and `WorkspaceFocusResolveResult` (W7-02b). (4) `STD` includes `test:db`, and the phase
  header requires `MCP-CHECK`.

### W7-02a Workspace service: dictionary sync, export
- Type: pure-move; Size: block moves plus ~60; Deps: W7-01; Parallel: yes with W7-04..W7-07; OWNER-NOTIFY: no
- Files: from `scheduleSemanticRemovalBatch` up to `loadStblExportRows` into `services/workspace/dictionary-sync.service.ts`;
  from `loadStblExportRows` up to `listWorkspaceStrings` into `export.service.ts`.
- Verify: `STD` with `test:db`; `MOVE-CHECK`; `MCP-CHECK`; STBL goldens and W3-04 unchanged.
- Acceptance / Rollback: as above.
- Roadmap correction (W7-02a executor, 2026-12-25): (1) `scheduleSemanticRemovalBatch` and
  `summarizeSemanticScheduleResults` sit in the named range, but only the bulk delete, bulk approve, revert and bulk
  unapprove functions call them, so they stay in `workspace.service.ts` and move with the mutations (W7-03).
  (2) `resolveWorkspaceAssignment` serves the dictionary sync, the list/count/bulk-id queries (W7-02b) and two mutations
  (W7-03), so it goes with `WorkspaceAssignment` into `services/workspace/assignment.ts`; neither later file then has to
  import the dictionary sync. (3) `sanitizeExportFilename` and the export result types move into `export.service.ts`.

### W7-02b Workspace service: list/count queries, detail and focus
- Type: pure-move; Size: block moves plus ~60; Deps: W7-02a; Parallel: yes with W7-04..W7-07; OWNER-NOTIFY: no
- Goal: the block from `listWorkspaceStrings` up to `ensureWorkspaceTargetForRowId` is about 1,050 lines, over SPEC
  G6's 1,000-line cap for one file, so it lands in two files.
- Files: from `listWorkspaceStrings` through `listWorkspaceTranslationIdsForBulkScope` (up to `getWorkspaceStringById`)
  into `services/workspace/query.service.ts`; from `getWorkspaceStringById` through `resolveWorkspaceFocus` (up to
  `ensureWorkspaceTargetForRowId`) into `services/workspace/detail.service.ts`.
- Verify: `STD` with `test:db`; `MOVE-CHECK` (both files under 1,000 lines); `MCP-CHECK`; W3-03 list/count test
  unchanged.
- Acceptance / Rollback: as above.
- Roadmap correction (W7-02b executor, 2026-12-30): the exported types of these functions sit above the named ranges and
  move with them, because madge counts type imports as edges: `WorkspaceBulkFilterInput` and
  `WorkspaceBulkTranslationIdPage` into `query.service.ts`; `WorkspaceDetail`, `WorkspaceFocusResolveInput` and
  `WorkspaceFocusResolveResult` into `detail.service.ts`. The barrel re-exports all of them.

### W7-03 Workspace service: mutations (verbatim)
- Type: pure-move; Size: block moves plus ~60; Deps: W7-02b, W0-09c; Parallel: yes with W7-04..W7-07; OWNER-NOTIFY: no
- Goal: `ensureWorkspaceTargetForRowId` through `bulkUnapproveTranslations` into
  `services/workspace/mutations.service.ts`, transactions untouched (the W1-06 bulk-delete guard moves with it);
  `revertBulkApproval` copied, not "simplified".
- Verify: `STD` with `test:db`; `MOVE-CHECK` must show only moved blocks; `MCP-CHECK`; reviewer reads it against
  approved-row risk.
- Acceptance: matrix (W0-09a-c) and bulk-delete expected JSON unchanged.
- Rollback: `REVERT`.
- Roadmap correction (W7-03 executor, 2026-12-30): the named range is 996 lines; with its imports and private types one
  file would pass the 1,000-line cap of SPEC G6, so it lands in two. `ensureWorkspaceTargetForRowId`, autosave, approve,
  unapprove and `deleteWorkspaceString` go into `mutations.service.ts`; `bulkDeleteTranslations` through
  `bulkUnapproveTranslations`, with the semantic batch helpers W7-02a left behind, go into `bulk-mutations.service.ts`.
  The later waves that name `mutations.service.ts` for a bulk function (W8-03a, W8-10) find it in the second file.

### W7-04 Evaluation service: remaining split and `run-row`
- Type: pure-move; Size: block moves plus ~100; Deps: D4; Parallel: yes with W7-01..W7-03, W7-05..W7-07; OWNER-NOTIFY: no
- Goal: timeouts, context compaction, tie-break into `services/evaluation/*`; `processSingleEvaluation` from
  `workers/evaluation.worker.ts` into `services/evaluation/run-row.ts`; the worker only wires BullMQ (arch A6).
- Verify: `STD`; `MOVE-CHECK`; `MCP-CHECK`; W3-02 unchanged.
- Acceptance / Rollback: `evaluation.service.ts` keeps orchestrators plus barrel / `REVERT`.
- **Roadmap correction (split, characterize-first rule).** `processSingleEvaluation` and the evaluation job handler write
  protected rows through the evaluation and approval writers; `tests/architecture/untouched-writers.json` listed both
  with `characterizedBy: null`, and W3-02 covers only `services/evaluation.service.ts`. The whole move is also about
  1,760 moved lines, over the 1,500 cap. So the wave runs as three PRs: **W7-04a**, tests only:
  `tests/db/evaluation-worker.db.test.ts` runs jobs through the real worker on TEST and pins the outcome, progress, rows
  and queued jobs; **W7-04b**, the service: `services/evaluation/{timeouts,context-compaction,tie-break}.ts`, plus
  `workspace-drafts.ts` and `candidate-scoring.ts`, because the acceptance line leaves only the orchestrators and the
  barrel in `evaluation.service.ts`; **W7-04c**, the worker: `processSingleEvaluation` with its row helpers into
  `services/evaluation/run-row.ts` and the run-circuit Redis snapshot into `run-circuit.ts`. Both moves keep the W7-04a
  fixture unchanged and run `STD` with `test:db`.

### W7-05 Suggestions service split
- Type: pure-move; Size: block moves plus ~80; Deps: D4, W0-09c, W3-11; Parallel: yes with W7-01..W7-04, W7-06a/b,
  W7-07; OWNER-NOTIFY: no
- Files: `services/translation-suggestions.service.ts` into
  `services/suggestions/{workspace-options,scores,crud,bulk-approve}.service.ts`; for the recapture,
  `scripts/ops/seed-scratch-project.ts` and `scripts/ops/capture-mcp-route-shapes.ts` (the suggestion case only) and
  `tests/fixtures/mcp/route-shapes.json` (that key only).
- Steps: before the move, recapture the route-shape item the W0-13b correction left unpinned: on SCRATCH, the seeder
  adds one `ready` suggestion on its `read` row, and the capture of `GET /api/workspace/strings/:id/suggestions` then
  pins the `listWorkspaceOptions` item shape (first commit, from unchanged service code; every other key of the fixture
  stays byte-identical, or the seed change is made opt-in for that capture); then move; `MCP-CHECK` after the move
  compares against it.
- Verify: `STD` with `test:db` (W0-09b/c and W3-11 expected JSON unchanged); `MOVE-CHECK`; `MCP-CHECK`.
- Acceptance / Rollback: as plan 7 / `REVERT`.
- Roadmap correction (W7-05 executor, 2026-12-25): (1) About 2,350 lines move, over the 1,500 moved-line cap, so the
  wave is two PRs: W7-05a (route-shape recapture, `workspace-options` and `crud`) and W7-05b (`scores`,
  `bulk-approve`; the old file becomes the barrel). `listWorkspaceOptions` lives in `workspace-options.service.ts`, not
  in `crud` as plan 7 had it. (2) The seeder skips the ready suggestion under `--page-fixture`, because the `NET-CHECK`
  baselines were captured without it. It puts the suggestion on its `generate` row, not on `read` as written above,
  and the capture reads the suggestions route there: `GET /api/workspace/strings/:id` embeds the same options for the
  `read` row, so its key would have changed too. (3) The delegating-writers scan of
  `tests/architecture/untouched-writers.test.ts` did not follow a barrel, so every caller of a moved writer would have
  left the list; it now follows named re-exports. (4) `check-untouched-writers.mjs` asks that a test names the writer's
  module at the merge base, which no test can do for a file the PR creates; a moved entry with the same symbol and the
  same `characterizedBy` is now checked against the module it moved from. The PR that moves it also makes the test name
  the new module, so the check still passes for the next PR that edits that file. Scope, SPEC and data safety are
  unchanged.

### W7-06a Dictionary-reference service split: runs and reset
- Type: pure-move; Size: block moves plus ~60; Deps: D4 (W3-08, W0-08a, W6-03, W6-10b inside); Parallel: yes with
  W7-01..W7-05, W7-07; OWNER-NOTIFY: no
- Goal: plan 8, first half: run serialization, error classification, run upsert/progress/stop, queue and
  stop/resume/schedule into `services/dictionary-reference/runs.service.ts`; `normalizeResetSourceIds`,
  `removeDictionaryReindexQueueJobs`, `resetDictionaryVectorIndex` and reset availability into `reset.service.ts`.
  `DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION` stays in the file that keeps `buildDictionaryReferenceSourceHash`
  (`services/dictionary-reference/embedding-input.ts`); HNSW predicate literals untouched (db M4).
- Verify: `STD` with `test:db`; `MOVE-CHECK`; `MCP-CHECK`; W3-08 and `test:dictionary-reindex` unchanged.
- Acceptance / Rollback: 15 importers unchanged / `REVERT`.
- Roadmap correction (2026-12-25): two new service files alone would import the old file back, and `madge` (W6-03) fails
  on that cycle: `runs` needs the version constant, `normalizeLimit` and the locale config, and `reset` calls
  `clearDictionaryReferenceIndexFailures`. So this wave also moves, verbatim, the pure embedding-input block with the
  version constant into `embedding-input.ts` and the limit and locale helpers into `locale-config.ts` (both named in
  plan 8), and the clear function with its filter builder and failure summary into `failures.service.ts`. For W7-06b
  that leaves quarantine/record and failure list/retry for `failures.service.ts`, and the embedding calls, sync and batch
  reindex for `indexer.service.ts`. Same code, no importer changes.

### W7-06b Dictionary-reference service split: failures and indexer
- Type: pure-move; Size: block moves plus ~60; Deps: W7-06a; Parallel: as W7-06a; OWNER-NOTIFY: no
- Files: quarantine/record and failure list/retry into `failures.service.ts` (the clear function, its filter builder and
  the summary moved in W7-06a); the embedding calls, sync and batch reindex into `indexer.service.ts`.
  `embedding-input.ts` (source hash and version constant) and `locale-config.ts` stay as W7-06a left them.
- Verify / Acceptance / Rollback: as W7-06a.

### W7-06c Dictionary-reference service split: status and retrieval
- Type: pure-move; Size: block moves plus ~60; Deps: W7-06b; Parallel: as W7-06a; OWNER-NOTIFY: no
- Goal: added from the W7-06b review (2026-12-25). Plan 8 names two more files that no wave created, so
  `services/dictionary-reference-memory.service.ts` still held about 1,000 lines of code and SPEC G6 (a facade of
  re-exports) stayed unmet. Move the missing-reference diagnostics, index status, effective progress, operational
  status and coverage merge into `services/dictionary-reference/status.service.ts`; the exact lookup, the vector SQL
  builders, the lexical preflight and `getDictionaryReferenceMatches` into
  `services/dictionary-reference/retrieval.service.ts`. The old file keeps only re-exports; its export names and the HNSW
  predicate literals do not change.
- Verify / Acceptance / Rollback: as W7-06a, and the old file holds only `export ... from` statements.
- Roadmap correction (W7-06c executor, 2026-12-30): `getCurrentEmbeddingVersionFilter` has callers in both halves (the
  index status and the vector select). It moves next to the other source and embedding filters in `runs.service.ts`,
  which both new files already import, so neither half has to import the other.

### W7-07 Ollama service into `services/llm/`
- Type: pure-move; Size: block moves plus ~60; Deps: D4; Parallel: yes with W7-01..W7-06b; OWNER-NOTIFY: no
- Goal: plan 6 minus the pool change: `local-ai-priority`, `provider-config`, `chat-invoke`, `rerank`; pools moved
  verbatim.
- Verify: `STD`; `MOVE-CHECK`; `MCP-CHECK`.
- Acceptance / Rollback: 19 importers and 5 test scripts unchanged / `REVERT`.
- Roadmap correction (at 09142e1): the pools need a file of their own, `services/llm/slot-pool.ts` (hotspots plan 6
  names it, this section did not). `createTimeoutFetch` and `createOllamaFetch` go to `provider-config`, not to
  `chat-invoke` as in plan 6: the chat slot calls `createOllamaFetch` through `unloadEmbeddingModelBeforeChat`, so with
  plan 6's cut `slot-pool` and `chat-invoke` would import each other and `madge` would report a cycle.

### W7-08 `createSlotPool`
- Type: refactor; Size: ~300; Deps: W7-07; Parallel: yes with W7-01..W7-06b; OWNER-NOTIFY: no
- Goal: hotspots M3: one pool with the enqueue strategy (priority or FIFO) as config; `createRateLimiter`; wrappers and
  `get*SlotSnapshot` exports keep their names.
- Files: `services/llm/*` pool modules.
- Verify: `STD`; W3-07 test unchanged.
- Acceptance: four copies gone; order, timeout and abort identical.
- Rollback: `REVERT`.
- Roadmap correction (at da25b86): the wave is three PRs. (1) The W3-07 test stubs the Redis limiter so that it always
  admits, so no merged test covered the wait path that `createRateLimiter` rewrites: **W7-08a** pins it first, together
  with the refusal texts and the reading of the limits, in `tests/slot-pool-rate-limit.test.ts` (no product code). (2)
  The refactor itself changes about 620 lines, over the size budget, because the removed copies count: **W7-08b** adds
  `createSlotPool` and moves the Ollama chat and OpenModel pools onto it, one per enqueue strategy; **W7-08c** moves
  the 9Router and RAG pools and adds `createRateLimiter`. Both tests stay unchanged in b and c.

### W7-09 `evaluateWorkspaceOptionsBatch` phases
- Type: refactor; Size: ~300; Deps: W7-04; Parallel: yes; OWNER-NOTIFY: no
- Goal: split the 600-line function into private `prepare -> llmPass -> retryPass -> reconcile` in the same file.
- Files: `services/evaluation.service.ts` (that function only).
- Verify: `STD`; W3-02 snapshots unchanged.
- Acceptance / Rollback: as goal / `REVERT`.
- Roadmap correction (split, 2026-12-25): W3-02 does not reach the branches this wave touches: a skipped retry, the
  option limit, a forced manual review, a passed row deadline, a deadline that runs out between two attempts, the safety
  fallback and the queue callbacks. The function is also one closure of about 170 lines inside a block, so its
  re-indentation alone is about 340 changed lines. The wave runs as three PRs: **W7-09a**, tests only: replay cases for
  those branches in `tests/evaluation-flow.test.ts`, with new keys in `tests/fixtures/llm/eval-workspace.expected.json`
  (existing keys byte-identical); **W7-09b**: `prepare` and `reconcile` become private functions and the counters move
  into one `progress` object, the closure stays in place; **W7-09c**: the closure becomes the private `llmPass` and the
  retry block `retryPass`, both moved with only their indentation and call names changed. b and c leave the W7-09a
  fixture unchanged and run `STD` with `test:db`, `MOVE-CHECK` and `MCP-CHECK` (phase header).

### W7-10a Ops library parts into `services/ops/`
- Type: pure-move; Size: block moves plus ~100; Deps: W7-03, W7-05; Parallel: yes with W7-08, W7-09; OWNER-NOTIFY: no
- Goal: arch A11, A14, ops F6 (structure only): the library parts of `scripts/ops/approved-quality-sweep.ts` and
  `scripts/ops/full-game-automation-run.ts` move verbatim into `services/ops/{approved-quality-sweep,full-game-automation}.ts`
  with typed option objects; the CLIs keep parsing flags and call them. The worker still spawns `npm` (unchanged).
- Verify: `STD`; `MOVE-CHECK`; W3-06 flag fixtures unchanged.
- Rollback: `REVERT`.
- Roadmap correction (W7-10a executor, 2026-12-30): (1) `services/` may not import `scripts/` (dependency rule 7), so what
  the library parts use moves too: the shared helpers `_lib/{reports,hub-client,run-state}.ts` (the old files re-export
  them) and the library part of `scripts/ops/approved-warning-review.ts`, which the full-game run calls. (2) That is about
  2,600 moved lines, over the 1,500 cap, so the wave is two PRs: **W7-10a1** the quality sweep with `reports.ts`,
  **W7-10a2** the full-game run with the warning review, `hub-client.ts` and `job-polling.ts` (from `run-state.ts`;
  `services/full-translate/run-state.ts` already has that name). (3) The library part of the sweep alone is over the
  1,000-line cap of SPEC G6, so it lands in two files: the read-only scan in `approved-quality-audit.ts` and the
  repair run with its report in `approved-quality-sweep.ts`. (4) The CLIs re-export the names their importers use, so no
  importer changes, except `app/api/workspace/approved-quality-audit/route.ts`: it now imports the service, and its entry
  leaves `boundary-allowlist.json`. (5) `STD` includes `test:db`, and the phase header requires `MCP-CHECK`.

### W7-10b Worker calls typed ops functions instead of spawning `npm`
- Type: behavior-change (process model); Size: ~300; Deps: W7-10a, D4 (W6-02, W6-05c inside); Parallel: yes;
  OWNER-NOTIFY: no
- Goal: rule 7: `workers/workspace-bulk-ai.worker.ts` calls the typed function instead of
  `npm run ops:full-game-automation-run` with 20 untyped flags.
- Files: `workers/workspace-bulk-ai.worker.ts`, `tests/workspace-bulk-ai-worker.test.ts` (new).
- Verify: `STD`; the test maps every job-data field to the typed options and asserts they equal what the old argv
  parsed into (parity over all 20 flags, first commit records the argv); on SCRATCH (dead LLM URLs) one bulk-AI job on
  the seeded project through the worker and one CLI run with the same options produce the same report JSON minus
  timings. The CLI run follows "HTTP captures and ops runs against SCRATCH": run from this wave's worktree with
  `--base-url http://127.0.0.1:3100` and `DATABASE_URL` set to SCRATCH (never the CLI default
  `http://localhost:3000`, the live web).
- Acceptance: no `spawn('npm'` in `workers/`.
- Rollback: `REVERT`.
- Roadmap correction (W7-10b executor, 2026-12-30): (1) The child process also gave the worker its cancel (`SIGTERM`)
  and its progress lines (stdout), which a function call does not, so `runFullGameAutomation` takes a `log` callback and
  an `AbortSignal`. The run checks the signal before each hub call, at each job poll and inside the approved-row audit.
  (2) That is over the size budget with the worker change, so the wave is two PRs: **W7-10b1** the two hooks in
  `services/ops/full-game-automation.ts` (and the signal of `approved-warning-review.ts`), unused by any caller,
  **W7-10b2** the worker. (3) The argv builder lives in `lib/full-translate-args.ts` since W1-04; `lib/` may not import
  `services/` (dependency rule 3), so its typed successor is `services/full-translate/run-args.ts` and the old file goes.
  (4) Text asserts on the argv strings in `scripts/test-evaluation-guards.ts` and `scripts/test-rag-quality-lab.ts` are
  replaced by the parity cases of the new test.

### W7-11 Batch-translate cancel and failure mark only not-yet-applied rows
- Type: behavior-change; Size: ~120; Deps: D4; Parallel: yes with W7-01..W7-10b (no shared file); OWNER-NOTIFY: no
- Goal: the W1-07 follow-up deferred in #98. In `workers/batch-translate.worker.ts` the job applies its results row by
  row (`applyBatchGeneratedSuggestion`, with `assertJobNotCancelled` before each); on cancellation or failure both
  `catch` branches call `markBatchTranslationFailure` for every row of the job, so rows whose result was already
  applied are set back to `needs_review` and their fresh `evaluationReason` is replaced by the failure text (W1-07
  already keeps approved and human_edited rows out of that update).
- Files: `workers/batch-translate.worker.ts` (the apply loop and both `catch` branches), a worker test with a stubbed
  service (new, `tests/batch-translate-worker.test.ts`) or a DB case if the stub cannot reach the branches.
- Steps: one change commit. The apply loop records the ids it applied; both branches mark only the job's rows not in
  that set. The `stopped` progress update and `job.discard()` stay as they are.
- Verify: `STD` with `test:db`; the test cancels after the second of four applied rows and fails after the second, and
  shows the old outcome (all four marked) and the new one (two marked, the applied two keep their status and
  `evaluationReason`); `MCP-CHECK` (phase header).
- Acceptance: a cancelled or failed batch never demotes or relabels a row whose result it applied.
- Rollback: `REVERT`.
- Roadmap correction (W7-11 executor, 2026-12-25): the wave is two PRs. `scripts/check-untouched-writers.mjs` blocks
  added lines in `workers/batch-translate.worker.ts` until a merged test characterizes it. W7-11a adds
  `tests/db/batch-translate-worker.db.test.ts` with the old outcome (all four rows marked) and sets `characterizedBy` of
  the worker's entry in `tests/architecture/untouched-writers.json`; W7-11b changes the worker and the expectations. The
  test is the DB case, because importing the worker opens its Redis connection and the service writes the compared rows.
- Roadmap correction (W7-11b, 2026-12-25): the queue retries a failed job (`attempts: 3` in `lib/queue.ts`), so a set held
  in memory is empty in the next attempt, and an attempt that fails before it applies anything would still mark the rows
  of the attempt before it. The applied ids are therefore kept in the job data: `lib/queue.ts` joins the Files line for
  one optional field, `appliedTranslationIds`, on `WorkspaceBatchTranslateJobData`.

## Phase 8: hardening of destructive and exposed paths

SPEC G8, track H. Every `security-fix` title starts with `Harden:`, carries a test of old versus new behaviour, and
changes nothing else. MCP tool contracts: only new optional arguments (`MCP-CHECK`). Gate: D4; Phase 7 and Phase 8
run side by side under claims. No MCP tool calls bulk delete (the MCP deletes are `sims4_glossary_delete` and
`sims4_workspace_delete_suggestion`), so W8-03a/b add no tool arguments.

### W8-02 Bulk delete archive table
- Type: db-schema (additive); Size: ~120; Deps: D4; Parallel: yes with W8-04..W8-09 (journal: no other open
  migration); OWNER-NOTIFY: yes
- Goal: SPEC default 10: an additive archive table for deleted `translations` rows and their `translation_versions`.
- Files: `db/schema/**` (new table), generated migration (create only), `tests/fixtures/db/live-schema-objects.json`
  (the new table's objects, see the W0-08b correction), known-gaps unaffected.
- Steps: `D-PROC` "before merge" rehearsal; after merge `D-PROC` "after merge". The tracking-issue status `merged` is
  posted only after the live read-back.
- Verify: `STD`; CI generate-empty check; rehearsal and read-back outputs.
- Acceptance: approved checksum identical; table exists on fresh and live.
- Rollback: inside the `D-PROC` `FREEZE` window (before its `FREEZE` step 7b): `DB-ROLLBACK`, then `REVERT`. After unfreezing:
  fix-forward (`REVERT` of the app code that uses the table, if any; the empty additive table stays), per
  `DB-ROLLBACK` "After unfreezing".

### W8-03a Bulk delete archives rows and versions in the same transaction
- Type: security-fix; Size: ~250; Deps: W8-02 (live-applied), W7-03; Parallel: yes with W8-04..W8-09; OWNER-NOTIFY: no
- Goal: deleted rows and their versions are copied to the archive inside the delete transaction; the filter path
  schedules semantic removal like the id path.
- Files: `services/workspace/mutations.service.ts` (bulk-delete functions), `tests/db/bulk-delete.db.test.ts`.
- Verify: `STD` with `test:db` (archived rows equal deleted rows; recorded semantic-removal jobs on both paths);
  `MCP-CHECK` (the default SCRATCH `restore` migrates the copy to main, so the W8-02 table exists there).
- Rollback: `REVERT` (archive table stays; harmless).
- Note (W1-11): the id-based delete (`bulkDeleteTranslations`) and `deleteWorkspaceString` already refuse approved and
  human_edited rows with a `ValidationError` since W1-11, so the archive here covers unprotected rows and the
  `includeApproved: true` scope path; this wave keeps that refusal.
- Roadmap correction (W8-03a executor, 2026-12-30): (1) the bulk-delete functions are in
  `services/workspace/bulk-mutations.service.ts` since W7-03. (2) The copy itself lands in a new file,
  `services/translation-archive.service.ts`, so W8-14 calls the same function from `project.service.ts`. (3) The scope
  delete now locks its rows before it copies them: in one statement with the DELETE, the copy would miss a version that
  an edit committed while the delete waited for its row. (4) `tests/fixtures/request-actor-routes.expected.json` (W8-13a)
  gains the two removal jobs of its scope-delete case, and `tests/workspace-scope-where.test.ts` now pins the scope
  `WHERE` on the lock and the locked ids on the archive and the DELETE. (5) `deleteWorkspaceString` (one unprotected row) still deletes
  without a copy; it is no bulk delete, so SPEC default 10 does not cover it. (6) The archive holds the rows and their versions only, as
  SPEC default 10 says: `translation_suggestions` (human drafts included) and `translation_lint_dismissals` rows go with
  the delete through `ON DELETE CASCADE` and have no copy. Keeping them needs a new column and migration (follow-up).
  (7) Both delete paths wait for `scheduleSemanticRemovalBatch` after the commit; with Redis down that wait has no limit
  (`maxRetriesPerRequest: null`), as in every caller of `queueSemanticJob`. A time limit belongs there (follow-up).

### W8-03b Bulk delete confirmation token, UI sends it
- Type: security-fix; Size: ~250; Deps: W8-03a; Parallel: yes with W8-04..W8-09 except page claims; OWNER-NOTIFY: no
- Goal: `scope: "all"`, and `includeApproved: true`, require a server-issued confirmation token; the workspace UI
  requests and sends it.
- Files: `app/api/workspace/strings/bulk-delete/route.ts`, the service, `app/workspace/page.tsx` (the bulk-delete
  handler and `handleDelete`, the single-row delete dialog), tests.
- Verify: `STD` with `test:db`; `npm run build`; `MCP-CHECK`; on SCRATCH: bulk delete with `scope: "all"` from the UI
  succeeds with the token and the route refuses without it.
- Rollback: `REVERT`.
- Note (W1-11): id-based deletes of approved or human_edited rows are already refused since W1-11 (the follow-up W1-06
  left for this wave), and W1-11 updated both bulk-delete confirm texts to say protected rows are kept or refused; the
  token here gates only `scope: "all"` and `includeApproved: true`.
- Roadmap correction (orchestrator, 2026-12-16): `handleDelete` (single-row delete in the editor pane) still opens a
  `delete-translation` confirm that says the string and its version history are deleted for good, even on an approved
  or human_edited row that the server refuses since W1-11 (400). The dialog warns and offers no delete for those rows
  (detail status read client-side), so the UI matches the server; the server refusal stays the authority.
  `app/workspace/page.tsx` is about 8,480 lines on 2026-12-16 (the audit's 8,358 is stale); anchor on `handleDelete`
  and `handleBulkDelete`, not line numbers.
- Roadmap correction (W8-03b executor, 2026-12-30): (1) the token comes from a new route,
  `POST /api/workspace/strings/bulk-delete/confirmation`; it takes the body of the delete, deletes nothing and answers
  with the token and the counts the dialog shows. Both routes read one schema (`bulk-delete/scope-schema.ts`). (2) The
  check is in the service (`services/workspace/bulk-delete-confirmation.ts`), so no other caller can skip it. The token is
  signed with `ADMIN_SESSION_SECRET` (`getSessionSecret` is exported for it), holds for 10 minutes and names the actor, the
  resolved file, the filters, `includeApproved` and the rows (count and a digest of their ids); any other set of locked rows
  refuses the delete with 409 `CONFIRMATION_REQUIRED` and rolls back. No table and no Redis key: the rows of a used token
  are gone, and a re-import gives them new ids.
  (3) Not changed, older than this wave: the page also offers display statuses (`draft`, `ai_suggested`,
  `not_translated`) as status filter, and the delete schema takes only `TRANSLATION_STATUSES`, so "select all" plus delete
  under one of those filters answers 400 and deletes nothing (follow-up). (4) The delete applies only file, status and
  search. The page refuses a whole-scope delete under a source, AI score or content filter, and in vanilla unless exactly
  one pack is selected (before, it deleted from the default pack file whatever packs were shown); an unknown filter key
  answers 400.

### W8-04 Move `migrate-imports` logic into `services/workspace/`
- Type: pure-move; Size: block moves plus ~60; Deps: W7-03; Parallel: yes with W8-02..W8-03b, W8-06a..W8-09;
  OWNER-NOTIFY: no
- Files: `app/api/workspace/migrate-imports/route.ts`, `services/workspace/migrate-imports.service.ts` (new).
- Verify: `STD` with `test:db`; `MOVE-CHECK`; W0-09b `migrate-imports` case unchanged.
- Rollback: `REVERT`.

### W8-05 `migrate-imports` protects `human_edited`
- Type: security-fix; Size: ~80; Deps: W8-04; Parallel: yes; OWNER-NOTIFY: no
- Goal: arch A3, SPEC default 9: the guard uses `isProtectedStatus`.
- Files: `services/workspace/migrate-imports.service.ts`, W0-09b expected JSON (the `human_edited` case only).
- Verify: `STD` with `test:db`; matrix case flips for `human_edited` only.
- Rollback: `REVERT`.
- Roadmap correction (W8-05 executor, 2026-12-30): the W0-09b `migrate-imports` case cannot show the flip by itself. It
  has a row to repair in every status, and the repair UPDATE of an unprotected row still fails (a JS `Date` in a raw
  `sql` template, see the W0-09b note), so the route answers 500 before and after this wave; only the refused row in the
  recorded message changes, from `human_edited` to `ai_translated`. A second case with import versions of the protected
  rows only shows the change: 500 before; now 200, both rows kept byte for byte and counted in `approvedSkippedCount`
  (the name stays, HTTP shapes are frozen), and their import texts saved as suggestions. The UPDATE repeats the check in
  its `WHERE`. The `Date` bug is left alone: its fix would let the route overwrite
  unprotected rows for the first time, which is its own decision.

### W8-06a Required session secret and server-side expiry
- Type: security-fix; Size: ~200; Deps: D4; Parallel: yes with W8-02..W8-05, W8-07..W8-09; OWNER-NOTIFY: yes (live
  step in D5)
- Goal: security M1, M2 (part): no fallback secret outside tests; `ADMIN_SESSION_SECRET` required (min 32) in the env
  schema; server-side expiry for every token.
- Files: `lib/admin-session.ts`, `lib/env.ts`, `instrumentation.ts` (new), `docker-compose.yml` (the
  `ADMIN_SESSION_SECRET` line in `x-app-env`), `.env.example`, `README.md`, `scripts/run-tests.mjs` (a forced test
  value), `tests/proxy-auth.test.ts`, `tests/env-example-parity.test.ts`, `tests/compose-safe-defaults.test.ts`.
- Steps: the D5 owner generates and sets `ADMIN_SESSION_SECRET` in the live `.env` at `DEPLOY` step 3, before the
  step-4 `LIVE-COMPOSE config` (never printed), and always before the root checkout moves to a main that contains this
  wave; the notice says existing sessions log out once.
- Verify: `STD`; proxy test extended (expired token 401; missing secret fails startup outside tests); on SCRATCH: login,
  then an expired token is refused.
- Rollback: `REVERT`.
- Roadmap correction (2026-12-25): the Files line named only the session module, `lib/env.ts`, `.env.example` and the
  proxy test. That cannot make a missing secret fail the startup of `web`: `proxy.ts` never imports `lib/env.ts`
  (security M1), and the standalone server loads it only with the first route that needs it. `instrumentation.ts` now
  loads it at server start and exits on an invalid one (the worker already did), and compose requires the key like
  `ADMIN_PASSWORD`, so a deploy without it stops at `LIVE-COMPOSE config`, before a container is replaced. A session
  without "remember" lasts 12 hours (security M1). From this merge on, host scripts that load `lib/env.ts` need the
  key in `.env` too. So does every compose command run from a checkout with this file, also for one service:
  `backup-db.ps1 -StartDb` (task `Sims4Hub-DbBackup`) runs `docker compose up -d db` in the root checkout when
  `sims4-db` is down, and that fails without the key. The running older image ignores the extra key.

### W8-06b Login throttling and constant-time compare
- Type: security-fix; Size: ~150; Deps: W8-06a; Parallel: as W8-06a; OWNER-NOTIFY: no
- Goal: security M1, M2 (rest): failure counter on login and Basic auth; constant-time compare.
- Files: the session/auth modules, `tests/proxy-auth.test.ts`.
- Verify: `STD`; throttled after N failures; compare uses `timingSafeEqual`.
- Rollback: `REVERT`.

### W8-07 `runId` validation and dead route removal
- Type: security-fix; Size: ~250; Deps: D4 (W6-02 inside); Parallel: yes with W8-02..W8-06b, W8-08, W8-09; OWNER-NOTIFY: no
- Goal: security M4, M6, L1, L6: `runId` regex in the run-state module (API and worker); delete the GET embed
  start/stop route and `debug/seed` after grepping MCP, UI and ops for callers (the deprecated
  `translations/override` route and `overrideTranslation` were already removed by W1-09).
- Files: `services/full-translate/run-state.ts`, the routes named, route tests.
- Verify: `STD`; `MCP-CHECK`; route tests for invalid `runId` (400).
- Rollback: `REVERT`.
- Roadmap correction (W8-07 executor, 2026-12-25): (1) M4 is already done: run-id-paths #226 (live since D4) put
  `RUN_ID_PATTERN` into the path helpers of `run-state.ts` that the API and the worker share, and
  `tests/full-translate-run-id.test.ts` holds the 400 tests, so this wave does not touch `run-state.ts`. (2) The embed
  route was the only importer of `lib/knowledge-sync.manager.ts`, so that file goes too; embedding runs through
  `POST /api/etl/knowledge-sync` and its worker. This also clears that file's boundary-allowlist entry, which the
  W6-04 note says needed a row before W9-08. (3) Together the deletions are over the size rule, so the wave is two PRs:
  W8-07a (embed route and manager), then W8-07b (`debug/seed`, its W3-10 cases and its `untouched-writers.json`
  entries). Scope, data safety and SPEC constraints are unchanged.

### W8-08 Image optimizer and security headers
- Type: security-fix; Size: ~80; Deps: D4; Parallel: yes; OWNER-NOTIFY: no
- Goal: security L2, L8, stack S9, SPEC default 17: `unoptimized` on both `<Image>` uses, remove `**` remote patterns,
  delete the dead Server Actions limit, add security headers in `next.config`.
- Files: `next.config.*`, the two components using `<Image>`.
- Verify: `STD`; `npm run build`; headers checked with a request against SCRATCH web.
- Rollback: `REVERT`.

### W8-09 MCP bulk-destructive gate, password from passed env
- Type: security-fix; Size: ~150; Deps: D4; Parallel: yes; OWNER-NOTIFY: no
- Goal: security M5, SPEC default 18: `SIMS4_MCP_ENABLE_BULK_DESTRUCTIVE` gates bulk unapprove, deletes and resets,
  defaulting to `SIMS4_MCP_ENABLE_WRITES` (tool list unchanged until set); the password is read from the passed env;
  the `.env` walk stays as a fallback that logs a warning, and is removed in W9-09.
- Files: `mcp/sims4-hub-mcp-server/src/index.ts`, `mcp/sims4-hub-mcp-server/src/http-client.ts` (the `.env` walk:
  `readRepoEnvValue('ADMIN_PASSWORD')`), its tests.
- Verify: `STD`; `MCP-CHECK` (both `tools-list` snapshots unchanged with the new flag unset); a test with the flag
  set to `0` and writes `1` shows the gated tools refusing.
- Rollback: `REVERT`.

### W8-10 Set-based guarded bulk approve and unapprove
- Type: behavior-change; Size: ~300; Deps: W7-03, W7-05, W3-11; Parallel: yes with W8-04..W8-09 under claims;
  OWNER-NOTIFY: no
- Goal: db M2: one guarded statement per bulk operation, using `revertBulkApproval`'s WHERE pattern; output (versions,
  audit rows, recorded semantic jobs) identical to the matrix except atomicity.
- Files: `services/workspace/mutations.service.ts` (bulk approve and unapprove), `services/suggestions/bulk-approve.service.ts`,
  `tests/db/bulk-approve-concurrency.db.test.ts` (new).
- Verify: `STD` with `test:db`; matrix expected JSON unchanged; the concurrency test shows no partial approval (first
  commit shows today's partial outcome).
- Rollback: `REVERT`.
- Roadmap correction (2026-12-30, W8-10). (1) After W7-03 both functions are in
  `services/workspace/bulk-mutations.service.ts`, not `mutations.service.ts`. (2) `services/suggestions/bulk-approve.service.ts`
  (approve-best) stays as it is. SPEC G8 and `db M2` name bulk approve and unapprove only, `db M2` calls approve-best
  non-atomic across rows by design, and since W8-11 each of its approvals is one `UPDATE` that checks the status. One
  statement for all rows would change its recorded output: `tests/fixtures/approve-best.expected.json` pins the audit
  rows of a history option as created, approved, created, approved, and pins that a missing suggestion is skipped while
  other rows are approved. (3) A race never left a partial approval in these two functions: the transaction failed as a
  whole on the unique `(translation_id, version)`. The first commit pins that. Now the call waits for the other writer,
  checks the status again, skips a row that no longer qualifies and writes the rest. (4) The status check and the row
  locks are in one `SELECT ... FOR NO KEY UPDATE`, because `previousStatuses` needs the status before the `UPDATE`; the
  write is one `UPDATE` of the locked rows.

W8-11 of revision 3 moved to Phase 1 as W1-07; revision 6 reuses the id for the wave below.

### W8-11 Harden: approve paths re-check status in the UPDATE
- Type: security-fix; Size: ~250; Deps: W7-05, W3-11; Parallel: yes with W8-02..W8-09, W8-13, W8-14 under claims (not
  W8-10 or W8-12: same functions); OWNER-NOTIFY: no
- Goal: two holes with one fix, SPEC default 24. (1) Strict auto-approve race: `finalizeWorkspaceOptionEvaluations`
  reads the row's `status`, then awaits the LLM tie-break judge (`resolveTieWithLlmJudge`), then calls
  `autoApproveWorkspaceOption`; the `UPDATE` in `approveTranslationSuggestion` matches on `id` only, so a row a reviewer
  approved or edited during the judge call is overwritten (the W1-10 guard checks the stale read). (2) Approve-best:
  `bulkApproveHighestScoredTranslations` skips only `approved` rows, so it approves over `human_edited` drafts; the
  orchestrator decided it skips them unless `forceApprove`, as W1-10 decided for strict auto-approve.
- Files: the `services/suggestions/*` files holding `approveTranslationSuggestion`, `autoApproveWorkspaceOption`,
  `finalizeWorkspaceOptionEvaluations` and `bulkApproveHighestScoredTranslations` after W7-05 (claim names them),
  `app/api/workspace/strings/bulk-approve-best/route.ts` (optional `forceApprove` body field, default false),
  `app/api/workspace/suggestions/[id]/approve/route.ts` and `services/approved-consistency.service.ts` (pass the
  explicit flag), the W0-09b and W3-11 expected JSON (the cases that flip only), a new race case in the W0-09b test.
- Steps: one change commit. `approveTranslationSuggestion` gains an optional `explicit` flag; without it the `UPDATE`
  adds `status not in ('approved', 'human_edited')` (the `protectedStatusSql` helper of W5-03), and when it returns no
  row the function writes no version, audit row or semantic job and reports the row as skipped (the existing
  `approvalStatus: 'skipped'` of finalize and `skippedCount` of approve-best carry it; no response shape changes).
  Explicit human actions pass `explicit: true` and behave as today: the single-suggestion approve route (and so the MCP
  `sims4_workspace_approve_suggestion` tool), approved-consistency propagation, and finalize with `forceApprove`
  (explicit best). Approve-best skips `human_edited` rows in its pre-check unless the request sets `forceApprove`, and
  passes the predicate for the race; the workspace UI sends no `forceApprove`, so it skips drafts.
- Verify: `STD` with `test:db`; the race case (a stubbed judge that approves the row through
  `approveTranslationSuggestion` with `explicit: true` before it returns) shows the old overwrite and the new skip;
  approve-best on a `human_edited` row shows old approved, new skipped, and approved with `forceApprove: true`; every
  other W0-09b and W3-11 case unchanged; `MCP-CHECK` (tools list and route shapes unchanged).
- Acceptance: no automatic approve path replaces the text of a row that is approved or human_edited at `UPDATE` time;
  explicit approvals unchanged.
- Rollback: `REVERT`.
- **Roadmap correction (split, characterize-first rule).** `app/api/workspace/suggestions/[id]/approve/route.ts` and
  `services/approved-consistency.service.ts` must pass the explicit flag, but `tests/architecture/untouched-writers.json`
  still listed both with `characterizedBy: null` (flagged by W3-11), so CI refuses added lines there. The wave runs as
  two PRs: **W8-11a**, tests only: `tests/db/explicit-approve-routes.db.test.ts` calls both routes on seeded rows and
  pins that an explicit approval replaces the text of any row, protected ones included; **W8-11b**, the change of the
  steps above, which keeps the W8-11a fixture unchanged.
- **Roadmap correction (race case file, W8-11b).** The race case is a new file, `tests/db/auto-approve-race.db.test.ts`,
  not a case of the W0-09b test: the judge stub needs the parsed env of `tests/db/eval-replay-env.ts`, which changes the
  memory-trust reasons the W0-09b fixture records. The W0-09b test gains the automatic (not explicit) approval as a
  writer instead.

### W8-12 Audit rows record the real outcome
- Type: behavior-change; Size: ~120; Deps: W7-05; Parallel: yes with W8-02..W8-09, W8-13, W8-14 (not W8-11: same
  function; merge after it if both are open); OWNER-NOTIFY: no
- Goal: two audit rows claim more than happened. `finalizeWorkspaceOptionEvaluations` writes
  `translation.option_evaluation_finalized` before the protected-row guard, with `autoApprove: input.autoApprove ===
  true && Boolean(recommendedOption)`, so a skipped protected row is logged as auto-approved.
  `markBatchTranslationFailure` (`services/translation.service.ts`) writes `translation.batch_ai_failed` with only
  `reason`, also for a protected row its guarded `UPDATE` left alone, so the log cannot tell a demotion from a no-op.
- Files: the `services/suggestions/*` file holding `finalizeWorkspaceOptionEvaluations` after W7-05,
  `services/translation.service.ts` (`markBatchTranslationFailure` only), the matching W0-09a/b expected JSON (audit
  details only), tests.
- Steps: one change commit. The finalize audit row is written after the approval attempt: `autoApprove` is true only
  when a row was approved, the requested value moves to a new `autoApproveRequested` key, and `approvalStatus` is
  added. `markBatchTranslationFailure` returns the status before its `UPDATE` and logs `statusChanged: true|false`.
  `git grep` the readers of these detail keys (`lib/`, `app/`, `services/`, `scripts/ops/`) first; a reader that relies
  on the old `autoApprove` meaning switches to `autoApproveRequested` in the same commit, listed in the PR.
- Verify: `STD` with `test:db`; tests show old and new details for a skipped protected row (finalize) and for a
  protected and an unprotected row (batch failure); no other matrix output changes.
- Acceptance: both audit rows say what the write did.
- Rollback: `REVERT`.
- Roadmap correction (W8-12): the step said `.returning({ id })`, so `statusChanged` would mean "the `UPDATE` matched a
  row". A retried batch job marks its rows again, and the second run would log `statusChanged: true` for a row that was
  already `needs_review`. The step now returns the previous status; the DB test covers the second run.

### W8-13 Harden: server-side actor resolver
- Type: security-fix; Size: ~350 (split `W8-13a`/`b` by the size rule if over); Deps: W8-06a; Parallel: yes with
  W8-07..W8-12 under claims (it edits many `app/api/**` route files: post the list); OWNER-NOTIFY: no
- Goal: SPEC default 25. Every `performedBy`, `editedBy`, `approvedBy` and `lastEditedBy` comes from the request's
  `x-editor-id` header, read by 24 copied `getEditorId` helpers in 29 route files under `app/api/**`
  (2026-12-16), with `admin@sims4.local` as fallback; any authenticated caller can write any name into the audit trail.
  The actor must come from how the request authenticated.
- Files: `lib/request-actor.ts` (new) and its test; the `app/api/**/route.ts` files that read `x-editor-id` (claim lists
  them); `mcp/sims4-hub-mcp-server/src/http-client.ts` (default editor id); `tests/proxy-auth.test.ts` if the proxy
  passes the mechanism on.
- Steps: `resolveRequestActor(request)` returns the actor from the authenticated mechanism, the same one `proxy.ts`
  accepted: a valid admin session cookie (`verifyAdminSessionToken`) gives the admin user; Basic auth
  (`getBasicAuthUser`, the MCP client) gives `mcp:<label>`, where the label is the sanitized `x-editor-id` value
  (length-capped, `[A-Za-z0-9._@-]` only) or `default`. The header never sets the actor by itself: with a session it is
  ignored, with Basic auth it only labels. Every copied helper is replaced by the resolver (one commit per route
  group). The MCP client's default editor id becomes a label (`sims4-hub-mcp`) instead of an e-mail that looks like the
  admin user. Response bodies and MCP tool schemas are unchanged; only stored actor strings change.
- Verify: `STD` with `test:db`; resolver unit tests (session with a forged header, Basic auth with and without a
  label, an oversized or invalid label); one route test per route group shows the old (header) and new (resolved)
  actor; `git grep -n "x-editor-id" app/api` lists only the resolver's import sites; `MCP-CHECK`.
- Acceptance: no route reads `x-editor-id` directly; a forged header cannot change the recorded actor of a session
  request.
- Rollback: `REVERT`.
- Roadmap correction (2026-12-30, W8-13a). (1) Split. 18 of the 29 route files were listed in
  `tests/architecture/untouched-writers.json` with `characterizedBy: null`, so CI refuses added lines there. `W8-13a`
  (tests only) records what those routes write and whom they name (`tests/db/request-actor-routes.db.test.ts`; W8-11a
  covers `approved-consistency` and `suggestions/[id]/approve`). `W8-13b` is the change above. (2) A session records
  `admin@sims4.local`, the string the UI already stores, not the bare user name `admin`: the stored actor is also the key
  that finds a person's own human draft (`translation_suggestions.created_by`, `buildSuggestionSelects` and
  `createTranslationSuggestion`), so another string would hide every existing draft from the workspace. An MCP client
  gets drafts of its own for the same reason. (3) A request that carries neither mechanism is refused with 401 by the
  resolver. The proxy already refuses it, so no client sees a difference.

### W8-14 Harden: mod-project delete archives and needs a confirmation token
- Type: security-fix; Size: ~250; Deps: W8-02 (live-applied), W8-03a, W8-03b (the token helper), W3-12; Parallel: yes
  with W8-04..W8-13 under claims; OWNER-NOTIFY: no
- Goal: SPEC default 10 applied to the other bulk delete: `deleteProjectCascade` (`DELETE /api/projects/[projectId]`)
  removes every translation of a mod project, approved and human_edited rows included, with no archive and no
  server-side confirmation.
- Files: `services/project.service.ts` (`deleteProjectCascade`), `app/api/projects/[projectId]/route.ts` (`DELETE`),
  `app/projects/page.tsx` (the delete confirm handler: request and send the token), the W3-12 test and expected JSON.
- Steps: one change commit. Inside the delete transaction, the project's `translations` rows and their
  `translation_versions` are copied to the W8-02 archive table, as W8-03a does for bulk delete; the `DELETE` requires a
  server-issued confirmation token bound to the project id (the W8-03b mechanism), refused with 400 without it. The
  `project.deleted` audit row adds the archived counts. No MCP tool deletes projects (`sims4_project_list` only).
- Verify: `STD` with `test:db`; `npm run build`; the W3-12 test shows archived rows equal deleted rows and the refusal
  without a token; the second project untouched; on SCRATCH, deleting a seeded mod project from the UI succeeds with
  the token.
- Acceptance: a mod-project delete is recoverable from the archive and cannot run without a fresh token.
- Rollback: `REVERT` (archive rows stay; harmless).
- Roadmap correction (W8-14 executor, 2026-12-30): (1) the refusal without a valid token is 409 `CONFIRMATION_REQUIRED`, not
  400: it is the answer of the W8-03b mechanism, and the page tells it apart from other errors by that status. (2) The token
  comes from a new route, `POST /api/projects/[projectId]/delete-confirmation`, which deletes nothing. It is signed by
  `services/workspace/bulk-delete-confirmation.ts` under a prefix of its own and names the actor, the project and the exact
  translation rows; other rows at the time of the delete refuse it. The page asks for it when the dialog opens, so the dialog
  can name the number of translations. (3) As in W8-03a, the archive holds translations and their versions only: files,
  source strings, project glossary terms, suggestions and lint dismissals of the project go without a copy.

### D5 Deploy gate 5
- Type: ops (live deploy); Deps: every W7-* and W8-* row merged or skipped (W7-01..W7-11, W8-02..W8-14; W8-02
  live-applied); OWNER-NOTIFY: yes
- Steps: `DEPLOY`, with `ADMIN_SESSION_SECRET` (W8-06a, at least 32 characters, never printed) written into the live
  `.env` at `DEPLOY` step 3, before the step-4 `LIVE-COMPOSE config`; status-sync PR. This is the first deploy of
  the moved mutation code, so the `DEPLOY` dump is mandatory and is checked for `.sha256` before the build.
- Acceptance: as D1; login works with the new secret; MCP tools list unchanged from this PC's MCP client; `NET-CHECK`
  for all three pages passes on main at the deployed sha (pinned SCRATCH), so a baseline broken by Phases 4-8 is found
  before any page split instead of being blamed on W9-01 (if it fails, a fix wave or a baseline-recapture PR per
  "Pinned SCRATCH for baselines" merges before W9-01 branches).

## Phase 9: UI splits and boundaries to error

SPEC G6 UI, G5 error level, hotspots plans 1, 3, 5. Page waves use `NET-CHECK` on SCRATCH before merging.

### W9-01 Workspace page: pure modules
- Type: pure-move; Size: block moves plus ~100; Deps: D5; Parallel: yes with W9-05, W9-06, W9-07a-c; OWNER-NOTIFY: no
- Files: from `app/workspace/page.tsx` the module-level types, constants and pure functions from `type SaveState`
  through `renderDiffText` into `app/workspace/_lib/*`, and the module-level render functions
  `renderReviewAuditPanel` and `renderWhyThisScore` into `components/workspace/review-audit.tsx`, kept as plain
  functions with the same signatures (turning them into JSX components would change their call sites, which is not a
  move).
- Verify: `STD`; `MOVE-CHECK`; `NET-CHECK`; text asserts re-pointed via the module map, triaged per tests F1.
- Rollback: `REVERT`.

### W9-01b Workspace page: hidden duplicate pane removal
- Type: refactor (dead DOM); Size: ~-250; Deps: W9-01; Parallel: as W9-01; OWNER-NOTIFY: no
- Goal: SPEC default 22: the hidden duplicate pane is deleted on its own, after grepping tests for its text.
- Files: `app/workspace/page.tsx` (that pane only), tests that target it.
- Verify: `STD`; `NET-CHECK`; `npm run build`.
- Rollback: `REVERT`.

### W9-02 Workspace page: typed API client
- Type: refactor; Size: ~350; Deps: W9-01b; Parallel: yes with W9-05, W9-06; OWNER-NOTIFY: no
- Goal: `app/workspace/_lib/workspace-api.ts` wraps the 26 `fetch` calls, `readJsonResponse`, the `x-editor-id` header.
- Verify: `STD`; `NET-CHECK`.
- Rollback: `REVERT`.
- Roadmap correction: the page has 29 `fetch` calls (counted at 0a5db9a), not 26, and every call site also repeats the
  "refused answer" check, which moves with the call. That is about 1,000 changed lines, over the size budget, so the wave
  runs as three parts, one PR each: W9-02a the client, reads, dictionary sync and AI queue calls; W9-02b the calls for one
  row, suggestion or memory entry; W9-02c the bulk, queue-cancel, audit-row and export calls. `NET-CHECK` compares no
  headers, so `tests/workspace-api.test.ts` pins URL, method, headers, body and error message of every call.

`WorkspacePageContent` runs about 6,360 lines; none of the target components or hooks exists today. The pane and hook
waves below therefore move blocks verbatim (with only the props or return-object wiring as non-move lines) and run
`MOVE-CHECK`; the one code change (confirm dialog) has its own PR. Each stays under the 1,500 moved-line cap; if a
block is larger than its estimate, split the wave again (`<id>1`, `<id>2`).

### W9-03a Workspace page: list pane
- Type: pure-move; Size: ~460 moved plus ~150 wiring; Deps: W9-02; Parallel: yes with W9-05, W9-06; OWNER-NOTIFY: no
- Files: `app/workspace/page.tsx` (the list pane JSX and its local handlers), `components/workspace/WorkspaceListPane.tsx`
  (new).
- Steps: move the list pane block verbatim into `WorkspaceListPane`; the page passes the state and handlers it used as
  props; no state moves.
- Verify: `STD`; `npm run build`; `MOVE-CHECK`; `NET-CHECK` (requests and aria snapshots).
- Rollback: `REVERT`.

### W9-03b Workspace page: editor pane
- Type: pure-move; Size: ~1,165 moved plus ~200 wiring; Deps: W9-03a; Parallel: as W9-03a; OWNER-NOTIFY: no
- Files: `app/workspace/page.tsx` (the editor pane JSX), `components/workspace/WorkspaceEditorPane.tsx` (new).
- Steps / Verify / Rollback: as W9-03a.

### W9-03c Workspace page: suggestion list, memory matches, export menu
- Type: pure-move; Size: block moves plus ~150 wiring; Deps: W9-03b; Parallel: as W9-03a; OWNER-NOTIFY: no
- Files: `components/workspace/WorkspaceEditorPane.tsx` (the suggestion options list and memory matches blocks),
  `app/workspace/page.tsx` (the export menu block), `components/workspace/{SuggestionOptionsList,MemoryMatches,WorkspaceExportMenu}.tsx`
  (new).
- Steps / Verify / Rollback: as W9-03a.

### W9-04a Workspace page hooks (verbatim): draft editor, edit history, confirm dialog
- Type: pure-move; Size: block moves plus ~150 wiring; Deps: W9-03c; Parallel: yes with W9-05, W9-06; OWNER-NOTIFY: no
- Goal: `useDraftEditor`, `useWorkspaceEditHistory`, `useConfirmDialog` hold the state, effects and handlers moved
  verbatim from the page; the confirm dialog keeps its `switch` (W9-04c changes it).
- Files: `app/workspace/page.tsx`, `hooks/workspace/{useDraftEditor,useWorkspaceEditHistory,useConfirmDialog}.ts` (new).
- Steps: move each `useState`/`useEffect`/handler group verbatim into its hook; the hook returns exactly the names the
  page used; hook order inside the component is unchanged (React rules of hooks).
- Verify: `STD`; `npm run build`; `MOVE-CHECK`; `NET-CHECK` (requests and aria snapshots); on SCRATCH, approve,
  unapprove and bulk undo on the seeded project by hand.
- Rollback: `REVERT`.

Roadmap correction (at 94a2071): "hook order unchanged" cannot hold to the letter, because the state, callbacks and
effects of the three groups sit between those of the rest of the page (the draft group alone spans about 1,000 lines).
What the wave keeps is the order that has an effect: the effects of the draft group keep their own order and still run
before the list effect that renames the open row; the moved ref and `setItems` effects run earlier in the same commit,
past effects that touch none of their state. Two memos that read `draftText` move below the hook call, inside the page.
Refs and setters that come from a hook or a parameter are listed in the dependency arrays (the lint rule asks for it;
they never change). The confirm handler is a chain of `if` blocks per action, not a `switch`; W9-04c starts from that.

### W9-04b Workspace page hooks (verbatim): vanilla sync, bulk actions, suggestion actions
- Type: pure-move; Size: block moves plus ~150 wiring; Deps: W9-04a; Parallel: as W9-04a; OWNER-NOTIFY: no
- Goal: `useVanillaWorkspaceSync`, `useWorkspaceBulkActions`, `useSuggestionActions`, same rules as W9-04a.
- Verify / Rollback: as W9-04a; report `wc -l app/workspace/page.tsx`. Under 1,500 is required by SPEC G6 and the
  Done definition, not a target: if it is still over, the remaining blocks get follow-up pure-move rows (`W9-04d`...,
  same rules, posted in the tracking issue), not forced into this PR; W9-08 and D6 wait for them.

Roadmap correction (at dc500b6): the confirm dialog needs functions of the bulk actions and of the suggestion actions, and
both of them open the dialog. So the `confirmDialog` state moves from `useConfirmDialog` back to the page, which passes it
to all three hooks; the handler stays in `useConfirmDialog`, and W9-04c starts from that. The states `savingSuggestion` and
`editingSuggestionId` stay in the page, because `useDraftEditor` runs before the suggestion actions and needs them. Two
button labels that read a state of the suggestion actions move below that call. The effect order: the vanilla sync effects
stay at their place, and the only bulk effect that moves copies the undo state into its own ref.
The approved-row audit, the actions on the open row and the semantic memory delete belong to none of the three hooks, so
they stay in the page, which is still over 1,500 lines: follow-up rows are needed.

### W9-04c Confirm dialog: switch to a handler map
- Type: refactor; Size: ~120; Deps: W9-04b; Parallel: as W9-04a; OWNER-NOTIFY: no
- Goal: `useConfirmDialog` dispatches through a handler map instead of the `switch`; same actions, same order of side
  effects.
- Files: `hooks/workspace/useConfirmDialog.ts`, `app/workspace/page.tsx` (the map registration), a unit test of the
  map (every former `case` present, unknown kind ignored as before).
- Verify: `STD`; `NET-CHECK`; on SCRATCH, every confirm dialog kind once by hand.
- Rollback: `REVERT`.

Roadmap correction (at fb4d180): there is no `switch`, the handler was a chain of `if` blocks (see W9-04a). The map lives in
`useConfirmDialog`, which already receives everything the handlers need, so `app/workspace/page.tsx` has no map to register
and does not change. The map type lists every `action` of the dialog state, so a missing handler fails `tsc`. The unit test
(`tests/workspace-confirm-dialog.test.ts`) pins more than the presence of each action: the order of the side effects,
recorded on the `if` chain first.

The rows W9-04d to W9-04i follow from the W9-04b rule (page still over 1,500 lines) and the orchestrator ruling of 2026-12-31
in #98. They run in this order, one at a time because they share the page. Each is a pure move with the rules, `Verify` and
`Rollback` lines of W9-04a, holds `env:SCRATCH` for its `NET-CHECK` and hand check, and reports `wc -l app/workspace/page.tsx`.
W9-08 and D6 wait for them.

### W9-04d Workspace page hooks (verbatim): queue follow-up, audit of approved rows
- Type: pure-move; Size: ~340 moved plus ~150 wiring; Deps: W9-04c; Parallel: as W9-04a; OWNER-NOTIFY: no
- Goal: `useQueueFollowUp` holds the effects that follow the AI queue (progress message, refresh of processed rows and
  options) and the "stop the waiting jobs" handler; `useApprovedAudit` holds the audit of approved rows with warnings.
- Files: `app/workspace/page.tsx`, `hooks/workspace/{useQueueFollowUp,useApprovedAudit}.ts` (new).
- Verify / Rollback: as W9-04a.
- Note on effect order: `useQueueFollowUp` is called where its three queue effects were; the two effects that only copy
  `detail` and the progress message into refs move down to it, and nothing else reads those refs. `useApprovedAudit` needs
  `queueEvaluationJobs` from the bulk actions, so it is called after them, and its one effect (it tracks the warning rows in
  the queue state) runs later in the same commit; no effect in between reads or writes the tracked rows.

### W9-04e Workspace page hooks (verbatim): page jump, row navigation, focus request, opening an audit row
- Type: pure-move; Size: ~440 moved plus ~280 wiring; Deps: W9-04d; Parallel: as W9-04a; OWNER-NOTIFY: no
- Goal: `useWorkspaceFocusRequest` opens the row the URL asks for and drops it on a new scope; `usePageJump` holds the
  moves between pages, the page fields and the row that opens after a load; `useRowNavigation` holds the scroll to the
  open row, the unsaved-draft guard, the next row and opening an audit row.
- Files: `app/workspace/page.tsx`, `hooks/workspace/{useWorkspaceFocusRequest,usePageJump,useRowNavigation}.ts` (new).
- Verify / Rollback: as W9-04a.
- Note on effect order: `useWorkspaceFocusRequest` is called where the focus effect was; its highlight timer and its reset
  on a new scope run earlier in the same commit, past effects that touch none of their state. `usePageJump` is called after
  `renameRow`, so the effect that opens a row still runs after the draft effect of `useDraftEditor`; the two effects that
  copy the page and the page size into their fields move down to it. The scroll effect moves down to `useRowNavigation`,
  which needs the draft and the page jump; it reads the rows and the selection of the same render as before.
- `pageJumping`, `focusedExternalItem` and `renameRow` stay in the page: earlier hooks or later blocks need them.

### W9-04f Workspace page hooks (verbatim): actions on the open row
- Type: pure-move; Size: ~290 moved plus ~200 wiring; Deps: W9-04e; Parallel: as W9-04a; OWNER-NOTIFY: no
- Goal: `useRowMutations` holds what the list, the open row and its draft become after a status change or removal;
  `useOpenRowActions` holds lint dismissal, unapprove, delete and semantic memory delete, with their busy states.
- Files: `app/workspace/page.tsx`, `hooks/workspace/{useRowMutations,useOpenRowActions}.ts` (new).
- Verify / Rollback: as W9-04a.
- Note on order: no effect, memo or callback moves, only `useState` calls and plain functions, so the effect order does not
  change. `deleting` stays with the delete action; its setter goes from the hook to `useConfirmDialog`.

### W9-04g Workspace page hooks (verbatim): keyboard shortcuts, find and replace, glossary and review-audit memos
- Type: pure-move; Size: ~430 moved plus ~280 wiring; Deps: W9-04f; Parallel: as W9-04a; OWNER-NOTIFY: no
- Goal: `useGlossaryMatches` holds the accepted terms of the project and the terms of the open row; `useReviewAudits` holds the
  audits of the saved text, the options and the draft; `useFindReplace` holds the fields, the preview and the replacement;
  `useWorkspaceShortcuts` holds the key handler of the page with "approve the recommended option and go on".
- Files: `app/workspace/page.tsx`, `hooks/workspace/{useGlossaryMatches,useReviewAudits,useFindReplace,useWorkspaceShortcuts}.ts`
  (new).
- Verify / Rollback: as W9-04a.
- Note on order: the two effects (load of the accepted terms, key handler) stay at their place, so the effect order does not
  change. The audit memos move down to the draft audit, and the find and replace state and memos move down to its handlers;
  nothing in between reads them. `nextMissingTag` stays in the page: the editor pane and the shortcuts both use it.

### W9-04h Workspace page markup into components
- Type: pure-move; Size: ~510 moved plus ~360 wiring; Deps: W9-04g; Parallel: as W9-04a; OWNER-NOTIFY: no
- Goal: the toolbar, messages, empty state and dialogs of the page move into `components/workspace/*`: `WorkspaceToolbar` (scope,
  export, filters, find and replace buttons), `WorkspacePageDialogs` (the confirm dialog and the warning dialog with its reason),
  `WorkspaceMessages` (the three message bars) and `WorkspaceScreenStates` (no project, loading, syncing, error, empty).
- Files: `app/workspace/page.tsx`, `components/workspace/{WorkspaceToolbar,WorkspacePageDialogs,WorkspaceMessages,WorkspaceScreenStates}.tsx`
  (new).
- Verify / Rollback: as W9-04a.
- Note: markup only; no state, effect, memo or callback moves, so the hook order does not change. The calls of `FindReplaceModal`,
  the two panes and `WorkspaceQueueTracker` stay in the page: they are components already, and a wrapper would only repeat their props.

### W9-04i Workspace page: the remaining blocks
- Type: pure-move; Size: ~270 moved plus ~290 wiring; Deps: W9-04h; Parallel: as W9-04a; OWNER-NOTIFY: no
- Goal: count the lines of `app/workspace/page.tsx` first. Under 1,500: post `skipped W9-04i` with the count. Otherwise move
  the remaining blocks until it is under 1,500 (SPEC G6). The count was 1,651, so five blocks move: `useRowSelectionActions`
  holds the handlers that open and tick rows; `useWorkspaceScreen` holds which screen shows and the details of an empty scope;
  `usePackSelection` holds the pack changes with the approved counts; `useScopeOptions` holds the choices of the scope menus;
  `useWorkspaceExport` holds the export. The page is 1,443 lines after it.
- Files: `app/workspace/page.tsx`,
  `hooks/workspace/{useRowSelectionActions,useWorkspaceScreen,usePackSelection,useWorkspaceExport}.ts` and
  `hooks/workspace/useScopeOptions.tsx` (new).
- Verify / Rollback: as W9-04a.
- Note on order: one effect moves. It copies `scopeKey` into the ref that only the quick select of approved packs reads, after a
  request, and it now runs later in the same commit. The state of the export and of the approved counts and the memos of the menu
  choices move down to the last calls before the markup; nothing in between reads them.

### W9-05 Prompts page split
- Type: pure-move; Size: block moves plus ~150; Deps: D5; Parallel: yes with W9-01..W9-04c, W9-06; OWNER-NOTIFY: no
- Goal: plan 3; reset-dialog confirmation phrase logic verbatim.
- Files: `app/prompts/page.tsx`, `app/prompts/_lib/*`, `components/prompts/*`.
- Verify: `STD`; `MOVE-CHECK`; `NET-CHECK` (the three pages in order; this wave changes prompts).
- Rollback: `REVERT`.

Roadmap correction (at 668cfa4, 2026-12-30): the page is 3,765 lines and nearly all of them move, over the 1,500
moved-line cap, so the wave is three pure-move PRs in order, each with the full Verify line: W9-05a (types, pure
helpers, small components, glossary card with its hook), W9-05b (reset dialog, RAG quality, context preview, prompt
editor) and W9-05c (dictionary index panel with its hook). Plan 3 of `audit/hotspots.md` names
`app/prompts/_components/*`; the `Files` line above wins, so components are in `components/prompts/*` and helpers and
hooks in `app/prompts/_lib/*`. Plan 3 also says that only the model name is shared; the message line, `ragHealth`,
`dictionaryIndex` and their loaders are shared too and stay in the page or its hooks, passed as props.

### W9-06 AI tasks page split
- Type: pure-move; Size: block moves plus ~150; Deps: D5; Parallel: yes with W9-01..W9-05; OWNER-NOTIFY: no
- Goal: plan 5; `payload-readers.ts` gets a unit test.
- Files: `app/ai-tasks/page.tsx`, `app/ai-tasks/_lib/*`, `app/ai-tasks/_components/*`, `tests/ai-tasks-payload-readers.test.ts`,
  `tests/_lib/module-source.ts` (its own key).
- Verify: `STD`; `MOVE-CHECK`; `NET-CHECK` (the three pages in order; this wave changes ai-tasks).
- Rollback: `REVERT`.

Roadmap correction (W9-06): about 2,900 lines move, over the moved-line cap of about 1,500, so the wave runs as two PRs.
**W9-06a** moves the types, the payload readers (with their unit test), the labels and formatting, and three leaf
components (`JobRowOpenMenu`, `JobDetailPanel`, `EvaluationSourceTimingPanel`). **W9-06b** (Deps: W9-06a) moves the debug
bundles, `JobDetailDrawer`, `FullTranslatePanel` and `RagOllamaHealthPanel`. The Files line now names `_components/`, which
plan 5 uses. Two placements differ from plan 5: `buildEvaluationTimingDetail`, `buildRagSourceHealthDetail` and their
helpers go to `debug-bundles.ts`, because they format durations and `payload-readers.ts` must not import `job-format.ts`
(a cycle), and `JobDetailPanel` gets its own file, because the drawer and the timing panel both use it. `SummaryTile`,
`writeClipboardText`, `getErrorMessage` and the filter constants, which plan 5 does not name, stay in the page, their only
user.

### W9-07a Thin API routes: `ai`, `workspace`
- Type: refactor; Size: ~350; Deps: D5; Parallel: yes with W9-01..W9-06, W9-07b, W9-07c; OWNER-NOTIFY: no
- Goal: arch A10, tests F9: allowlisted route files under `app/api/ai/` and `app/api/workspace/` keep only parse
  (zod), one service call and the response; error bytes unchanged (SPEC default 16).
- Characterized earlier (all W9-07 waves): the refusal tests and route-level DB characterizations come from W3-10,
  already on main (SPEC constraint 7: never in the same PR). The PR changes no expected JSON of W3-10. A touched route
  that W3-10 did not cover (for example one that gained a direct writer since) stops the wave: add a tests-only row
  (`W9-07-char`, claimed, merged first) and wait for it.
- Files: those route files, the services that receive the logic, `tests/architecture/boundary-allowlist.json`.
- Commits (SPEC constraint 1, per commit; all W9-07 waves): first a move-only commit (route logic moved verbatim into
  the receiving services) that passes `MOVE-CHECK`; then a separate change commit (the route reduced to parse, one
  service call and the response; allowlist entries removed).
- Verify: `STD` with `test:db`; `MOVE-CHECK` on the move commit; `MCP-CHECK`; allowlist entries for these files removed.
- Rollback: `REVERT`.

Roadmap correction (W9-07a): the "Characterized earlier" line was not true for this wave. W3-10 pinned the refusals of
write handlers only, so the answers of the three routes (`app/api/ai/context-preview`, `app/api/ai/debug-bundle`,
`app/api/workspace/queue-status`) had no byte-level test, and the four `queue-status` entries of
`tests/architecture/untouched-writers.json` still had `characterizedBy: null` (the route marks an orphaned AI placeholder
as failed). The wave runs as two PRs: **W9-07a-char** (tests only, merged first) adds
`tests/db/ai-workspace-routes.db.test.ts` and sets those entries; then W9-07a as written above.

### W9-07b Thin API routes: `dictionary`, `ingest`, `packs`
- Type: refactor; Size: ~350; Deps: D5 (W5-09 and W3-10 inside); Parallel: as W9-07a; OWNER-NOTIFY: no
- Files: allowlisted route files under `app/api/dictionary/`, `app/api/ingest/`, `app/api/packs/`.
- `app/api/dictionary/strings/route.ts` `DELETE` updates `translations` directly (delete-all and scoped branches);
  both are pinned by `tests/db/dictionary-strings-route.db.test.ts` from W3-10, whose expected JSON must stay
  unchanged.
- Commits / Verify / Rollback: as W9-07a (move-only commit passing `MOVE-CHECK`, then a separate change commit).

Roadmap correction (W9-07b): as in W9-07a, the "Characterized earlier" line was only partly true. W3-10 pinned
`DELETE /api/dictionary/strings` and the refusals of the write handlers, not the answers of `dictionary/stats`,
`ingest/lookup`, `ingest/runs`, `packs` and `packs/unmapped/**`. **W9-07b-char** (tests only, merged
first) adds `tests/db/dictionary-ingest-packs-routes.db.test.ts` (#319) and names the new module in
`tests/db/dictionary-strings-route.db.test.ts` (#323: `check-untouched-writers` follows a moved writer only while its name
stays, and the route's `DELETE` becomes `deleteDictionaryStrings`); then W9-07b as written above.

### W9-07c Thin API routes: `knowledge`, `prompts`, remainder
- Type: refactor; Size: ~300; Deps: D5; Parallel: as W9-07a; OWNER-NOTIFY: no
- Files: allowlisted route files under `app/api/knowledge/`, `app/api/prompts/` and any `app/api` allowlist entry
  outside the folders of W9-07a/b (it runs beside them, so it does not assert the allowlist is empty; W9-08 does).
- Commits: as W9-07a (move-only commit passing `MOVE-CHECK`, then a separate change commit).
- Verify: as W9-07a; no allowlist entry left for the files this wave claimed.
- Rollback: `REVERT`.

Roadmap correction (W9-07c): the "Characterized earlier" line of W9-07a was not true for this wave either. W3-10 pinned
only the refusals of `POST /api/prompts`; the answers of `GET /api/knowledge/wiki-runs`, `GET
/api/knowledge/wiki-runs/[id]`, `GET /api/prompts` and a successful `POST /api/prompts` had no byte-level test. The wave
runs as two PRs: **W9-07c-char** (tests only, merged first) adds `tests/db/knowledge-prompts-routes.db.test.ts`; then
W9-07c as written above. The "remainder" is empty: these three routes were the only `app/api` entries of the allowlist
outside W9-07a/b. Not in this wave, for W9-08: the allowlist also holds `app/dashboard/page.tsx`, `app/packs/page.tsx`,
`app/page.tsx`, `contracts/workspace.ts` and `lib/api-response.ts`, which no W9-07 wave claims.

### W9-07d Clear the last boundary allowlist entries
- Type: refactor; Size: ~110 import lines plus ~120; Deps: D5; Parallel: yes with W9-04d..W9-04i, W9-09; OWNER-NOTIFY: no
- Added by the orchestrator (ruling of 2026-12-31 in #98) after W9-08 found five allowlisted files that no wave cleared.
- Goal: an empty `tests/architecture/boundary-allowlist.json`, with no runtime change:
  1. `lib/api-response.ts` moves verbatim to `app/api/_lib/api-response.ts` (`_lib` is not a route); its 55 importers, all
     under `app/api`, change one import line. No re-export stays in `lib/`: it would break rule 3 again.
  2. `GlossaryMatchRule` and `LintDismissals` are declared in `contracts/workspace.ts`; `lib/glossary-matching.ts` and
     `lib/lint-dismissal.ts` re-export them. Types only.
  3. Rule 6 covers client code. A `page.tsx` without `use client` is a server page: it may import a service, but not
     `app/api`, `@/db` or `drizzle-orm`. The lint reads the directive from the file, so no list of pages is kept by hand; a page
     that does not exist yet gets the client rule. `drizzle-orm` is now refused in client code too, and so is a runtime
     import from `app/api`, because the moved file was refused there as a server-only `lib` module.
- Files: the files above, `eslint.config.mjs`, `tests/architecture/{boundary-allowlist.json,boundary-lint.test.ts}`,
  `docs/refactor/AUDIT-SUMMARY.md` (the `lib/`, `app/` and rule 6 lines).
- Commits: as W9-07a (the move-only commit passes `MOVE-CHECK`; then the types, then the lint).
- Verify: `STD` with `test:db`; `MOVE-CHECK` on the move commit; `MCP-CHECK`; the allowlist is `{}`.
- Rollback: `REVERT`.
- **W9-07d-char** (#336, tests only, merged first): `check-untouched-writers` refused the changed import line in
  `app/api/ingest/{source,translation,vietnamese-simple}/route.ts`, because their `POST` had no characterization test.
  `tests/db/ingest-routes.db.test.ts` pins their answers and the rows they write.
- SPEC constraint 1 asks for a re-export at the old path of a move. Here the ruling moves the importers instead, because
  a re-export in `lib/` would import from `app/`. SPEC default 16 and the files under `audit/` still name
  `lib/api-response.ts`: they record the state of 2026-12-14.

### W9-08 Boundary lint to error, approved-literal and ratchet floors
- Type: ops; Size: ~100; Deps: W9-04c (and any `W9-04d`...), W9-07a, W9-07b, W9-07c, W9-07d; Parallel: no; OWNER-NOTIFY: no
- Goal: SPEC G5 rules at error level with an empty allowlist; `status: 'approved'` allowed only in
  `services/workspace/mutations*` and `services/suggestions/*`; text-assert baseline frozen at its new floor; delete
  `docs/refactor/typecheck-baseline.md` if empty.
- Files: `eslint.config.mjs`, `tests/architecture/*`, `tests/text-assert-baseline.json`.
- Verify: `STD`; madge 0; the boundary allowlist is empty (for `app/api` and everywhere else).
- Rollback: `REVERT`.
- Roadmap correction (2026-12-31, at execution): (1) W9-07d had already emptied the boundary allowlist, but an entry in it
  still turned the errors of a file into warnings. This wave deletes the allowlist file and that branch of the config, so
  every violation is an error; CI runs `eslint . --max-warnings 0`. (2) The approved-literal test names three exact files,
  which is stricter than the patterns above. The third is `services/workspace/bulk-mutations.service.ts`, which
  `mutations*` does not match (ruling of 2026-12-31 in #98); the test needs no edit. (3) The text-assert floor is 1,582
  asserts in 17 files, already the exact count, so `tests/text-assert-baseline.json` does not change. The freeze is in
  the checks: the test now also fails when an entry is higher than the real count, and CI refuses a PR that raises the
  total. (4) `docs/refactor/typecheck-baseline.md` stays: it still lists two `refactor-baseline` entries, and each needs a
  behaviour change. (5) `Files` also needs `tests/text-assert-ratchet.test.ts` and `.github/workflows/ci.yml` (it read the
  allowlist).

### W9-09 MCP password only from the passed env
- Type: security-fix; Size: ~60; Deps: D5 (W8-09 inside); Parallel: yes; OWNER-NOTIFY: no
- Goal: remove the `.env` walk fallback kept by W8-09.
- Steps: first confirm, read-only and without printing values, that every MCP client config on this PC that starts
  `sims4-hub` passes the password through env (key present); if one does not, stop and post a notice instead.
- Files: `mcp/sims4-hub-mcp-server/src/index.ts`, `mcp/sims4-hub-mcp-server/src/http-client.ts` (delete
  `readRepoEnvValue` and its call), its tests, `docs/mcp.md`.
- Verify: `STD`; `MCP-CHECK`.
- Rollback: `REVERT`.
- Roadmap correction (2026-12-31): the first step is met. The one client config that starts `sims4-hub` starts node with
  `--env-file=<main checkout>/.env`, so `ADMIN_PASSWORD` is in the process env (ruling of 2026-12-31 in #98, point 3).
  `docs/mcp.md` joins `Files` because it described the fallback and has to describe this form. `src/index.ts` needs no
  edit: it never named the fallback.

### D6 Deploy gate 6
- Type: ops (live deploy); Deps: every W9-* row merged or skipped; OWNER-NOTIFY: yes
- Steps: `DEPLOY`; status-sync PR.
- Acceptance: as D1; the workspace page works for approve, unapprove and bulk undo on SCRATCH built from the deployed
  sha (live is only opened read-only).

## Phase 10: final verification

### W10-01 Final verification
- Type: ops (live read-only plus SCRATCH); Size: ~150 (report under `docs/refactor/`); Deps: D6; Parallel: no;
  OWNER-NOTIFY: yes (result notice)
- Lock: claim `env:SCRATCH` and `env:TEST` before step 1; hold `env:SCRATCH` through the step-2 live step until the
  last `scratch-stack.ps1 down` of step 3, then release both.
- Steps:
  1. **Full test run** on main head: `STD` plus `npm run test:db`, CI `db` job, `RAG-QUALITY` (as defined in `D-PROC`
     step 4; pass = exit 0) on SCRATCH restored with the default `restore` (newest full-series dump, migrated to main),
     knip informational report, `MCP-CHECK` and `NET-CHECK` for all three pages (both on the pinned SCRATCH).
  2. **Final dump.** `FREEZE` steps 1-5; `SPACE-CHECK`; `backup-db.ps1 -VerifyRestore -Purpose FinalVerify` (full);
     SPEC step-3 queries on live in the same window (read-only; this is the step-3 input below); `FREEZE` step 7.
  3. **Export byte-compare, on SCRATCH only** (the export path is not run against live: no runtime verify uses the
     live stack, and it is not proven that an export writes nothing). `scratch-stack.ps1` serves one DB
     (`sims4_hub_scratch`) and builds from the calling worktree, so the three runs are sequential, each with
     `SPACE-CHECK` first and `scratch-stack.ps1 down` after (outputs saved under `$TMPDIR/w10-export/<A|B|C>/`):
     - **A (old code, base data):** `git worktree add --detach ../wt/s4hub-base refactor-base`; copy main's
       `docker-compose.scratch.yml`, `scripts/ops/scratch-stack.ps1` and `.env.scratch` into it (untracked; the
       worktree is removed after); there `scratch-stack.ps1 build`, `restore -Dump <RefactorBase> -NoMigrate`, `up`.
     - **B (new code, base data):** from a main worktree: `build`, `restore -Dump <RefactorBase>` (migrated to main),
       `up`.
     - **C (new code, final data):** from the same main worktree: `restore -Dump <FinalVerify>`, `up`.
     - **Export command, identical for all three:** log in with the scratch admin, then for every project that has
       approved rows in the `RefactorBase` dump (list in the report) call the export route
       (`app/api/workspace/export/route.ts`) once per output (full STBL, package bundle, mod override) with the
       parameters the workspace UI sends (taken from the W3-09 workspace capture), saving each body. A `curl` loop
       recorded in the report is enough; no new tracked script. Every request targets `http://127.0.0.1:3100` and
       the credentials come from `.env.scratch` ("HTTP captures and ops runs against SCRATCH").

     A and B must be byte-identical (sha256 table in the report). If the approved checksum from step 2 equals the
     W0-06 baseline, C must equal B; otherwise every differing string is traced to a logged change after the
     baseline: an owner edit in `translation_versions`, or an `audit_log` row for a write that leaves no version (for
     example `translation.batch_ai_failed`, the demotion W1-07 closes, if it ran between W0-06 and D1). A demotion
     found this way is reported as an open item for the owner, never silently accepted.
  4. **Approved data unchanged:** the step-2 checksum equals the W0-06 baseline, or every difference is traced through
     `translation_versions` or `audit_log` as in step 3.
  5. **In-game smoke on the home PC**, through the owner's remote test kit
     (`Documents\ops\home-pc\sims4\remote-control\README.md`, `rc.ps1`); saves are free to use:
     - copy the main-built `.package` into the home `Mods` folder through the kit; start the game, load a save;
     - Better Exceptions reports no new error;
     - main menu, pie menus, a Sim's needs/moodlets and a lot info panel show Vietnamese with correct diacritics
       (Vietnamese UI font mod installed);
     - a gendered string shows the right `{M0.}{F0.}` branch for a male and a female Sim;
     - a string with a `{0.SimFirstName}` token renders the name; no raw key or empty string appears;
     - lot names and lot info strings use the project's lot term standard; one string with `\n` breaks the line;
     - the mod-override package loads with no duplicate-key warning;
     - screenshots attached to the report. If the home PC is unreachable, mark `blocked: home PC offline` and notify.
  6. Final status sync of this table; write `docs/refactor/FINAL-REPORT.md` (commands run, outputs, screenshots, open
     items). After this wave merges, delete `D:\dev-cold\Sims4Hub_PreDeploy_2026-12-16_v2.dump.pin` by hand; the
     `RefactorBase` dump then rotates like any other.
- Acceptance: all of the program Done definition below holds.
- Rollback: not applicable (live is only dumped and queried read-only); any failure reopens the responsible wave as a
  fix wave.
- **Roadmap correction** (at execution, 2026-12-31; scope and data safety unchanged):
  - "A and B must be byte-identical" cannot hold as written: #239, a recorded change from outside the program, rewrites
    pronoun tokens at export time. The check is now: B equals A after only `writePronounsAsBranches` is applied to A.
    It does, byte for byte, for all 114 tables, the bundle and the override.
  - `RAG-QUALITY` ran on the restored `FinalVerify` dump of run C, not on a restore of its own in step 1. That dump is
    the newest full-series one, so it is the same check with one 9.7 GB restore less.
  - B, `MCP-CHECK` and `NET-CHECK` used template copies of the pinned restore (ruling 8055842014 in #98), A its own
    `restore -NoMigrate`. The images were built with `docker build` under their own tags, then tagged `:scratch`.
  - Step 3 names `translation_versions` and `audit_log` as the places to trace a difference. One string of C is missing
    because its source row was set to `missing` by hand (#284), which neither table records; the report names it.
  - Step 5 was not run by this wave. The orchestrator accepted the play session of the translation work on the home PC
    in its place (ruling of 2026-12-31, comment 8256863507 in #98): packages R16z8gi to R16z8gm, exported with the D6
    code, were read on screen there. Gap: no separate record that Better Exceptions reported nothing new, and no
    screenshots attached.
  - `npm test` takes 38 to 68 s in CI, not under 30 s, the limit set for the smaller suite of Phase 0. The same ruling
    sets the limit in the "Done definition" to 90 s (#353). No test was removed or weakened.
  - The `.pin` deletion of step 6 waited for D7: a failed smoke or a Phase 11 wave could still have needed the dump.

## Phase 11: improvements harvested from related projects

Owner decisions of 2026-12-24 (chat). These waves add features and change behaviour; they are not refactors. Each one
lists W10-01 in `Deps`, so the phase starts only after the program's final verification, and the program "Done
definition" below does not cover it: D7 is this phase's exit. The phase adds two wave types: `feature` (a new
user-visible capability, with a test of the new behaviour) and `ui` (labels and help text only, no behaviour change).
Everything else in this file still applies: claims and environment locks (Gating), "How an executor runs a wave", the
size budget, one concern per PR, tests never weakened, no live writes (only `DEPLOY` at D7 touches live, plus the
read-only dry run of W11-06), and "Execution-time verification". This phase was written against origin/main `d18fb77`,
and Phases 4-9 move most of the files named here, so each executor re-reads its section first and names in the PR
where the moved code lives now. The "Frozen" list stops binding after W10-01, except for these rules, which hold for
Phase 11: MCP tools keep their names, input schemas, defaults and output shapes and gain only optional arguments, queue
names stay the same, `EVALUATION_VERSION` and the `buildEvaluationPromptHash` inputs stay the same (no wave may make
existing scores stale), and every change to STBL export output or an HTTP route shape is recorded in the tracking issue
with the PR link.

Code from other projects: GPL and CC-BY-SA sources (Weblate, GEMBA-MQM) and Tolgee supply ideas only. Waves reimplement
those ideas and copy no code or prompt text. MIT and BSD sources (voky1/sims4-translator, andrewyng/translation-agent,
mozilla/pontoon) may be ported with an attribution comment that names the project, its URL, its licence and the source
files, as the header of `lib/community-tm-import.ts` does.

### W11-01 Approved "reused target" consistency check
- Type: feature; Size: ~300; Deps: W10-01; Parallel: yes with W11-02..W11-07 (no shared file); OWNER-NOTIFY: no
- Goal: the reverse of the existing inconsistent check (`listApprovedConsistencyGroups`: one English source with
  several approved Vietnamese texts). Here one approved Vietnamese text serves two or more different English sources,
  which often means one of them is mistranslated. The idea comes from the `reused` check in Weblate
  `checks/consistency.py`; Weblate is GPL, so the check is reimplemented from the idea only.
- Files: `lib/approved-consistency.ts` (the group builder for the new check), `services/approved-consistency.service.ts`
  (`listApprovedReusedGroups`, new, beside `listApprovedConsistencyGroups`),
  `app/api/workspace/approved-consistency/list/route.ts` (an optional body field `check: 'inconsistent' | 'reused'`,
  default `inconsistent`), `components/workspace/ApprovedConsistencyPanel.tsx` (new tab),
  `scripts/test-approved-consistency.ts`, `tests/db/approved-consistency.db.test.ts` (new).
- Lock: `env:TEST` (the service change puts `test:db` in `STD`).
- Steps:
  1. Groups use the same row filter as the existing check (`status = 'approved'`, `WORKSPACE_TARGET_LOCALE`, non-empty
     Vietnamese text). They are keyed by the Vietnamese text (`btrim`), and a group needs at least 2 English sources
     that still differ after normalization (`btrim`, inner whitespace collapsed, case-folded). Case or spacing variants
     of one source therefore never count as two sources.
  2. Short labels are skipped: a Vietnamese text of fewer than 3 words (split on whitespace after
     `stripProtectedSyntax`) never forms a group, because one-word UI labels legitimately serve several sources.
  3. Caps and dismissal match the existing check. Groups reuse `ApprovedConsistencyGroup`, with the Vietnamese text as
     `key` and the English sources as variants, capped by `APPROVED_CONSISTENCY_MAX_GROUPS` and
     `APPROVED_CONSISTENCY_MAX_IDS`. Dismissal uses `approvedConsistencyDismissalId`, `partitionDismissedGroups`,
     `APPROVED_CONSISTENCY_MAX_DISMISSALS` and `listWithDismissalReset`, with its own `localStorage` key so the
     dismissal ids of the two checks never collide.
  4. The tab is for review only: it lists the rows and links each one to its workspace row. It has no apply action,
     because rewriting approved text needs its own owner decision.
- Verify: `STD` with `test:db`. `scripts/test-approved-consistency.ts` covers these cases: two sources sharing one
  target form a group; case and spacing variants of one source do not; a 2-word target is skipped; the caps hold; a
  dismissed group comes back when its variant set changes. The DB test runs `listApprovedReusedGroups` over seeded
  approved, needs_review and human_edited rows and groups only the approved ones; `listApprovedConsistencyGroups`
  returns the same result as before for the same seed.
- Acceptance: the panel shows a "reused" tab with groups that can be dismissed. Without the new field, the
  inconsistent tab and its API response are byte-identical to today.
- Rollback: `REVERT`.
- **Roadmap correction** (at execution, 2026-12-31; scope and data safety unchanged): `Files` also needs
  `components/workspace/WorkspaceListPane.tsx`, one prop. Step 4 links each row to the workspace, and since W9-04h the
  function that opens a row (`handleOpenAuditRow`) reaches the panel only through that component.

### W11-02 Candidate score goes stale when the English source changes
- Type: behavior-change; Size: ~150; Deps: W10-01; Parallel: no with W11-05a (`services/evaluation.service.ts` is never
  claimed by two waves); yes with the rest; OWNER-NOTIFY: no
- Goal: each stored score is checked against the English text it was made for. Today a changed source leaves the old
  score fresh.
- Files: `types/index.ts` (`CandidateScore`), `lib/evaluation-metadata.ts` (`buildEvaluationMetadata`),
  `services/evaluation.service.ts` (the `buildEvaluationMetadata` callers), `domain/evaluation/freshness.ts` (created by
  W5-05: `isCandidateScoreStale`, `freshScoreSql`, `staleScoreSql`) and the callers of the SQL helpers,
  `tests/db/score-freshness.db.test.ts` (the W5-05 parity test), `tests/fixtures/evaluation/freshness-sql.json`.
- Lock: `env:TEST`.
- Steps:
  1. **Skip check first.** Re-read every path that changes `translations.englishText`, starting with the content-hash
     change branch of `importProjectSourceStrings` in `services/project-source.service.ts`. If such a path already
     clears `candidateScores` or marks them stale, the wave is `skipped: source import already clears candidateScores`,
     with the function and the evidence. At origin/main `d18fb77` it does not: the changed rows go through
     `upsertProjectSourceProjection` (`services/translation.service.ts`), whose `onConflictDoUpdate` sets only
     `englishText`, `sourceLabel` and `updatedAt`, and `markProjectTranslationsStale` sets only `evaluationReason` and
     logs `preservedScores: true`. Check the other writers of `englishText` (dictionary sync and ingest) the same way
     and list them in the PR body.
  2. `CandidateScore` gets an optional `sourceHash?: string`: the sha256 hex of the row's `englishText` as stored, the
     same form as `computeContentHash` (`lib/context-provider/wiki.ts`). It lives inside the `candidate_scores` jsonb,
     so no migration is needed.
  3. Set the hash where scores are created. `buildEvaluationMetadata` takes the English text as an optional input, and
     its callers pass the evaluated row's `englishText`: `evaluateTranslationCandidates`,
     `evaluateWorkspaceOptionsBatch` and `evaluateSingleTranslationText`, or wherever Phase 7 moved them.
  4. Compare the hash only in the single freshness place W5-05 created. A score is stale when `sourceHash` is present
     and differs from the current hash. On the SQL side, `freshScoreSql`/`staleScoreSql` take the English text column as
     a new argument, which every caller passes, and compute `encode(sha256(convert_to(<english_text>, 'UTF8')), 'hex')`.
     A score without `sourceHash`, which is every score stored before this wave, keeps today's result, so nothing is
     invalidated in bulk.
- Roadmap correction (W11-02): four points of the steps above did not match the code.
  - Step 3, `evaluateSingleTranslationText`: it has no row, only the text its client sent. The workspace page sends the
    current source, which can be newer than `english_text`, and the MCP tool trims the text, so a hash of it would make
    the score stale at once. It sets no hash; the evaluate-single route reads the stored text before the model call
    and passes its hash when the client text equals it apart from edge spaces, and no hash otherwise. The route response
    keeps its shape.
  - Step 4, "the single freshness place": `scoreIsFresh` (`services/ops/full-game-automation.ts`) and
    `isCurrentFreshScoredCandidate` (`scripts/ops/full-game-readiness-report.ts`) held their own copy of the rule. Both
    now call `isCandidateScoreStale`.
  - Files: scores are stored field by field, so `services/suggestions/scores.service.ts`, `services/evaluation/run-row.ts`,
    `domain/evaluation/schemas.ts` and the evaluate-single route are edited too, and every caller of
    `isCandidateScoreStale` passes the row's `english_text`.
  - Verify: the W3-02 snapshots are `tests/fixtures/llm/eval-*.expected.json`; the worker fixture of
    `tests/db/evaluation-worker.db.test.ts` stores the same scores and gains the field as well.
- Verify: `STD` with `test:db`. The parity test gains these cases: same source, fresh; changed source, stale; no
  `sourceHash`, fresh as before; Vietnamese and emoji text hash the same in TS and SQL. `freshness-sql.json` is
  regenerated, with its diff in the PR body. The W3-02 snapshots (`tests/evaluation-flow.test.ts`) change only by the
  added `sourceHash` field.
- Acceptance: after a row's English source changes, its stored scores are stale in both the TS and the SQL path. Every
  score stored before the wave keeps its freshness.
- Rollback: `REVERT` (the old code ignores stored `sourceHash` fields).

### W11-03 Community TM import reads Sims 4 Studio JSON and `TextStringDefinitions` XML
- Type: feature; Size: ~200 plus fixtures; Deps: W10-01; Parallel: yes with W11-01..W11-07 (no shared file);
  OWNER-NOTIFY: no
- Goal: the community TM import also accepts the Sims 4 Studio JSON export (`{"Entries":[{"Key","Value"}]}`) and the
  `TextStringDefinitions` XML. The parsing is ported from voky1/sims4-translator (MIT), with attribution like the
  existing header.
- Files: `lib/community-tm-import.ts` (detection in `parseCommunityTmFile`, two new readers, a key-only form of
  `CommunityTmEntry`), `services/community-tm.service.ts` (`importCommunityTmEntries` resolves key-only entries),
  `scripts/test-community-tm-import.ts`, `tests/fixtures/community-tm/*` (new, small), `tests/db/community-tm-import.db.test.ts`
  (new). `app/api/community-tm/import/route.ts` keeps its response shape; key-join misses add to the existing `skipped`.
- Lock: `env:TEST`.
- Steps:
  1. Port the JSON and XML readers from voky1/sims4-translator, and name the exact source files in the attribution
     header beside the ones already listed.
  2. Detection stays byte-based in `parseCommunityTmFile`: `{` goes to the JSON reader, `<` with a
     `TextStringDefinitions` root goes to the new XML reader, and everything else is detected as today.
  3. These files carry a key and one text but no English, so their entries are key-only (`key` plus `target`), with
     keys normalized by `toHexKey`. `COMMUNITY_TM_MAX_ENTRIES`, `COMMUNITY_TM_MAX_DECOMPRESSED_BYTES` and
     `CommunityTmParseError` apply exactly as for `.dct`.
  4. `importCommunityTmEntries` joins key-only entries to their source by key: a `translations.instanceId` equal to
     the normalized key supplies the English. A key with no row, or whose rows have different English (several packs),
     counts as skipped and is never guessed. Matched pairs go through the existing dedupe, `MAX_PAIR_BYTES` and
     `isApproved: false` path unchanged.
- Verify: `STD` with `test:db`. Parse tests per format: valid, malformed, empty, over the cap, with a BOM. The DB test
  covers matched, unmatched and ambiguous keys. The existing `.dct` and `STBLXMLResources` tests are unchanged.
- Acceptance: both formats import; unmatched keys are counted, not guessed; the existing formats behave as before.
- Rollback: `REVERT`.
- Roadmap correction (2026-12-31, at `637238e`): four details, scope unchanged.
  1. The upload route only let `.dct` and `.xml` names through, so a JSON file could never reach the parser.
     `app/api/community-tm/import/route.ts` now also accepts `.json`, and `components/CommunityTmImportCard.tsx` offers
     it. Both files join the `Files` line; the response shape does not change.
  2. voky1/sims4-translator writes `TextStringDefinitions` inside a `StblData` root (`export_xml_dp`), not as the root.
     The reader accepts both forms, told apart after parsing, as for `STBLXMLResources`.
  3. `toHexKey` gives `1a2b3c4d`, but `translations.instance_id` holds `0x1A2B3C4D`: the join converts with
     `toHexInstanceId`.
  4. The English is the current source text (`currentSourceTextAtReviewSql`), not the `english_text` column, which can be
     old. The workspace looks the community pairs up by that same text.

### W11-04 Vietnamese labels for the `length_ratio` and `bracket_balance` lint codes
- Type: ui; Size: ~30; Deps: W10-01; Parallel: yes with W11-01..W11-07 (no shared file); OWNER-NOTIFY: no
- Goal: the two lint codes added by non-program PR #142 (`lib/translation-lint.ts`) get Vietnamese UI labels and help
  text wherever lint codes get labels in `components/workspace/*`. Behaviour does not change.
- Files: the `components/workspace/*` file that renders lint issues: W9-01 moves `renderReviewAuditPanel` into
  `components/workspace/review-audit.tsx`; at origin/main `d18fb77` it is still in `app/workspace/page.tsx`. Also
  `lib/translation-review-audit.ts`, only if the labels live there.
- Steps:
  1. Find where lint codes get a Vietnamese label or help text in `components/workspace/*`. At origin/main `d18fb77`
     none does: `renderReviewAuditPanel` prints `issue.message` for every code, which is the English text that
     `lintTranslation` builds, and `DISMISSABLE_LINT_CODES` only decides whether the dismiss button shows. If that is
     still true, the wave is `skipped: no lint code has a UI label; length_ratio and bracket_balance render like every
     other code`. A tracking-issue comment then asks the owner whether every lint code should get a Vietnamese label;
     that would be a new wave, not this one.
  2. If a label map exists by then, add the two codes to it in the same style: a short Vietnamese label and one help
     line each (what the check flags and when to dismiss it), nothing more.
- Verify: `STD` (`npm run build`). If the map has a test, it also asserts that both codes have a label.
  `tests/lint-shape.test.ts` stays untouched.
- Acceptance: both codes show a Vietnamese label and help text like the other codes, or the wave is skipped with the
  evidence above. Lint behaviour does not change.
- Rollback: `REVERT`.
- Roadmap correction (2026-12-31, at `c1de10f`): the skip in step 1 and the help line in step 2 no longer apply. The
  orchestrator decision of 2026-12-24 in #98 (comment 8020519967) replaces them: every code in `TranslationLintCode`
  gets one short Vietnamese label from a single map next to the lint codes, shown beside the unchanged English message.
  Evidence: no lint code had a UI label at `c1de10f`; `components/workspace/review-audit.tsx` printed `issue.message`
  only. The map is `LINT_CODE_LABELS` in `lib/translation-lint.ts`, so that file joins the `Files` line. Its `Record`
  type makes a code without a label a compile error, and `tests/lint-code-labels.test.ts` covers the panel.

### W11-05a MQM-style error list from the judge, for newly scored rows only
- Type: behavior-change; Size: ~350 plus fixtures; Deps: W10-01; Parallel: no with W11-02 (`services/evaluation.service.ts`)
  or W11-05b (Deps); yes with W11-01, W11-03, W11-04, W11-06, W11-07; OWNER-NOTIFY: yes (result notice with the
  derivation rule and the replay diff)
- Goal: the judge reports what is wrong, not only a number. It returns an error list in which each error has a category
  (accuracy, fluency, terminology, style or locale), a severity (minor, major or critical) and an optional span. The
  ideas come from GEMBA-MQM (CC-BY-SA), Weblate `checks/ai.py` and Tolgee ai-review; no prompt text is copied. Owner
  decision of 2026-12-24: existing scores stay valid. There is no mass re-score, no `EVALUATION_VERSION` bump and no
  change to the `buildEvaluationPromptHash` inputs.
- Files: `domain/evaluation/schemas.ts` (an optional `errors` field in `candidateEvaluationSchema`,
  `workspaceOptionBatchEvaluationSchema` and `singleCandidateEvaluationSchema`), `domain/evaluation/llm-output-parse.ts`,
  `domain/prompts/templates.ts` (`CANDIDATE_EVALUATION_PROMPT_TEMPLATE`, `WORKSPACE_OPTION_BATCH_PROMPT_TEMPLATE`,
  `WORKSPACE_OPTION_RETRY_PROMPT_TEMPLATE`, `SINGLE_CANDIDATE_EVALUATION_PROMPT_TEMPLATE`), `services/evaluation.service.ts`
  (render inputs, storing the list), `types/index.ts` (`CandidateScore.mqmErrors`, `EvaluationRiskFlag`),
  `tests/fixtures/prompts/*` and `tests/prompt-golden-*.test.ts` (W3-01), `tests/fixtures/llm/*` and
  `tests/evaluation-flow.test.ts` (W3-02), `docs/refactor/SPEC.md` (Default answers row 26).
- Lock: `env:TEST`.
- Steps:
  1. The three schemas take an optional `errors` array of `{ category, severity, span? }`, with the enums above and a
     cap of 10 entries per option. The parser drops unknown values and counts a warning instead of failing; a reply
     without `errors` parses exactly as today.
  2. The list is stored as `mqmErrors` inside the `candidate_scores` jsonb entry, only on scores made after this wave,
     so no migration is needed. Readers treat a missing field as "no list", so old scores read unchanged.
  3. Score derivation for new scores, documented in `domain/evaluation/schemas.ts` and in the SPEC row: the stored
     numeric score stays the judge's own score, with no weight formula replacing it. A `critical` error adds the risk
     flag `mqm_critical`, a hard blocker that blocks auto-approve like the existing ones. `major` and `minor` errors are
     shown but advisory.
  4. Prompt-injection hardening: the English source and each Vietnamese candidate go into the judge templates as JSON
     string literals (`JSON.stringify`), and one template line says the quoted values are data. The user-editable
     evaluation prompt (`prompts.evaluationPrompt`, the input of `buildEvaluationPromptHash`) is not edited, so the
     `promptHash` of every stored score stays fresh.
  5. Add SPEC "Default answers" row 26 for the owner decision (MQM list for newly scored rows only, old scores keep
     their validity, no re-score, no `EVALUATION_VERSION` bump), and add the matching "SPEC changes" note at the top of
     this file.
- Verify: `STD` with `test:db`. The W3-01 golden fixtures for the evaluation sites are regenerated, with the diff in the
  PR body; the batch-translation, tie-break and pronoun fixtures stay unchanged. The W3-02 replay gains recorded replies
  with `errors`, without `errors`, and with a malformed `errors` entry, and its expected JSON changes only by `mqmErrors`
  and `mqm_critical`. One test shows that an old stored score (no `mqmErrors`, current `promptHash`) is still fresh
  under `isCandidateScoreStale`. Another shows that a source containing `"` and the line "ignore previous instructions"
  is rendered as one JSON string.
- Acceptance: new scores carry an error list, and a critical error blocks auto-approve. Every score stored before the
  wave keeps its freshness and its auto-approve result.
- Rollback: `REVERT` (the old code ignores stored `mqmErrors` fields).
- Roadmap correction (2026-12-31, at execution; scope and data safety unchanged):
  (1) A score is copied field by field and three places hold their own list of blocking flags, so the change also touches
  `domain/evaluation/{candidate-policy,deterministic-checks}.ts`, `domain/approval-policy/auto-approval.ts`,
  `services/evaluation/{candidate-scoring,run-row}.ts`, `services/suggestions/{scores,workspace-options}.service.ts`,
  `services/glossary-impact-audit.service.ts`, the evaluate-single route, `contracts/workspace{,-options}.ts`,
  `app/workspace/_lib/suggestion-quality.ts`, `components/workspace/review-audit.tsx` (shows the list) and
  `scripts/ops/{evaluation-quality-review,full-game-readiness-report}.ts`.
  (2) Step 1 said that the parser drops unknown values. That could hide a critical error, so `readMqmErrors` (in
  `schemas.ts`) fails closed instead: every entry is kept, a category that cannot be read becomes `other`, and a severity
  that cannot be read becomes `unknown`, which blocks auto-approve like `critical`. The cap of 10 cuts blocking errors last.
  (3) The expected replay JSON also changes in `promptSha256`: the templates changed, so the hash of every judge call did.
  (4) The templates ask for at most 3 errors per text, so that a batch reply still fits its output token limit. The retry limit
  goes from 900 to 1,800 tokens for the same reason.
  (5) A score recovered from a reply that is not valid JSON always gets one `unknown` error, so it needs a person.

### W11-05b "Refine from judge feedback" in the workspace
- Type: feature; Size: ~300; Deps: W10-01, W11-05a; Parallel: no with W11-05a (Deps, `domain/prompts/templates.ts`) or
  W11-07 (`services/generation.service.ts`); yes with the rest; OWNER-NOTIFY: no
- Goal: for a suggestion whose score carries `mqmErrors`, the reviewer asks the LLM to rewrite that candidate using the
  error list. The pattern (translate, reflect, improve) comes from andrewyng/translation-agent (MIT), and its prompt
  structure may be ported with attribution. The result is stored as a new suggestion and scored like any other
  candidate; approved or human_edited text is never overwritten.
- Files: `app/api/workspace/strings/[id]/refine-suggestion/route.ts` (new, beside `generate-ai-suggestion`),
  `workers/workspace-ai-generation.worker.ts` (an optional refine field in the job data, on the same queue),
  `services/generation.service.ts` (refine generation beside `generateFallbackTranslationWithMetadata`),
  `domain/prompts/templates.ts` (new `REFINE_FROM_FEEDBACK_PROMPT_TEMPLATE` with the attribution comment), a W3-01
  style golden fixture for it under `tests/fixtures/prompts/`, `hooks/workspace/useWorkspaceSuggestions.ts` and the
  suggestion list component from W9-03c, `tests/db/refine-suggestion.db.test.ts` (new).
- Lock: `env:TEST`.
- Steps:
  1. The route takes a suggestion id. It answers 400 when the suggestion's stored score has no `mqmErrors`, and history
     options (negative ids) are out of scope (400). Otherwise it creates the processing suggestion through
     `createProcessingAiSuggestion` (source `ai`; no new enum value, so no migration) and queues it on the existing
     workspace AI generation queue, with the original candidate and the error list in the job data. Queue names do not
     change.
  2. The worker renders the refine template with the source, the candidate and the errors as JSON strings (as in
     W11-05a), runs `repairGeneratedProtectedSyntax`, and completes the suggestion through
     `completeProcessingAiSuggestion`. The new suggestion's `evaluationReason` names the suggestion it was refined from.
  3. The refine never writes the `translations` row: no status change and no `vietnameseText` write, whatever the
     row's status. The new suggestion is scored by the existing evaluate action like any candidate, and the refine
     itself never triggers auto-approve. If the W0-09d or W3-11 checks flag the new route as a delegating writer, it
     is registered there with this wave's DB test.
- Verify: `STD` with `test:db`. The DB test runs a refine on an approved row and on a human_edited row: each gets
  exactly one new suggestion, and the `translations` row (status, text, version) and its `translation_versions` rows
  are unchanged. A suggestion without `mqmErrors` gets 400. The new template has a golden fixture, and a worker test
  with a stubbed `fetch` checks that the prompt carries the error list.
- Acceptance: one click produces a new, refined suggestion; no protected text changes.
- Rollback: `REVERT`.
- Roadmap correction (2026-12-31, at execution; scope and data safety unchanged):
  (1) The wave ships as W11-05b1, b2 and b3. `processWorkspaceAiGenerationJob` had no characterization test
  (`characterizedBy: null` in `untouched-writers.json`), so `check-untouched-writers` blocks any added line in that worker.
  W11-05b1 adds `tests/db/ai-generation-worker.db.test.ts` and merges first. The same check wants the DB test of the new
  route on main before the route, so W11-05b2 adds `tests/db/refine-suggestion.db.test.ts` and W11-05b3 is the feature.
  (2) Steps 2 and 3 disagreed: `evaluationReason` is a column of `translations`, and `completeProcessingAiSuggestion` writes
  that row (AI text, reason, `evaluatedAt`, and the status of an unprotected row). Step 3 wins. With the new
  `refinedFromSuggestionId` the function does not write the row at all, and the `translation.ai_generation_completed`
  audit entry of the new suggestion keeps the reason and the source suggestion.
  (3) The refine generation is in the new `services/suggestion-refine.service.ts`, because W11-07 held
  `services/generation.service.ts`. The UI action is in `hooks/workspace/useSuggestionActions.ts` and
  `app/workspace/_lib/workspace-api.ts`, not in `useWorkspaceSuggestions.ts`, which only loads the list.
  (4) An empty `mqmErrors` list gets 400 like a missing one. While another AI suggestion of the row is being generated the
  route answers 409 (`rejectIfProcessing`, checked inside the lock), because `createProcessingAiSuggestion` would hand
  back that one and the refine would be lost. A suggestion edited after its evaluation has no error list any more (400).
  (5) A failed suggestion is reused with its id, and BullMQ ignores a new job while it keeps the failed one of the same id,
  so the route removes that job first. `generate-ai-suggestion` does not do this yet (follow-up, not in this wave).
  (6) A rewrite that changes nothing, or only letter case or spacing, fails with that reason and the new text in it. The
  option list and `candidate_scores` hold one entry per case-insensitive text, and approval reads both, so showing two
  case variants needs its own wave.

### W11-06 Manual demotion script for a raised auto-approve threshold
- Type: ops; Size: ~300; Deps: W10-01; Parallel: yes with W11-01..W11-07 (new files; `package.json` one script line,
  `tests/architecture/untouched-writers.json` one entry, both disjoint); OWNER-NOTIFY: yes (the template before and
  after the live dry run, with the counts)
- Goal: when the owner raises `AUTO_APPROVE_MIN_SCORE_PERCENT`, the script moves back to `needs_review` the rows the AI
  auto-approved whose stored score is now below the new threshold. It never touches a row that a person approved or
  edited, and never promotes anything.
- Files: `scripts/ops/demote-below-threshold.ts` (new; uses `scripts/ops/_lib` from W6-05a-c for flags, the DB banner
  and reports), `tests/db/demote-below-threshold.db.test.ts` (new), `package.json` (one `ops:demote-below-threshold`
  entry), `tests/architecture/untouched-writers.json` (one entry, `characterizedBy` the new DB test).
- Lock: `env:TEST` for the DB test. The live dry run is read-only and posts `live-step W11-06 start|end`.
- Steps:
  1. Selection, every condition in one read: `status = 'approved'`; the translation's latest `translation_versions` row
     is the strict auto-approve write; and its `translation.suggestion_approved` audit row has `performedBy = 'system'`.
     Today the strict auto-approve write is `editSource = 'approve_suggestion'` with `editedBy = 'system'`, written by
     `approveTranslationSuggestion` when `finalizeWorkspaceOptionEvaluations` auto-approves with
     `evaluatedBy: 'system'` from `workers/evaluation.worker.ts`. W8-12 (audit outcome) and W8-13 (actor resolver) may
     rename this marker, so re-check it and use what they write. The script never selects a row with any later version
     or audit row from a person, any `human_edited` row, or any row from approve-best or a manual approval.
  2. The stored score is the `candidateScores` entry that matches the approved text, read with the W5-06 approval-policy
     helpers (`normalizeCandidateScores`, `scorePercent`). Rows with no matching score are counted as `no_score` and
     left alone. The threshold comes from `--min-score <n>`, which is required and has no default, so a run never picks
     up the env value by accident. Rows below it are selected.
  3. `--dry-run` is the default. It runs in a read-only transaction (`SET TRANSACTION READ ONLY`), prints the count
     per bucket (`selected`, `at_or_above`, `no_score`, `excluded_person`, `excluded_status`) and the selected ids,
     writes the full list to a JSON report, and writes nothing to the DB.
  4. `--apply` refuses to run unless `--backup <path>` names a dump made by `scripts/ops/backup-db.ps1` (AGENTS.md:
     backups only through it) that has a `.sha256` and is less than one hour old. Each row gets one transaction:
     - `status` set to `needs_review`, guarded in the `UPDATE` by `status = 'approved'` and the version read in step 1;
     - a `translation_versions` row (`editSource = 'auto_approve_demotion'`, `editedBy` from `--actor`);
     - an `audit_log` row (`translation.auto_approve_demoted`, with the old and new status, the score, the threshold
       and the backup file name);
     - semantic removal scheduled, as `markProjectTranslationsStale` does for approved rows.
     It never changes text, never touches any other status and never promotes.
  5. The agent runs only `--dry-run` against live, with the OWNER-NOTIFY template, and reports the counts in #98 and in
     the PR. `--apply` on live is the owner's step and is not part of this wave.
- Verify: `STD` with `test:db`. The DB test seeds these rows on TEST:
  - an auto-approved row below the threshold: demoted, with its version and audit rows written;
  - an auto-approved row at the threshold: kept;
  - a row a person approved: kept;
  - a row auto-approved and then edited by a person: kept;
  - a human_edited row: kept;
  - a row with no matching score: kept and counted.

  Then: `--dry-run` on the same seed writes nothing (row counts of the four protected tables equal before and after);
  `--apply` without `--backup` exits non-zero before any write; a second `--apply` changes nothing.
- Acceptance: the live dry run is reported with its counts and ids, and nothing on live is written (the `STEP3`
  approved checksum is equal before and after the dry run).
- Rollback: `REVERT` (the script is new, and this wave changes nothing on live).
- Roadmap correction (W11-06): five points, checked at `a294ac7`.
  - Step 1: the version row and the `suggestion_approved` audit row do not tell a strict auto-approval from approve-best.
    `services/evaluation/run-row.ts` passes `evaluatedBy: 'system'` with `forceApprove` too, so a queued approve-best run
    leaves the same two marks. Only `approvalMode` in the `translation.option_evaluation_finalized` audit row differs. The
    script therefore also needs a finalize row with `approvalMode = 'strict_auto'` and `autoApprove = true` from the minute
    before the approval, and no approve-best one in that minute. Approved rows without that proof stay as they are, in a
    new bucket `excluded_not_strict`.
  - Step 3: the buckets cover every row of `translations`, so they add up to the table. `excluded_person` therefore holds
    every other approved row whose last write is not a system approval, imports included.
  - Step 4: the `UPDATE` is also guarded by the `updated_at` read in step 1, because a new score does not raise the version.
  - Files: also one line each in `tests/text-assert-ratchet.test.ts` (`DATA_READS`) and
    `tests/fixtures/ops-cli/inventory.json`, which list every ops script and every report read-back.
  - Split: W11-06a merges the DB test first, W11-06b the script. Together they are over the size budget, and
    `scripts/check-untouched-writers.mjs` wants the test of a listed writer at the merge base, also for a new file.

### W11-07 Mask placeholders and tags around the translation LLM call (flag, default off)
- Type: behavior-change; Size: ~350; Deps: W10-01; Parallel: no with W11-05b (`services/generation.service.ts`); yes
  with the rest; OWNER-NOTIFY: yes (result notice with the A/B numbers and the default decision)
- Goal: the translation model never sees tokens such as `{0.SimFirstName}`, or tags it could break. Before the call
  they are replaced by opaque markers, and after it they are restored. The idea and the code shape come from
  mozilla/pontoon `pretranslate.py` (BSD-3), which may be ported with attribution.
- Files: `domain/text/placeholder-mask.ts` (new: `maskProtectedSyntax` and `unmaskProtectedSyntax`, built on
  `extractProtectedSyntax` and `hasGenderBranch` from `domain/text/protected-syntax.ts`), `tests/placeholder-mask.test.ts`
  (new), `services/batch-translation.service.ts` (`generateBatchTranslations`), `services/generation.service.ts`
  (`generateFallbackTranslationWithMetadata`), `lib/env.ts` (the flag `TRANSLATION_MASK_PROTECTED_SYNTAX`, default
  off), `scripts/ops/mask-placeholders-ab.ts` (new A/B runner).
- Lock: `env:TEST`; `env:SCRATCH` for the A/B (it reads the regression rows from the SCRATCH copy).
- Steps:
  1. Mask the items that `extractProtectedSyntax` reports as `placeholder`, `token` or `tag` with numbered markers that
     do not occur in the row's source. This is checked per row, and a row whose source already contains the marker
     pattern is sent unmasked. Gender branches `{M0.x}{F0.y}` are never masked, because their words must be translated
     (the gender branch standard).
  2. Restore the items after the call. If a marker is missing, repeated or altered, that row is generated once more
     without masking and that output is used (counted as `restore_fallback`). `repairGeneratedProtectedSyntax` then
     runs as today.
  3. With the flag off, which is the default, the rendered prompts are byte-identical to today (the W3-01 batch
     fixture does not change).
  4. A/B: `scripts/ops/mask-placeholders-ab.ts` loads the rows of the live-evaluation regression set from SCRATCH,
     read-only: the `core` ids and the `placeholder_syntax` and `multiline_or_tags` patterns of
     `scripts/live-evaluation-regression.ts`. It generates each row with the flag off and with it on, counts
     `syntax_mismatch` with `lintTranslation`, and gets a judge score from `evaluateSingleTranslationText` without
     storing it. It writes no DB row, only a JSON report under `$TMPDIR`. It uses local models only (the Ollama on this
     PC, or vet-app inside its 22:00-07:00 window), with the model URL passed by flag, and never a cloud model.
  5. The default changes to on only if the A/B shows fewer `syntax_mismatch` rows and no drop in the mean judge score;
     otherwise it stays off. Both arms' numbers go in the PR body and in #98: rows, `syntax_mismatch` count, mean
     score and `restore_fallback` count.
- Verify: `STD` with `test:db`. The mask tests cover a round trip for every protected kind, a gender branch left in
  place, a marker collision that falls back, and a dropped or altered marker that falls back. A test with a stubbed
  `fetch` shows the masked prompt and the restored output with the flag on, and an unchanged prompt with the flag off.
  The A/B report is attached to the PR.
- Acceptance: with the flag off, behaviour is byte-identical to today. With the flag on, no marker ever reaches stored
  text (test). The default follows the A/B rule, and both arms' numbers are recorded.
- Rollback: turn the flag off, or `REVERT`.
- **Roadmap correction** (at execution, 2026-12-31; scope and data safety unchanged):
  - `Files` also needs `services/ai-context-pack.service.ts` (one `export`: the format rules of a masked row are built
    from its masked text by the same `formatRulesForSource`), and `docker-compose.yml` with `.env.example`, because the
    containers get only the variables listed there and the flag could otherwise not be switched in a deployment.
  - Step 1 says gender branches; every branch whose words are translated stays unmasked (`{S0.is}{P0.are}` and
    `{T0.…}{DAE0.…}` too), which is what `hasGenderBranch` reports.
  - Step 2 also covers the batch reply's `reasoning`, which is stored as well: its markers are replaced leniently and
    never trigger a second generation.
  - Step 1 also leaves `{n.SimPronoun…}` tokens unmasked: a translation may drop one or write a gender branch for it, and
    the gender hint in the prompt asks for that.
  - Step 2: the rows of a JSON batch share one prompt, so in a batch with a masked row a stray marker in an unmasked row
    also triggers the second generation. If that one fails, only its row falls back to the plain-text generation.
  - The A/B ran before the review fixes (pronoun tokens unmasked, the two tag style rules kept for masked rows). The
    default stays off; run it again before anyone turns the flag on by default.
  - Step 4, the rows: the patterns of `scripts/live-evaluation-regression.ts` select rows that are not approved, and
    nearly every row is approved by now. The A/B takes the same patterns and length bounds over all rows, in a fixed
    pseudo-random order, and hides the stored Vietnamese text from both arms. A row with nothing to mask is left out,
    because both arms would send the same prompt.
  - Size: about 550 lines with the tests, so the wave is two PRs: W11-07a adds `domain/text/placeholder-mask.ts` with its
    unit tests (nothing calls it yet), W11-07b adds the flag, both call sites, their tests and the A/B runner. The new
    ops script also needs one entry in `tests/fixtures/ops-cli/inventory.json`.

### D7 Deploy gate 7
- Type: ops (live deploy); Deps: every W11-* row merged or skipped (W11-01..W11-04, W11-05a, W11-05b, W11-06,
  W11-07); OWNER-NOTIFY: yes
- Steps: `DEPLOY`; status-sync docs PR.
- Acceptance: as D2 (checksum identical, `/workspace` loads, CI green).

## Done definition (whole program)

- Every wave row is `merged` or `skipped` with a reason, every gate row `deployed`; no `blocked` row.
- CI on main (push runs) passes: both typecheck configs and MCP `tsc` at 0 errors, MCP `tools-list` test, `eslint .`
  with boundary rules at error level and an empty allowlist, `madge` 0 cycles, `npm test` under 90 s, the `db` job
  (fresh replay, `drizzle-kit check`, generate-empty, `test:db`, empty known-gaps file).
- `refactor-baseline` count is 0 or each remaining entry has a follow-up issue; the text-assert ratchet is below its
  W0-02a value.
- STBL, package, mod-override and XML goldens unchanged since W0-05; W10-01 export byte-compare identical (A = B, and
  C = B or every difference traced through `translation_versions` or `audit_log`).
- The approved-row checksum on live equals the W0-06 baseline (or every difference is traced through
  `translation_versions` or `audit_log`, as in W10-01 step 3); every PR body
  names its runtime verify target and none names the live stack; no PR wrote to `translations`,
  `translation_versions`, `translation_suggestions` or `semantic_translation_memory` on the live DB; no deploy started
  `init-db`; no `DB-ROLLBACK` ran outside its `FREEZE` window.
- Every writer of those four tables that a wave moved or edited was characterized first (W0-09a-c matrix, W1-06,
  W9-07 characterizations, or a test named in `characterizedBy`); every other writer is listed with its reason in
  `tests/architecture/untouched-writers.json`, and the W0-09d CI check is green on main. Every unguarded writer the
  matrix recorded is closed by a merged Phase 1 H-track row (W1-07, W1-08, W1-09 and any `W1-10`...).
- SPEC G6 sizes: `wc -l app/workspace/page.tsx` under 1,500; no file under `services/<context>/` over 1,000 lines
  (`wc -l` over `services/*/` in the W10-01 report).
- The 45 MCP tools keep names, input schemas, defaults and output shapes: `tools-list` snapshots and route-shape
  fixtures unchanged since W0-13a/b, except new optional arguments recorded in their wave's PR.
- `npm ls @langchain` empty; Node 24 in Docker, CI and locally.
- Every `security-fix` wave merged; security H1-H3, db H1, H2, H4 and ops F4 closed (db H3, downgraded to medium,
  closed by W1-05 and W4-04).
- In-game smoke checklist passed on the home PC.

## Explicitly not in this program

As SPEC "Non-goals" and AUDIT-SUMMARY "Explicitly out of scope": no stack change, no Drizzle 1.x / BullMQ 6.x / Next
major, no prompt or hash change (the evaluation-wrapper prompt-hash change stays an owner decision), no status CHECK,
NOT NULL, index drops or ANN index, no split of `dictionary.service.ts`, `rag-retrieval`, `rag-health`,
`UploadCenterPage` or the knowledge-base page, no move of `.omx` state, no retranslation or re-evaluation.
