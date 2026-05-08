# Repo Cleanup Audit

Generated: 2026-05-07

This audit separates real feature work from local runtime state. It is intentionally conservative: do not treat untracked files as disposable by default.

## Cleanup Plan

1. Keep feature and config changes intact.
2. Delete only allowlisted local runtime/cache artifacts.
3. Leave scratch/review candidates untouched until a human reviews them.
4. Do not auto-delete anything under `app/`, `services/`, `components/`, `db/`, `workers/`, `lib/`, `hooks/`, or `mcp/`.
5. After cleanup, run typecheck, focused tests, and build.

## Dirty Tree Summary

`git status --short` grouped by top-level path currently shows the largest dirty groups:

| Group | Count | Classification | Action |
| --- | ---: | --- | --- |
| `app/` | 43 | feature_changes | keep/review by feature |
| `components/` | 30 | feature_changes | keep/review by feature |
| `.agent/` | 25 | generated_or_runtime_state plus tool config | review; only pycache is auto-safe |
| `db/` | 24 | feature_changes | keep/review, especially migrations/schema |
| `services/` | 15 | feature_changes | keep/review by feature |
| `.omx/` | 14 | generated_or_runtime_state | keep state, delete logs only |
| `lib/` | 10 | feature_changes | keep/review by feature |
| `hooks/` | 8 | feature_changes | keep/review by feature |
| `workers/` | 5 | feature_changes | keep/review by feature |
| `.understand-anything/` | 5 | generated_or_runtime_state | keep tracked knowledge state unless intentionally pruning; delete tmp only |

`git diff --numstat` shows the largest tracked changes:

| Group | Files | Added | Removed | Classification | Action |
| --- | ---: | ---: | ---: | --- | --- |
| `.understand-anything/` | 3 | 50,363 | 9,205 | generated_or_runtime_state | review before committing; likely tool output |
| `services/` | 11 | 4,624 | 299 | feature_changes | keep/review |
| `app/` | 27 | 4,269 | 767 | feature_changes | keep/review |
| `hooks/` | 7 | 775 | 114 | feature_changes | keep/review |
| `components/` | 24 | 484 | 1,673 | feature_changes | keep/review |
| `lib/` | 7 | 431 | 107 | feature_changes | keep/review |
| `workers/` | 3 | 366 | 13 | feature_changes | keep/review |
| `package-lock.json` | 1 | 141 | 165 | config_changes | review with `package.json` |
| `db/` | 3 | 127 | 4 | feature_changes | keep/review |
| `docker-compose.yml` | 1 | 116 | 56 | config_changes | review |

## Classification

### feature_changes

Keep and review as real product work:

- `app/`
- `components/`
- `services/`
- `lib/`
- `hooks/`
- `db/`
- `workers/`
- `mcp/`
- `data/`
- `scripts/`
- `types/`

### config_changes

Review, do not auto-delete:

- `.dockerignore`
- `.env.example`
- `.gitignore`
- `Dockerfile`
- `docker-compose.yml`
- `eslint.config.mjs`
- `next.config.ts`
- `package.json`
- `package-lock.json`
- `tsconfig.json`
- `.npmrc`
- `.mcp.json`

### generated_or_runtime_state

Auto-safe cleanup applies only to the allowlisted cache/log paths below. Other files in these groups may be useful tool state and need review before removal.

- `.playwright-mcp/` - delete
- `.omx/logs/` - delete
- `.understand-anything/tmp/` - delete
- `__pycache__/` and `*.pyc` - delete
- `.omx/state/`, `.omx/metrics.json`, `.omx/project-memory.json` - review/ignore, not deleted here
- `.understand-anything/fingerprints.json`, `knowledge-graph.json`, `meta.json` - review, not deleted here
- `.agentMemory/`, `.agent/`, `.roo/`, `.clinerules/`, `.kilocode/` - review, not deleted here

### scratch_or_temp

Review before delete. These are intentionally left untouched:

- `scratch/`
- `fix.py`, `fix2.py`, `fix3.py`
- `test_ws.ts`, `test_ws2.ts`, `test_ws3.ts`
- `test-xml-builder.js`
- `session_analysis_report.md`
- `.waylog/`

## Safe Cleanup Dry Run

`git clean -nd -- .playwright-mcp .omx/logs .understand-anything/tmp` reported only:

- `.omx/logs/*.jsonl`
- `.playwright-mcp/`
- `.understand-anything/tmp/`

Additional auto-safe cache files found:

- `.agent/.shared/ui-ux-pro-max/scripts/__pycache__/`
- `.agent/.shared/ui-ux-pro-max/scripts/__pycache__/*.pyc`

## Safe Cleanup Performed

The cleanup command resolved every target to an absolute path and verified each one stayed under `C:\Users\VET\sims4-translation-hub` before deletion.

Removed:

- `.playwright-mcp/`
- `.omx/logs/`
- `.understand-anything/tmp/`
- `.agent/.shared/ui-ux-pro-max/scripts/__pycache__/`
- `.agent/.shared/ui-ux-pro-max/scripts/__pycache__/*.pyc`

Post-cleanup checks found no remaining `__pycache__` directories or `.pyc` files under the workspace, and `git clean -nd -- .playwright-mcp .omx/logs .understand-anything/tmp` reported no remaining candidates.

## Exact Same-Instance Context Decision

The project already had same-instance dictionary lookup by `instanceId`, scoped by pack when available. This cleanup hardens the interface by exposing those rows as `crossLocaleExactReferences`, separate from semantic/vector dictionary context.

Policy:

- `crossLocaleExactReferences` is `reference-only`.
- Raw source text is preserved exactly in this context.
- Non-English context can help tone, Simlish, and localization intent.
- Non-English context must not be used alone for auto-approval.

## Remaining Review Items

- Decide whether `.understand-anything/*.json` is intended repo knowledge or local generated state.
- Decide whether `.agent/` and `.agentMemory/` should be committed, ignored, or kept local.
- Review scratch/temp scripts before deleting them.
- Split large feature changes into separate commits before merging.

## Lint Hygiene Pass - 2026-05-07

Scope:

- Remove lint blockers only; do not refactor broad feature code.
- Preserve current working behavior and dirty feature changes.
- Clarify dictionary reindex UI semantics without changing worker behavior.

Changes:

- Removed dead imports and unused helper code found by ESLint.
- Replaced narrow `any` usage in source ingest parsing with `unknown` plus a payload guard.
- Fixed React hook lint warnings in mounted/fetch effects by deferring state updates outside the effect body.
- Replaced raw `<img>` usage in pack UI with `next/image`.
- Clarified Prompt Settings wording: a batch job can be `completed` while source-level failures are quarantined as non-retryable embedding failures.

Verification:

- `npm run lint` - pass.
- `npx tsc --noEmit --pretty false` - pass.
- `npm run test:evaluation-guards` - pass.
- `npm run test:dictionary-reindex` - pass.
- `npm run build` - pass.
- `docker compose up -d --build web worker` - pass.

Repo hygiene note:

- `git clean -nd` is intentionally audit-only here. It would remove real feature files under `app/`, `components/`, `db/`, `services/`, `workers/`, and `mcp/`, so do not run `git clean -fd` at repo root.
- Tracked runtime/cache artifacts such as `.omx/logs/*.jsonl` and tracked `__pycache__/*.pyc` now show as deletions after safe cleanup. Keep those deletions if the goal is to remove generated artifacts from version control; restore only if those files are intentionally tracked assets.
