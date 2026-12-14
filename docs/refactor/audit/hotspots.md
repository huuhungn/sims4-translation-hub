# Refactor audit: hotspots (size x churn)

## Context

- Branch `docs/refactor-audit` at `9d77e5c`. Read-only audit; no code, DB, queue or git state was changed.
- Method: `git log --since=6.months --numstat -- '*.ts' '*.tsx'` summed per path (added + deleted lines, commit count),
  joined with current `wc -l`. Score = current lines x commits in the window. Last-30-day commit counts use `--follow`.
  The window covers 284 commits; almost all of them land after mid-November, so 6-month and 30-day churn rank the
  same files.
- Hard constraint for every step below: 167k approved Vietnamese rows live in Postgres. Every split listed here only moves
  code between files and keeps the SQL text, the transaction boundaries and the call order. None needs a migration.
- Safety net today: CI (`.github/workflows/ci.yml`) runs `tsc --noEmit`, `eslint .` and every `test:*` npm script (49)
  except `test:rag-quality`. Typecheck and tests were **not** run for this audit.

## Ranking (top 25 by lines x commits)

| # | File | Lines | Commits 6mo | Commits 30d | Churn lines | Score | Kind |
|---|------|------:|------:|------:|------:|------:|------|
| 1 | app/workspace/page.tsx | 8358 | 42 | 42 | 10398 | 351036 | UI page |
| 2 | scripts/test-evaluation-guards.ts | 2419 | 25 | 24 | 2796 | 60475 | test |
| 3 | services/workspace.service.ts | 3414 | 17 | 17 | 3865 | 58038 | service |
| 4 | app/prompts/page.tsx | 3844 | 9 | 8 | 4969 | 34596 | UI page |
| 5 | services/evaluation.service.ts | 3532 | 5 | 4 | 3741 | 17660 | service |
| 6 | app/ai-tasks/page.tsx | 4049 | 4 | 3 | 5443 | 16196 | UI page |
| 7 | services/ollama.service.ts | 1726 | 9 | 8 | 2851 | 15534 | service |
| 8 | services/translation-suggestions.service.ts | 2960 | 5 | 4 | 3038 | 14800 | service |
| 9 | lib/translation-lint.ts | 591 | 24 | 24 | 1272 | 14184 | lib |
| 10 | services/dictionary-reference-memory.service.ts | 3318 | 4 | 3 | 3339 | 13272 | service |
| 11 | services/rag-retrieval.service.ts | 1844 | 7 | 6 | 1974 | 12908 | service |
| 12 | services/rag-health.service.ts | 2038 | 6 | 5 | 2374 | 12228 | service |
| 13 | lib/protected-syntax.ts | 500 | 15 | 15 | 967 | 7500 | lib |
| 14 | services/glossary.service.ts | 786 | 8 | 8 | 1018 | 6288 | service |
| 15 | services/ai-context-pack.service.ts | 556 | 11 | 10 | 602 | 6116 | service |
| 16 | components/UploadCenterPage.tsx | 2021 | 3 | 3 | 2358 | 6063 | UI |
| 17 | scripts/ops/approved-quality-sweep.ts | 1009 | 6 | 5 | 1035 | 6054 | ops script |
| 18 | scripts/test-rag-quality-lab.ts | 734 | 8 | 7 | 1025 | 5872 | test |
| 19 | services/glossary-impact-audit.service.ts | 706 | 8 | 8 | 925 | 5648 | service |
| 20 | app/knowledge-base/page.tsx | 2566 | 2 | 2 | 3052 | 5132 | UI page |
| 21 | scripts/test-translation-lint.ts | 252 | 19 | 19 | 502 | 4788 | test |
| 22 | mcp/sims4-hub-mcp-server/src/index.ts | 1462 | 3 | 3 | 1504 | 4386 | MCP server |
| 23 | services/semantic-memory.service.ts | 1006 | 4 | 3 | 1217 | 4024 | service |
| 24 | services/project.service.ts | 994 | 4 | 3 | 1083 | 3976 | service |
| 25 | app/glossary/page.tsx | 636 | 6 | 6 | 1029 | 3816 | UI page |
| - | services/dictionary.service.ts | 2836 | 1 | 1 | 2836 | 2836 | service (cold, see L1) |

Split candidates are the large files, ranks 1-12 and 16, 20, 22. Ranks 9, 13, 14, 15 and 21 are small files that
change often: keep them whole and add tests rather than split them.
The split plans below cover the eight largest product files with recent churn: ranks 1, 3, 4, 5, 6, 7, 8 and 10.
Rank 2 is a test file and is covered by finding M6.

---

## Findings

### H1. `app/workspace/page.tsx` is an 8.4k-line god component that changes in every PR
- Severity: high. Effort: L.
- Evidence:
  - `app/workspace/page.tsx:1963` `function WorkspacePageContent()` runs to `:8324`, about 6,360 lines in one component.
  - 32 `useState`, 31 `useEffect`, 147 hook calls in total; 27 refs declared at `:2340-2405`.
  - 26 raw `fetch(` calls, 17 of them with an inline `'x-editor-id': EDITOR_ID` header (`:633` `const EDITOR_ID = 'admin@sims4.local'`).
  - Pure helpers fill `:675-1961`: score/risk badges `:688-940`, review-audit renderers `:941-1202`, option origin and queue
    status helpers `:1216-1464`, glossary highlight and diff `:1598-1885`.
  - Local DTO types fill `:103-632` (24 response types) and duplicate service types (see M4).
  - Large handlers: `runVanillaWorkspaceSync` `:3150-3460` (310 lines), `handleConfirmDialog` `:5174-5406` (230 lines, one
    `if` branch per `confirmDialog.action`, union at `:564-607`).
  - JSX `return (` at `:5899-8324` (2,400 lines): list pane `:6474`, a hidden duplicate pane `:6933` (see L2), editor/detail
    pane `:7139`, queue tracker `:8305`.
  - 42 commits in 6 months, all in the last 30 days.
