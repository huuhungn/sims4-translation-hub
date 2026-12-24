# Typecheck baseline (W0-03)

`tsconfig.scripts.json` typechecks `scripts/**`, `tests/**`, `proxy.ts` and `run-worker.ts`. Ten of the 13 errors it
found on `refactor-base` were fixed with type-only edits. The two below (a third was removed by W5-06, see the note after the table) cannot be fixed without
changing what the script does at runtime, so each carries `// @ts-expect-error refactor-baseline(W0-03): <reason>` and waits for a
later `behavior-change` wave. Find them with `git grep -n "refactor-baseline"`.

| File | Symbol | Error | Why it is not fixed here |
|---|---|---|---|
| `scripts/ops/reevaluate-fallback-scores.ts` | `markLegacyFallbackScoresNotScored`, `blockedReason` | TS2339: `blockedReason` is not a field of `CandidateScore` | The local `normalizeCandidateScores` passes stored JSON through, so a legacy `blockedReason` can be present. Reading `autoApproveBlockedReason` instead would change the reason written back to `candidate_scores`. |
| `scripts/qa/bench-rag-retrieval.ts` | `timedOutSources` mapping, `item.source` | TS2339: `RagTimedOutSource` has no `source` | The value is always `undefined` today. Switching to `label` would change the bench report output. |

W5-06 removed a third entry, `scripts/ops/stale-score-reevaluation-run.ts` (`classifyManualReview`, the legacy flag `'glossary_locked_missing'`): the W0-06 read-only scan found no persisted score carrying it and no code emits it (SPEC default answer 8), so dropping the check moves no row to another category.

W6-09b deleted `scripts/etl/import-glossary.ts`, so 3 of the ten fixes below no longer apply.

The ten type-only fixes:

- `scripts/etl/import-glossary.ts`: cast the `csv-parse` result to `Array<Record<string, string>>` (3 errors).
- `scripts/live-evaluation-regression.ts`: explicit `flatMap<Record<string, unknown>>` type argument in `readApprovalResults`.
- `scripts/ops/quality-evaluation-run.ts`: cast `filter.status` to the `translations.status` column type in `selectTranslationIds`.
- `scripts/ops/translation-draft-model-ab.ts`: annotate `rowReports` as `RowReport[]`.
- `scripts/test-evaluation-guards.ts`: drop the three keys (`text`, `sourceLabel`, `originLabels`) that `makeWorkspaceOption` set before `...overrides` and set again after it; the later values always won, so every value is unchanged (only key order differs, and no assert reads key order) (3 errors).
- `scripts/test-source-snapshot-sql.ts`: cast through `unknown` for `buildUpdateQuery`.
