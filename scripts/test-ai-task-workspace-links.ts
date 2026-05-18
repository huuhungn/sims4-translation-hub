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
assert.doesNotMatch(aiTasksPageSource, /<details className="group\/open/);
assert.match(aiTasksPageSource, /matches\.slice\(0, 50\)|slice\(0, 50\)/);
assert.match(aiTasksPageSource, /<JobRowOpenMenu translationIds=\{translationIds\} \/>/);
assert.match(aiTasksPageSource, /function formatStoppedJobProgress/);
assert.match(aiTasksPageSource, /Stopped after \$\{completed\}\/\$\{total\} rows/);
assert.match(aiTasksPageSource, /label="Stopped progress"/);

assert.match(workspacePageSource, /function buildResolvedFocusScopedHref/);
assert.match(workspacePageSource, /function hasWorkspaceFocusTarget/);
assert.match(workspacePageSource, /suspend: openingWorkspaceFocus/);
assert.match(workspacePageSource, /deferCounts: openingWorkspaceFocus \|\| focusedExternalItem !== null/);
assert.match(workspacePageSource, /buildWorkspaceScopedHref\(pathname, searchParamsKey\)/);
assert.match(workspacePageSource, /const listErrorForDisplay = focusedExternalItem \? null : listError/);
assert.match(workspacePageSource, /router\.replace\(buildResolvedFocusScopedHref\(pathname, searchParamsKey, payload\.data\.item\)/);
assert.match(workspacePageSource, /highlightedExternalRowId/);
assert.match(workspacePageSource, /setHighlightedExternalRowId\(payload\.data\.rowId\)/);
assert.match(workspacePageSource, /isExternalFocusHighlighted=\{highlightedExternalRowId === item\.id\}/);
assert.doesNotMatch(workspacePageSource, /finally\s*\{[\s\S]*buildWorkspaceScopedHref\(pathname, searchParamsKey\)/);

assert.match(workspaceScopeHookSource, /hasFocusTarget/);
assert.match(workspaceScopeHookSource, /if \(hasFocusTarget\) \{\s*return;\s*\}/);
assert.match(readFileSync('hooks/workspace/useWorkspaceList.ts', 'utf8'), /suspend\?: boolean/);
assert.match(readFileSync('hooks/workspace/useWorkspaceList.ts', 'utf8'), /deferCounts\?: boolean/);
assert.match(readFileSync('app/api/workspace/strings/route.ts', 'utf8'), /deferCounts: z\.enum\(\['1', 'true'\]\)\.optional\(\)/);
assert.match(readFileSync('services/workspace.service.ts', 'utf8'), /countsDeferred: deferCounts/);

console.log('AI Task Workspace link source tests passed.');