- Why it matters: every workspace feature touches the same file. Merge conflicts and review cost grow with it. React
  re-renders the whole tree on any of 32 state changes, and nothing in the file can be unit-tested without mounting the page.
  This is the screen used to approve translations, so a regression here hits live data directly.
- Recommended step: see split plan 1. Start with pure helpers and types (no React behavior change), then the API client, then
- Verification: confirmed, one count wrong. `WorkspacePageContent` runs `:1963` to `:8322`; `EDITOR_ID` at `:633` with 17 inline `'x-editor-id': EDITOR_ID` headers; anchors `:564`, `:3150`, `:5174`, `:5899`, `:6474`, `:6933`, `:7139`, `:8305` match. `useState` is 60 calls, not 32 (architecture A13 has the right figure); 31 `useEffect`; 28 `useRef` in `:2340-2405`.
  panels as components, then handler hooks.

### H2. 15 test files assert on the source text of hotspot files, so moving code breaks tests, not behavior
- Severity: high. Effort: M.
- Evidence:
  - `scripts/test-evaluation-guards.ts:1843-1873` reads 30 source files with `readFileSync`, including
    `services/evaluation.service.ts`, `services/ollama.service.ts`, `services/translation-suggestions.service.ts`,
    `services/dictionary-reference-memory.service.ts`, `app/ai-tasks/page.tsx`. It then runs 368 `assert.match` /
    `assert.doesNotMatch` checks on that text (for example `:1874` `assert.match(ragRetrievalSource, /pinRequiredEvidence\('glossary'\)/)`).
  - 15 files under `scripts/test-*.ts` and `tests/*.ts` read app/service source this way. The most-read paths are
    `hooks/workspace/useWorkspaceList.ts` (18 reads), `app/workspace/page.tsx` (6, in `scripts/test-ai-task-workspace-links.ts`,
    `scripts/test-rag-quality-lab.ts`, `scripts/test-workspace-source-changed-filter.ts` and 4 others) and
    `services/workspace.service.ts` (5).
- Why it matters: a pure move of a function to a new file fails CI even though nothing changed at runtime. Engineers
  then "fix" tests by loosening the regexes, which drops a guard without anyone noticing. This is the main hazard for the
  whole refactor.
- Recommended step: Wave 0, before any split. Add a helper `scripts/lib/read-module-source.ts`. It returns the
- Verification: confirmed. `scripts/test-evaluation-guards.ts:1843-1873` holds 31 `readFileSync` calls (32 in the file); 368 `assert.match`/`doesNotMatch`, 364 of them on `*Source` variables; `:1874` matches. 16 test files read app/services/hooks/components/lib paths; `hooks/workspace/useWorkspaceList.ts` is read 18 times.
  concatenated source of a module and its split siblings, for example `readModuleSource('services/evaluation')` reads
  `services/evaluation.service.ts` plus `services/evaluation/*.ts`. Point every `readFileSync('<hotspot>')` at it. Splits can
  then move code without touching assertions. Each split PR must show the same assertion count passing before and after.
  Over time, replace source regexes that guard behavior with behavioral tests.

### H3. `services/workspace.service.ts` mixes list SQL, row mutations, dictionary sync and file export, and imports from `scripts/`
- Severity: high. Effort: L.
- Evidence:
  - Filter/SQL builders `:398-897` (about 30 functions: `buildDisplayStatusSql` `:438`, `buildAiScoreWhere` `:525`,
    `buildWorkspaceWhereClause` `:683`, cursor codec `:808-853`).
  - Read side: `listWorkspaceStrings` `:1442-1859` (417 lines), `countWorkspaceStrings` `:1859-2005`, `getWorkspaceStringById` `:2111-2405`, `resolveWorkspaceFocus` `:2409`.
  - Write side touching approved rows: `approveWorkspaceString` `:2744`, `unapproveWorkspaceString` `:2861`,
    `deleteWorkspaceString` `:2935`, `bulkDeleteTranslations` `:2998`, `bulkApproveTranslations` `:3111`,
    `revertBulkApproval` `:3238`, `bulkUnapproveTranslations` `:3311`.
  - Export/package: `:1147-1442` (`exportWorkspaceStbl` `:1242`, `exportWorkspacePackage` `:1278`,
    `exportWorkspaceModOverride` `:1294`, `exportWorkspacePackageBundle` `:1377`).
  - Layering inversion: `:36-37` import `@/scripts/release/mod-override` and `@/scripts/release/package-readback` into a
    runtime service.
  - 21 importers. 17 commits in the last 30 days.
- Why it matters: the bulk approve/unapprove/delete paths write directly to the 167k approved rows. They sit next to
  frequently edited filter SQL, so unrelated filter PRs put them in every diff and review. The export code pulls release
  scripts into the Next.js server bundle.
- Recommended step: split plan 2. Keep `services/workspace.service.ts` as a barrel that re-exports, so all 21 importers stay
- Verification: confirmed. Every anchor matches (`:438`, `:525`, `:683`, `:808`, `:1147`, `:1242`, `:1278`, `:1294`, `:1377`, `:1442`, `:1859`, `:2111`, `:2409`, `:2744`, `:2861`, `:2935`, `:2998`, `:3111`, `:3238`, `:3311`, `:36-37`); 21 importing files.
  unchanged.

