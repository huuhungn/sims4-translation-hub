# Typecheck baseline (W0-03)

`tsconfig.scripts.json` typechecks `scripts/**`, `tests/**`, `proxy.ts` and `run-worker.ts`. Ten of the 13 errors it
found on `refactor-base` were fixed with type-only edits. The other three carried a
`// @ts-expect-error refactor-baseline(W0-03)` comment until a wave could change what the script does at runtime. None is left.

#351 fixed the last two. `scripts/ops/reevaluate-fallback-scores.ts` writes its reason to `autoApproveBlockedReason`, the field that the app reads; no stored score carried the old `blockedReason` key (read-only count on live, 2026-12-31). `scripts/qa/bench-rag-retrieval.ts` reports the `label` of a timed-out source, which was always `undefined` before.

W5-06 removed the other one, `scripts/ops/stale-score-reevaluation-run.ts` (`classifyManualReview`, the legacy flag `'glossary_locked_missing'`): the W0-06 read-only scan found no persisted score carrying it and no code emits it (SPEC default answer 8), so dropping the check moves no row to another category.

W6-09b deleted `scripts/etl/import-glossary.ts`, so 3 of the ten fixes below no longer apply.

The ten type-only fixes:

- `scripts/etl/import-glossary.ts`: cast the `csv-parse` result to `Array<Record<string, string>>` (3 errors).
- `scripts/live-evaluation-regression.ts`: explicit `flatMap<Record<string, unknown>>` type argument in `readApprovalResults`.
- `scripts/ops/quality-evaluation-run.ts`: cast `filter.status` to the `translations.status` column type in `selectTranslationIds`.
- `scripts/ops/translation-draft-model-ab.ts`: annotate `rowReports` as `RowReport[]`.
- `scripts/test-evaluation-guards.ts`: drop the three keys (`text`, `sourceLabel`, `originLabels`) that `makeWorkspaceOption` set before `...overrides` and set again after it; the later values always won, so every value is unchanged (only key order differs, and no assert reads key order) (3 errors).
- `scripts/test-source-snapshot-sql.ts`: cast through `unknown` for `buildUpdateQuery`.
