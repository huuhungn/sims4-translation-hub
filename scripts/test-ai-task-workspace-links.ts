import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const aiTasksPageSource = readFileSync('app/ai-tasks/page.tsx', 'utf8');
const workspacePageSource = readFileSync('app/workspace/page.tsx', 'utf8');
const workspaceScopeHookSource = readFileSync('hooks/workspace/useWorkspaceScope.ts', 'utf8');

assert.match(aiTasksPageSource, /<ApprovalResultsDetail items=\{approvalResults\} batchTranslations=\{props\.detail\.batchTranslations\} \/>/);
assert.match(aiTasksPageSource, /workspaceHrefByTranslationId\.get\(item\.translationId\)/);
assert.match(aiTasksPageSource, /buildWorkspaceFocusHref\(\{ translationId: item\.translationId \}\)/);
assert.match(aiTasksPageSource, /#{item\.translationId} \{item\.approvalStatus\}/);
assert.match(aiTasksPageSource, /function JobRowOpenMenu/);
assert.match(aiTasksPageSource, /Open row\.\.\./);
assert.match(aiTasksPageSource, /const \[open, setOpen\] = useState\(false\)/);
assert.match(aiTasksPageSource, /document\.addEventListener\('pointerdown', handlePointerDown\)/);
assert.match(aiTasksPageSource, /event\.key === 'Escape'/);
assert.match(aiTasksPageSource, /aria-expanded=\{open\}/);
assert.match(aiTasksPageSource, /onClick=\{closeMenu\}/);
assert.match(aiTasksPageSource, /role="menu"/);
assert.doesNotMatch(aiTasksPageSource, /<details className="group\/open/);
assert.doesNotMatch(aiTasksPageSource, /<summary/);
assert.match(aiTasksPageSource, /matches\.slice\(0, 50\)|slice\(0, 50\)/);
assert.match(aiTasksPageSource, /<JobRowOpenMenu translationIds=\{translationIds\} \/>/);
assert.match(aiTasksPageSource, /function formatStoppedJobProgress/);
assert.match(aiTasksPageSource, /Stopped after \$\{completed\}\/\$\{total\} rows/);
assert.match(aiTasksPageSource, /label="Stopped progress"/);

assert.match(workspacePageSource, /function buildResolvedFocusScopedHref/);
assert.match(workspacePageSource, /function hasWorkspaceFocusTarget/);
assert.match(workspacePageSource, /suspend: openingWorkspaceFocus/);
assert.match(workspacePageSource, /const shouldDeferWorkspaceCounts =[\s\S]*openingWorkspaceFocus[\s\S]*focusedExternalItem !== null/);
assert.match(workspacePageSource, /deferCounts: shouldDeferWorkspaceCounts/);
assert.match(workspacePageSource, /buildWorkspaceScopedHref\(pathname, searchParamsKey\)/);
assert.match(workspacePageSource, /const listErrorForDisplay = focusedExternalItem \? null : listError/);
assert.match(workspacePageSource, /router\.replace\(buildResolvedFocusScopedHref\(pathname, searchParamsKey, payload\.data\.item\)/);
assert.match(workspacePageSource, /highlightedExternalRowId/);
assert.match(workspacePageSource, /setHighlightedExternalRowId\(payload\.data\.rowId\)/);
assert.match(workspacePageSource, /isExternalFocusHighlighted=\{highlightedExternalRowId === item\.id\}/);
assert.doesNotMatch(workspacePageSource, /finally\s*\{[\s\S]*buildWorkspaceScopedHref\(pathname, searchParamsKey\)/);
assert.match(workspacePageSource, /Format \/ Glossary Audit/);
assert.match(workspacePageSource, /Why this score\?/);
assert.match(workspacePageSource, /Draft Audit/);
assert.match(workspacePageSource, /Approved Text Audit/);
assert.match(workspacePageSource, /Safe Recommended/);
assert.match(readFileSync('lib/translation-review-audit.ts', 'utf8'), /buildTranslationReviewAudit/);

assert.match(workspaceScopeHookSource, /hasFocusTarget/);
assert.match(workspaceScopeHookSource, /if \(hasFocusTarget\) \{\s*return;\s*\}/);
assert.match(readFileSync('hooks/workspace/useWorkspaceList.ts', 'utf8'), /suspend\?: boolean/);
assert.match(readFileSync('hooks/workspace/useWorkspaceList.ts', 'utf8'), /deferCounts\?: boolean/);
assert.match(readFileSync('app/api/workspace/strings/route.ts', 'utf8'), /deferCounts: z\.enum\(\['1', 'true'\]\)\.optional\(\)/);
assert.match(readFileSync('services/workspace.service.ts', 'utf8'), /countsDeferred: deferCounts/);
assert.match(readFileSync('docs/evaluation-live-regression.md', 'utf8'), /AI Tasks Workspace Navigation Check/);
assert.match(readFileSync('docs/evaluation-live-regression.md', 'utf8'), /Open row\.\.\./);
assert.match(readFileSync('docs/evaluation-live-regression.md', 'utf8'), /Escape/);
assert.match(readFileSync('docs/evaluation-live-regression.md', 'utf8'), /Workspace strings request timed out/);

console.log('AI Task Workspace link source tests passed.');