### H4. `services/evaluation.service.ts` combines deterministic Vietnamese heuristics, LLM orchestration and tie-break judging
- Severity: high. Effort: L.
- Evidence:
  - Output parsing `:269-436` (`stripJsonCodeFence`, `extractBalancedJsonObject`, `parseWorkspaceOptionBatchEvaluationOutput` `:418`).
  - Static policy data `:517-549` (`VIETNAMESE_COMMON_WORDS`), `:635-803` (`KNOWN_TERM_TRANSLATION_POLICIES`, about 170
    lines of data), `:1029-1088`, `:1197-1312` (proper-name sets).
  - Deterministic checks `:804-1613` (term adjustments, language guard, source-copy detection, reasoning grounding
    `validateReasoningGroundingWithMetadata` `:1574`).
  - Safety and finalization `:1614-1850` (`inspectTranslationCandidate` `:1626`, `finalizeCandidateEvaluation` `:1776`).
  - Context-pack compaction `:1998-2254`. Candidate policy `:2255-2441` (`applyCandidateCloseTiePolicy` `:2294`, RAG evidence gate `:2333`).
  - LLM orchestration: `evaluateTranslationCandidates` `:2442-2628`, `evaluateWorkspaceOptionsBatch` `:2629-3227` (600-line
    function), `evaluateSingleTranslationText` `:3228-3394`. Tie-break judge `:3395-3532`.
- Why it matters: the deterministic guards decide which candidates may be auto-approved. A 600-line async function that
  mixes timeouts, retries and policy cannot be tested in pieces. The pure policy parts are the most valuable to test and
  are the easiest to move.
- Recommended step: split plan 4.
- Verification: confirmed. Anchors `:269`, `:418`, `:517`, `:635`, `:1574`, `:1626`, `:1776`, `:2294`, `:2333`, `:2442`, `:2629`, `:3228`, `:3395` match; `evaluateWorkspaceOptionsBatch` spans `:2629-3227` (about 600 lines).

### M1. `app/prompts/page.tsx` hosts five unrelated admin features in one 2,950-line component
- Severity: medium. Effort: M.
- Evidence:
  - `export default function PromptsPage()` `:570-3527`, with 35 `useState` and 5 `useEffect`.
  - Loaders and actions for prompt editing (`refreshPrompts` `:674`, `handleSave` `:891`, `resetToRecommendedPrompt` `:924`).
  - Dictionary vector index operations (`loadDictionaryIndexStatus` `:746`, `queueDictionaryReindex` `:1035`,
    `stopDictionaryRun` `:1086`, `resetDictionaryVectorIndex` `:1174`, reset dialog `:1753-1790`).
  - RAG health and quality (`loadRagHealth` `:769`, `runRagQualityEval` `:807`), and context preview (`loadContextPreview` `:1017`).
  - Glossary impact audit (`loadGlossaryImpactAudit` `:1249`, `queueGlossaryImpactDeepEvaluate` `:1320`,
    `queueGlossaryImpactAiTranslate` `:1396`, localStorage keys `:284-287`, `:3570-3640`).
  - It calls 14 distinct API paths.
- Why it matters: the destructive vector-index reset dialog shares a state scope with prompt editing. Any prompt-UI change
  re-renders and re-reviews the reset path.
- Recommended step: split plan 3.
- Verification: confirmed. `PromptsPage` runs `:570` to `:3525`; all handler anchors match; 34 `useState` and 4 `useEffect` inside the component (report says 35 / 5, minor); 14 distinct `/api` paths. The localStorage block at `:3570-3640` is outside the component, which does not change the finding.

### M2. `app/ai-tasks/page.tsx` keeps about 1,700 lines of pure payload readers inside a page module
- Severity: medium. Effort: M.
- Evidence: pure helpers `:183-1925` (`readApprovalSummary` `:889`, `readRagSourceCircuitSummary` `:955`,
  `buildEvaluationTimingDetail` `:1179`, `formatJobProgress` `:1313-1392`, `buildLlmDebugBundle` `:1706-1897`). The page
  component is at `:1926-2855` and the sub-components at `:2855-4049` (`JobDetailDrawer` `:2855`, `FullTranslatePanel` `:3451`,
  `RagOllamaHealthPanel` `:3645`). `scripts/test-evaluation-guards.ts:1850` reads this file as text.
- Why it matters: the readers parse untyped job payloads (`value: unknown`) and nothing tests them directly. They are
  copied rather than shared with `components/packs/PacksExplorer.tsx:196` (`formatDate`) and with other pages.
- Recommended step: split plan 5.
- Verification: confirmed. Anchors `:183`, `:889`, `:955`, `:1179`, `:1313`, `:1706`, `:1926`, `:2855`, `:3451`, `:3645` match; `formatDate` is copied at `app/ai-tasks/page.tsx:684` and `components/packs/PacksExplorer.tsx:196`; three test files read the page as text.

### M3. `services/ollama.service.ts` has four copy-pasted concurrency pools
- Severity: medium. Effort: M.
- Evidence: the same remove/release/grant/drain/acquire set repeats four times. Ollama chat: `:236`, `:305-366`. OpenModel
  chat: `:247`, `:368-428`. NineRouter chat: `:258`, `:430-490`. Ollama RAG: `:556-628`. Each pool also has its own
  `normalize*QueueTimeoutMs` (`:269-303`) and `runWith*Slot` (`:630-701`). Rate-limit waiters `:492-555` are duplicated
  as well.
- Why it matters: a fix to queue-timeout or abort handling has to be made four times. A drift between copies changes
  throughput or causes stuck jobs in workers that write suggestions.
- Recommended step: split plan 6, which uses one `createSlotPool(config)` factory and keeps the exported function names.
- Verification: confirmed with a caveat the refactor must keep. Four remove/release/grant/drain/acquire sets sit at the cited lines, plus two rate-limit waiters (`waitForOpenModelRateLimit` `:492`, `waitForNineRouterRateLimit` `:524`). The copies are not identical: the Ollama chat pool sets `priority: getLocalAiPriority()` and enqueues with `enqueueLocalAiWaiter` (priority order), while OpenModel uses `push` (FIFO). A `createSlotPool` factory must take the enqueue strategy as config, or the refactor changes scheduling.

