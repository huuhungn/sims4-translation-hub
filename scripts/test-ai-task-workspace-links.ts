import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const aiTasksPageSource = readFileSync('app/ai-tasks/page.tsx', 'utf8');
const workspacePageSource = readFileSync('app/workspace/page.tsx', 'utf8');
const workspaceScopeHookSource = readFileSync('hooks/workspace/useWorkspaceScope.ts', 'utf8');

assert.match(aiTasksPageSource, /<ApprovalResultsDetail items=\{approvalResults\} batchTranslations=\{props\.detail\.batchTranslations\} \/>/);
assert.match(aiTasksPageSource, /workspaceHrefByTranslationId\.get\(item\.translationId\)/);
assert.match(aiTasksPageSource, /buildWorkspaceFocusHref\(\{ translationId: item\.translationId \}\)/);
assert.match(aiTasksPageSource, /#{item\.translationId} \{item\.approvalStatus\}/);

assert.match(workspacePageSource, /function buildResolvedFocusScopedHref/);
assert.match(workspacePageSource, /router\.replace\(buildResolvedFocusScopedHref\(pathname, searchParamsKey, payload\.data\.item\)/);
assert.doesNotMatch(workspacePageSource, /finally\s*\{[\s\S]*buildWorkspaceScopedHref\(pathname, searchParamsKey\)/);

assert.match(workspaceScopeHookSource, /hasFocusTarget/);
assert.match(workspaceScopeHookSource, /if \(hasFocusTarget\) \{\s*return;\s*\}/);

console.log('AI Task Workspace link source tests passed.');