### M4. Workspace types and helpers are duplicated across page, hooks, components and service
- Severity: medium. Effort: S.
- Evidence:
  - `WorkspaceListItem` is declared at `app/workspace/page.tsx:103`, `services/workspace.service.ts:115` and
    `hooks/workspace/useWorkspaceList.ts:12` (`WorkspaceListItemHook`). `WorkspaceDetail` is at `page.tsx:150` and
    `workspace.service.ts:162`.
  - `normalizeDisplayStatus` appears three times: `app/workspace/page.tsx:1444`, `components/workspace/WorkspaceListRow.tsx:33`,
    `hooks/workspace/useWorkspaceDetail.ts:85`.
  - `getWorkspaceOptionKey` is at `app/workspace/page.tsx:1216` and `services/translation-suggestions.service.ts:605`.
  - `getErrorMessage` is copied into 6 services (`ollama.service.ts:795`, `rag-health.service.ts:2032`,
    `rag-retrieval.service.ts:755`, `semantic-memory.service.ts:229`, `context.service.ts:322`,
    `dictionary-reference-memory.service.ts:1145`).
- Why it matters: the copies drift silently. A new display status added in the service without updating all three
  normalizers shows up as the wrong label or filter in the approval UI.
- Recommended step: Wave 1. Create `types/workspace-dto.ts`: client-safe DTOs that the service, hooks and page import, with
- Verification: confirmed. All anchors match; six `getErrorMessage` copies at the cited lines; the `normalizeDisplayStatus` copies in `app/workspace/page.tsx:1444` and `components/workspace/WorkspaceListRow.tsx:33` are identical today apart from the parameter name.
  no drizzle imports. Create `lib/workspace-display-status.ts` (one `normalizeDisplayStatus`) and `lib/errors.ts#getErrorMessage`.
  This is pure moves and deletes.

### M5. `services/translation-suggestions.service.ts` mixes approval policy, score persistence and suggestion CRUD
- Severity: medium. Effort: M.
- Evidence:
  - `deleteTranslationHistory` sits at `:6-150`, between two import blocks (imports at `:1-4`, then `:51-65`).
  - Approval policy constants and predicates are at `:371-560` (`RECOMMENDED_SCORE_PERCENT`, `AUTO_APPROVE_MARGIN_PERCENT`,
    `FORCE_APPROVE_MIN_SCORE_PERCENT`, `isSafeAutoApprovalCandidate` `:513`, `isForceApprovalEligibleCandidate` `:530`) and at
    `:1863-1970` (`rankWorkspaceScores` `:1915`, `autoApproveWorkspaceOption` `:1942`).
  - Option assembly is at `:593-1240`.
  - Score writes: `recordWorkspaceOptionEvaluationScore` `:1356-1659` (300 lines), `finalizeWorkspaceOptionEvaluations` `:1971-2169`.
  - CRUD is at `:2170-2871`. `bulkApproveHighestScoredTranslations` is at `:2872`.
  - `RECOMMENDED_SCORE_PERCENT = 95` is defined again in `app/workspace/page.tsx:645`.
  - 19 importers.
- Why it matters: auto-approval rules decide which AI text becomes "approved" without a human. Today they cannot be read
  or tested apart from DB code.
- Recommended step: split plan 7.
- Verification: confirmed. `deleteTranslationHistory` at `:6` sits between import blocks `:1-4` and `:51-65`; constants at `:371-373`; anchors `:513`, `:530`, `:1356`, `:1915`, `:1942`, `:1971`, `:2170`, `:2872` match; `RECOMMENDED_SCORE_PERCENT = 95` is repeated at `app/workspace/page.tsx:645`.

### M6. `scripts/test-evaluation-guards.ts` is one 2,400-line `main()` with 836 asserts
- Severity: medium. Effort: M.
- Evidence: `async function main()` runs from `:21` to `:2419` (`void main()`). It has 836 `assert` uses, 368 of them
  regexes on source text (see H2). 25 commits in 6 months, 24 in the last 30 days, so it is the second hottest file.
- Why it matters: the first failing assert hides every later one, so CI shows a single failure per run and nobody can run
  a subset. Every evaluation PR edits the same function, which causes merge conflicts.
- Recommended step: after Wave 0, split it into `scripts/test-evaluation-guards/{parsing,deterministic,policy,source-guards}.ts`
- Verification: confirmed. `async function main()` at `:21`, `void main()` at `:2419`; 835 `assert` calls; a single `main` means the first failure stops the run.
  with a tiny runner that collects failures. Keep the npm script name `test:evaluation-guards` so CI does not change.

### M7. `services/dictionary-reference-memory.service.ts` bundles six concerns of the vector index
- Severity: medium. Effort: M.
- Evidence:
  - Missing diagnostics `:253-544`.
  - Embedding input building `:545-1007` (`sanitizeDictionaryTextForEmbedding` `:610`, `buildDictionaryEmbeddingInput` `:671`,
    stop-word sets `:726-774`, `buildDictionaryEmbeddingAttempts` `:959`).
  - Run/queue lifecycle `:1069-1995` (`queueDictionaryReferenceJob` `:1179`, `requestDictionaryReferenceReindexRunStop` `:1663`,
    `resetDictionaryVectorIndex` `:1850`).
  - Status `:1996-2398`. Failures `:2399-2624`. Sync and batch reindex `:2659-2984`.
  - Retrieval `:2985-3318` (`getDictionaryReferenceMatches` `:3195`, lexical preflight `:3089-3194`).
  - 15 importers. `scripts/test-evaluation-guards.ts:1857` reads it as text.
- Why it matters: retrieval, the hot read path used in every translation, shares a module with the destructive reset at
  `:1850`. `DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION` (`:48`) must change together with the embedding-input code,
  so that pair has to stay in one file.
- Recommended step: split plan 8.
- Verification: confirmed, minor naming fix. Anchors `:48`, `:253`, `:545`, `:610`, `:671`, `:726`, `:959`, `:1069`, `:1179`, `:1663`, `:1850`, `:1996`, `:2399`, `:2659`, `:2985`, `:3089`, `:3195` match. The reset function at `:1850` is `resetDictionaryReferenceVectorIndex`, not `resetDictionaryVectorIndex`; 16 importing files, not 15.

### L1. `services/dictionary.service.ts` is large but cold; defer it
- Severity: low. Effort: L.
- Evidence: 2,836 lines and 1 commit in 6 months. `upsertDictionaryRecords` `:1133-1746` is one 614-line function. Ingest
  entry points are at `:1747-1862` and `:2212`, and snapshot preview at `:586-852`.
- Why it matters: it is the import path that writes sources and marks translations stale (`markTranslationsStaleForChangedSources`
  `:867`). Splitting it carries risk to live data and the churn does not justify it now.
- Recommended step: do not split in this refactor. If it becomes hot, first add a dry-run fixture test around
- Verification: unverified (low severity; this pass checked only high and medium findings)
  `parseDictionaryUploadPayload` `:1080` and `parseSimpleVietnameseRows` `:2141`. Then extract the pure parsing at `:188-660`
  and `:2035-2211` into `lib/dictionary-import/parse.ts`, leaving the transactional `upsertDictionaryRecords` untouched.

### L2. Hidden duplicate detail pane in the workspace page
- Severity: low. Effort: S.
- Evidence: `app/workspace/page.tsx:6933` `<section className="hidden">` holds about 205 lines of JSX ("Ngữ cảnh" context
  panel) that always render with `display:none`. The live editor pane starts at `:7139`. `git blame` shows the line
  last touched on 2026-12-14 (`0ba3de1`).
- Why it matters: it adds dead DOM and reconciliation cost on every keystroke in the draft editor, and it doubles the
  places a reviewer has to check.
- Recommended step: confirm no ref, test or selector targets it (grep the tests for its text), then delete it in its own PR
- Verification: unverified (low severity; this pass checked only high and medium findings)
  before the Wave 3 component extraction.

### L3. `lib/translation-lint.ts` is small but has the highest churn per line
- Severity: low. Effort: S.
- Evidence: 591 lines and 24 commits in 30 days. All rules run inline in `lintTranslation` `:420-582`. Vietnamese syllable
  tables are at `:194-249`, and encoding-damage detection at `:348-395`.
- Why it matters: every new lint rule edits the same 160-line function. Splitting the file further would not help.
- Recommended step: optional. Move to a rule array (`const RULES: LintRule[]`) inside the same file so new rules are
- Verification: unverified (low severity; this pass checked only high and medium findings)
  additions only. Do not split the file.

### L4. Workspace option DTO lives in a service, which gives evaluation and suggestions a mutual import
- Severity: low. Effort: S.
- Evidence: `services/evaluation.service.ts:37` `import type { WorkspaceOptionDto } from './translation-suggestions.service'`
  while `services/translation-suggestions.service.ts:63` imports `resolveTieWithLlmJudge` from `./evaluation.service`.
  `services/workspace.service.ts:31` imports the same DTO. The evaluation-side import is type-only, so there is no runtime
  cycle today.
- Why it matters: when evaluation is split, a value import added by mistake creates a real ESM cycle in the worker bundle.
- Recommended step: move `WorkspaceOptionDto` and related option types to `types/workspace-options.ts` during Wave 1.
- Verification: unverified (low severity; this pass checked only high and medium findings)

---

## Split plans for the top 8

All plans keep the old file as a **barrel** (`export * from './x/...'`) until every importer is migrated, so each PR is a
pure move with no change to call sites. After each move, run `tsc --noEmit`, `eslint` and all `test:*` scripts, comparing
assertion counts with the pre-move run.

### 1. `app/workspace/page.tsx` (8,358 lines) -> `app/workspace/_lib/*`, `components/workspace/*`, `hooks/workspace/*`
| New file | What moves (current lines) | Seam |
|---|---|---|
| `types/workspace-dto.ts` | response/DTO types `:103-542` (shared with service, see M4) | type-only |
| `app/workspace/_lib/workspace-ui-types.ts` | UI-only types `:543-632` (`SaveState`, `WorkspaceConfirmDialogState`, draft history types) | type-only |
| `app/workspace/_lib/constants.ts` | `:633-674` constants, page-size limits, button variant classes | pure |
| `app/workspace/_lib/suggestion-score.ts` | `:675-940` score, risk, deep-evaluate predicates (`getSuggestionScorePercent`, `shouldOfferDeepEvaluate` ...) | pure functions, unit-testable |
| `components/workspace/ReviewAuditPanel.tsx`, `WhyThisScore.tsx` | `renderReviewAuditPanel` `:941`, `renderWhyThisScore` `:1052` | render-only |
| `app/workspace/_lib/workspace-options.ts` | `:1203-1464` option keys/origin labels, queue status helpers, `upsertWorkspaceOption` | pure |
| `app/workspace/_lib/status-meta.ts` | `statusMeta` `:1464`, `displayStatusMeta` `:1497`, filter labels `:1537-1597` | pure |
| `app/workspace/_lib/glossary-highlight.tsx` | `:1598-1779` highlight ranges and `renderSourceText` | pure + render |
| `app/workspace/_lib/text-diff.tsx` | `:1780-1885` `buildTextDiff`, `renderDiffText` | pure |
| `app/workspace/_lib/workspace-api.ts` | a typed client wrapping the 26 `fetch` calls, `readJsonResponse` `:1936`, the `x-editor-id` header | I/O boundary. Keep URLs, methods and bodies byte-identical |
| `hooks/workspace/useDraftEditor.ts` | draft history `:2675-2836` (`setDraftTextWithHistory`, undo/redo, insert) and refs `:2389-2394` | owns its refs, returns handlers |
| `hooks/workspace/useWorkspaceEditHistory.ts` | `applyTextChanges` `:3528`, `pushEditOperation`, `handleUndo/Redo` `:3574-3622`, refs `:2386-2388` | same |
| `hooks/workspace/useVanillaWorkspaceSync.ts` | `runVanillaWorkspaceSync` `:3150-3459`, `handleRetryWorkspaceSync` `:5461` | inputs: scope ids; outputs: syncing flag, run fn |
| `hooks/workspace/useWorkspaceBulkActions.ts` | `:4630-5059` bulk approve/best/undo/unapprove/delete/cancel, filter-scope queueing | uses `workspace-api.ts` |
| `hooks/workspace/useSuggestionActions.ts` | `:3959-4413` create/save/evaluate/clear/approve/delete suggestion, unapprove, delete | same |
| `hooks/workspace/useConfirmDialog.ts` | `handleConfirmDialog` `:5174-5405`, one handler per `action` in a map | switch -> handler map |
| `components/workspace/WorkspaceListPane.tsx` | JSX `:6474-6932` (list, pagination, `Virtuoso` `:6666`) | props from hooks |
| `components/workspace/WorkspaceEditorPane.tsx` | JSX `:7139-8304`, then sub-split into `SuggestionOptionsList`, `MemoryMatches` (`FuzzyMatchSource` uses `:7678-7810`) | props |
| `components/workspace/WorkspaceExportMenu.tsx` | `changePackSelection` `:5789` to `downloadWorkspaceExport` `:5835` plus its JSX | self-contained |

Order: pure files, then the API client, then the leaf components, then hooks. Re-point the 6 source-reading tests through
the Wave 0 helper first. Target: page under 1,500 lines that composes hooks and panes.

### 2. `services/workspace.service.ts` (3,414 lines) -> `services/workspace/*`
| New file | What moves | Seam |
|---|---|---|
| `services/workspace/row-id.ts` | `makeTargetRowId`, `makeSourceRowId`, `parseWorkspaceRowId` `:282-314`, paging `:325-337` | pure |
| `services/workspace/filters-sql.ts` | `:398-897` all `build*Where`/`*Sql` builders, cursor codec `:808-853`, `buildSuggestionSelects` `:855` | returns `SQL`, no I/O. Test by `toSQL()` snapshot |
| `services/workspace/list-item.ts` | `deriveWorkspaceDisplayStatus` `:897`, `toWorkspaceListItem` `:944` | pure mapper |
| `services/workspace/query.service.ts` | `listWorkspaceStrings` `:1442`, `countWorkspaceStrings` `:1859`, `listWorkspaceTranslationIdsForBulkScope` `:2005`, `getWorkspaceStringById` `:2111`, `resolveWorkspaceFocus` `:2409` | read-only |
| `services/workspace/mutations.service.ts` | `ensureWorkspaceTargetForRowId` `:2495` to `bulkUnapproveTranslations` `:3311` (autosave, approve, unapprove, delete, bulk ops, revert) | **moved verbatim**, transactions unchanged. Review against approved-row risk |
| `services/workspace/dictionary-sync.service.ts` | `scheduleSemanticRemovalBatch` `:1052`, `syncWorkspaceFromDictionary` `:1072` | |
| `services/workspace/export.service.ts` | `:1147-1441` STBL/package/mod-override/bundle/preflight | owns the `@/scripts/release/*` imports. Later move `mod-override` and `package-readback` into `lib/release/` |
| `services/workspace.service.ts` | barrel re-exports plus `WORKSPACE_DISPLAY_STATUSES` and public types | 21 importers unchanged |

### 3. `app/prompts/page.tsx` (3,844 lines) -> one page that composes feature panels
| New file | What moves |
|---|---|
| `app/prompts/_components/PromptEditorPanel.tsx` + `usePromptEditor.ts` | `findPromptForModel` `:44`, provider formatting `:56-69`, `refreshPrompts` `:674`, `handleSave` `:891`, `resetToRecommendedPrompt` `:924`, runtime prompt alias `:1897-1898` |
| `app/prompts/_components/DictionaryIndexPanel.tsx` + `useDictionaryIndex.ts` | `loadDictionaryIndexStatus` `:746`, `queueDictionaryReindex` `:1035`, `stopDictionaryRun` `:1086`, `CoverageRow` `:3827`, `DictionaryMetricTile` `:3642`, `DictionaryMissingSampleDrilldown` `:3664` |
| `app/prompts/_components/DictionaryResetDialog.tsx` | `resetDictionaryVectorIndex` `:1174`, reset dialog state `:1753-1790`, JSX at `:2010`. Keep the typed confirmation phrase logic verbatim |
| `app/prompts/_components/RagHealthPanel.tsx` | `loadRagHealth` `:769`, `runRagQualityEval` `:807`, `getMetricNumber` `:3801`, `formatMetricPercent` `:3811`, `formatAge` `:3816` |
| `app/prompts/_components/ContextPreviewPanel.tsx` | `loadContextPreview` `:1017`, `PromptDiffCard` `:3709`, `PreflightChecklist` `:3743` |
| `app/prompts/_components/GlossaryImpactPanel.tsx` + `_lib/glossary-impact.ts` | `:284-287` storage keys, `loadGlossaryImpactAudit` `:1249`, the two queue actions `:1320-1563`, helpers `:3570-3640` |
| `app/prompts/_lib/types.ts` | types `:70-283`, `:288-569` |

Seam: each panel owns its state. The only shared state is the active model name, passed as a prop.

### 4. `services/evaluation.service.ts` (3,532 lines) -> `services/evaluation/*`
| New file | What moves |
|---|---|
| `services/evaluation/schemas.ts` | zod schemas and result types `:39-262` |
| `services/evaluation/llm-output-parse.ts` | `:269-436` (`extractModelTextContent`, `extractBalancedJsonObject`, `parseWorkspaceOptionBatchEvaluationOutput`) |
| `services/evaluation/timeouts.ts` | `EvaluationTimeoutError` `:437`, `withEvaluationLlmTimeout` `:444`, `runEvaluationLlmTaskWithSlot` `:466`, constants `:478-515`, row-deadline helpers `:2131-2157` |
| `lib/evaluation/known-term-policies.ts` | data `:517-549`, `:635-803`, `:1029-1088`, `:1197-1312` (pure data, no imports) |
| `services/evaluation/deterministic-checks.ts` | `:550-1613` term adjustments, language guard, source-copy detection, reasoning grounding |
| `services/evaluation/safety.ts` | `inspectTranslationCandidate` `:1626` to `finalizeCandidateEvaluation` `:1776-1830`, deterministic drafts `:1831-1997` |
| `services/evaluation/context-compaction.ts` | `:1998-2254` (`compactContextPackForEvaluation` `:2059`, `buildManualReviewOnlyContextPack` `:2158`) |
| `services/evaluation/candidate-policy.ts` | `:2255-2441` (`applyCandidateCloseTiePolicy`, RAG evidence gate) |
| `services/evaluation/tie-break.ts` | `:3395-3532` |
| `services/evaluation.service.ts` | keeps the three orchestrators `:2442-3394` plus the barrel. Next PR: split `evaluateWorkspaceOptionsBatch` (600 lines) into `prepare -> llmPass -> retryPass -> reconcile` private functions in the same file |

### 5. `app/ai-tasks/page.tsx` (4,049 lines)
| New file | What moves |
|---|---|
| `app/ai-tasks/_lib/types.ts` | types `:1-182`, `:210-639` |
| `app/ai-tasks/_lib/payload-readers.ts` | `readProgressNumber` `:883` to `readStringRecord` `:947`, `readRagSourceCircuitSummary` `:955`, timing readers `:1076-1289`, `asRecord`/`readRecordString` `:1555-1563` (pure, add a unit test) |
| `app/ai-tasks/_lib/job-format.ts` | labels and formatting `:183-209`, `:663-690`, `:807-882`, `:1295-1472`, full-translate helpers `:1564-1609` |
| `app/ai-tasks/_lib/debug-bundles.ts` | `buildSourceOptionsBundle` `:1610`, `buildLlmDebugBundle` `:1706-1897`, `getDetailTabPayload` `:1898` |
| `app/ai-tasks/_components/JobDetailDrawer.tsx` | `:2855-3450` (drawer plus `BatchTranslationsDetail`, `ApprovalResultsDetail`, `ScoresDetail`, `DetailField`, `RiskBadge`) |
| `app/ai-tasks/_components/FullTranslatePanel.tsx`, `RagOllamaHealthPanel.tsx`, `EvaluationSourceTimingPanel.tsx`, `JobRowOpenMenu.tsx` | `:3451`, `:3645`, `:3982`, `:691` |
| `app/ai-tasks/page.tsx` | `AiTasksPage` `:1926-2854` only |

### 6. `services/ollama.service.ts` (1,726 lines) -> `services/llm/*`
| New file | What moves |
|---|---|
| `services/llm/slot-pool.ts` | one `createSlotPool({ name, getConcurrency, normalizeQueueTimeoutMs })` replacing the four copies `:236-628`, plus `createRateLimiter` replacing `:492-555`. Keep `runWithOllamaChatSlot`, `runWithOpenModelChatSlot`, `runWithNineRouterChatSlot`, `runWithOllamaRagSlot` and the `get*SlotSnapshot` exports as thin wrappers. Add a unit test for FIFO order, timeout and abort |
| `services/llm/local-ai-priority.ts` | `runWithLocalAiPriority` `:82`, `getLocalAiPriority` `:86`, waiter enqueue `:91` |
| `services/llm/provider-config.ts` | `:738-917` base URLs, provider order, runtime override file read/write `:828-875` |
| `services/llm/chat-invoke.ts` | `:918-1497` fetch with timeout, `verifyModelExists`, `getChatModel`, `invoke*ChatText`, `invokeConfiguredChatTextWithSlotResult` |
| `services/llm/rerank.ts` | `:1504-1726` cosine, lexical rerank, vector cache, `rerankWithCrossEncoder` |
| `services/ollama.service.ts` | barrel (19 importers plus 5 test scripts unchanged) |

Run the slot-pool step alone in its own PR, because it changes code rather than only moving it.

### 7. `services/translation-suggestions.service.ts` (2,960 lines) -> `services/suggestions/*`
| New file | What moves |
|---|---|
| `services/suggestions/approval-policy.ts` | constants `:371-376`, score helpers `:447-592`, `HARD_APPROVAL_RISK_FLAGS` `:484`, `isSafeAutoApprovalCandidate`, `isForceApprovalEligibleCandidate`, blocked-reason and ranking `:1863-1941`. Pure. Export `RECOMMENDED_SCORE_PERCENT` and use it in `app/workspace/page.tsx:645` |
| `services/suggestions/workspace-options.ts` | `:593-1128` option ids, origin labels, dedupe, sort, `toSuggestionOption` `:814`, `dedupeWorkspaceOptionsForDisplay` `:1122` |
| `services/suggestions/scores.service.ts` | `getEvaluationFreshnessContext` `:377`, `recordSuggestionEvaluationScore` `:1241`, `recordWorkspaceOptionEvaluationScore` `:1356`, clear scores `:1660-1862`, `finalizeWorkspaceOptionEvaluations` `:1971`, `autoApproveWorkspaceOption` `:1942` |
| `services/suggestions/crud.service.ts` | `deleteTranslationHistory` `:6-150`, `listTranslationSuggestions` `:1129`, `listWorkspaceOptions` `:1160`, create/processing/update/approve/delete `:2170-2829`, `getMemorySuggestionsForString` `:2830` |
| `services/suggestions/bulk-approve.service.ts` | `bulkApproveHighestScoredTranslations` `:2872` |
| `types/workspace-options.ts` | `WorkspaceOptionDto` and related types (fixes L4) |

### 8. `services/dictionary-reference-memory.service.ts` (3,318 lines) -> `services/dictionary-reference/*`
| New file | What moves |
|---|---|
| `services/dictionary-reference/embedding-input.ts` | `DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION` `:48` **together with** `:545-1007` (hashing, sanitize, anchors, `buildDictionaryEmbeddingInput`, `buildDictionaryEmbeddingAttempts`). These must stay in one file because changing the input without bumping the version silently invalidates the index |
| `services/dictionary-reference/locale-config.ts` | `:1008-1068` |
| `services/dictionary-reference/runs.service.ts` | `serializeRun` `:1069`, error classification `:1100-1178`, run upsert/progress/stop `:1271-1424`, queue and stop/resume/schedule `:1179-1270`, `:1537-1831` |
| `services/dictionary-reference/reset.service.ts` | `normalizeResetSourceIds` `:1832`, `removeDictionaryReindexQueueJobs` `:1836`, `resetDictionaryVectorIndex` `:1850-1995`, reset availability `:2234` |
| `services/dictionary-reference/status.service.ts` | missing diagnostics `:253-544`, `getDictionaryReferenceIndexStatus` `:1996`, effective progress `:2163`, operational status `:2267`, coverage merge `:2625` |
| `services/dictionary-reference/failures.service.ts` | quarantine/record `:1425-1536`, failure list/clear/retry `:2327-2624` |
| `services/dictionary-reference/indexer.service.ts` | `removeDictionaryReferenceBySourceId` `:2659`, `syncDictionaryReferenceForSource` `:2669`, `reindexDictionaryReferenceBatch` `:2824` |
| `services/dictionary-reference/retrieval.service.ts` | `:2985-3318` exact, vector SQL builders and lexical preflight, `getDictionaryReferenceMatches` |
| `services/dictionary-reference-memory.service.ts` | barrel (15 importers) |

---

## Suggested refactor waves (hotspots)

| Wave | Scope | Effort | Risk to live data | Gate |
|---|---|---|---|---|
| 0 | H2: `readModuleSource` helper; re-point the 15 source-reading tests. Record the baseline assertion count per `test:*` script | S-M | none (tests only) | all `test:*` pass with identical assertion counts |
| 1 | M4 + L4: `types/workspace-dto.ts`, `types/workspace-options.ts`, a single `normalizeDisplayStatus` and `getErrorMessage`, the `RECOMMENDED_SCORE_PERCENT` export. L2: delete the hidden pane | S | none | `tsc`, `eslint`, tests |
| 2 | Pure-code extractions in services: evaluation plan 4 (all except orchestrators), suggestions approval-policy and workspace-options (plan 7), workspace filters-sql, row-id and list-item (plan 2), dictionary-reference embedding-input and retrieval (plan 8). Add unit tests for the extracted pure modules | M | none (no SQL or transaction moves) | tests plus new unit tests |
| 3 | UI page splits: workspace plan 1 (pure, then API client, then panes, then hooks), prompts plan 3, ai-tasks plan 5 | L | low (UI calls the same endpoints; check request bodies with a network capture before and after on a test row) | tests plus a manual smoke of approve/unapprove/bulk undo on a scratch project |
| 4 | Service I/O splits that move transactional code verbatim: workspace mutations and export (plan 2), suggestions scores, crud and bulk (plan 7), dictionary-reference runs, reset, failures and indexer (plan 8) | M | medium (moves code that writes approved rows; must be verbatim) | diff review with `git diff --color-moved=zebra` showing only moved blocks; DB backup before the first deploy |
| 5 | Code changes, not moves: `createSlotPool` in ollama (plan 6), break `evaluateWorkspaceOptionsBatch` into phases, split `test-evaluation-guards` (M6), lint rule array (L3) | M | low-medium (concurrency) | new slot-pool unit tests; live evaluation regression run |
| later | `services/dictionary.service.ts` (L1), rag-retrieval and rag-health (ranks 11-12), UploadCenterPage and knowledge-base (ranks 16, 20): only if they become hot | - | - | - |

## Verification summary

Adversarial pass on 2026-12-14 against `9d77e5c` (read-only; only this file was edited). Every cited file:line of the high and medium findings (H1-H4, M1-M7) was opened.

- Checked: 11 (4 high, 7 medium). Confirmed: 11. Refuted: 0. Downgraded: 0. Low findings L1-L4: not checked.
- Corrections inside confirmed findings: H1 has 60 `useState` calls, not 32. M1 has 34 `useState` and 4 `useEffect`. M7: the reset function is `resetDictionaryReferenceVectorIndex`, and it has 16 importers.
- Caveat that changes a split plan: M3 / plan 6. The four slot pools differ in enqueue order (priority vs FIFO), so `createSlotPool` needs the enqueue strategy as a parameter, and it needs a unit test that pins priority order before the change.
- Churn: the commit counts match `git log --full-history --no-merges` (for example 42 for `app/workspace/page.tsx`); plain `git log -- <path>` shows fewer (14) because of history simplification. The ranking order does not change.
