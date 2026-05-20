import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workspaceServiceSource = readFileSync('services/workspace.service.ts', 'utf8');
const workspacePageSource = readFileSync('app/workspace/page.tsx', 'utf8');

function extractSourceRange(source: string, startMarker: string, endMarker: string) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.notEqual(start, -1, `Missing source marker: ${startMarker}`);
  assert.notEqual(end, -1, `Missing source marker: ${endMarker}`);
  return source.slice(start, end);
}

const dictionaryChangedHelper = extractSourceRange(
  workspaceServiceSource,
  'function buildDictionarySourceChangedWhere',
  'function buildDictionarySourceStateWhere'
);

assert.match(dictionaryChangedHelper, /exists \(/);
assert.match(dictionaryChangedHelper, /from "translations" changed_translation/);
assert.match(dictionaryChangedHelper, /changed_translation\."source_id" = \$\{lot51StringSources\.id\}/);
assert.match(dictionaryChangedHelper, /changed_translation\."source_content_hash_at_last_edit" <> \$\{lot51StringSources\.contentHash\}/);
assert.doesNotMatch(dictionaryChangedHelper, /\$\{translations\.sourceContentHashAtLastEdit\}/);
assert.doesNotMatch(dictionaryChangedHelper, /\$\{translations\.id\}/);

const dictionaryStateHelper = extractSourceRange(
  workspaceServiceSource,
  'function buildDictionarySourceStateWhere',
  'function buildWorkspaceSourceStateWhere'
);

assert.match(dictionaryStateHelper, /sourceState === 'changed'[\s\S]*buildDictionarySourceChangedWhere\(scope\)/);
assert.match(dictionaryStateHelper, /sourceState\.startsWith\('target_'\)[\s\S]*translations\.lastTargetImportState/);

assert.match(workspacePageSource, /Needs Review/);
assert.match(workspacePageSource, /Source Changed/);
assert.match(workspacePageSource, /High Confidence \(>= 85\)/);
assert.match(workspacePageSource, /Translated Rows/);
assert.doesNotMatch(workspacePageSource, /workspaceFilterPresets/);
assert.doesNotMatch(workspacePageSource, /applyFilterPreset/);
assert.doesNotMatch(workspacePageSource, /Pending Best/);
assert.match(workspacePageSource, /function isSafeRecommendedWorkspaceOption/);
assert.match(workspacePageSource, /key === 'enter'[\s\S]*handleApproveRecommendedAndAdvanceRef\.current/);
assert.match(workspacePageSource, /No safe recommended\/best option is available for Ctrl\+Enter/);
assert.match(workspacePageSource, /\/api\/workspace\/strings\/bulk-approve-best/);
assert.match(workspacePageSource, /Approve Best/);
assert.match(workspacePageSource, /Imported draft/);
assert.match(workspacePageSource, /AI suggestion/);
assert.match(workspacePageSource, /Version History/);
assert.match(workspacePageSource, /Translation Memory/);
assert.match(workspacePageSource, /const shouldDeferWorkspaceCounts[\s\S]*workspaceKind === 'vanilla'/);
assert.match(workspacePageSource, /deferCounts: shouldDeferWorkspaceCounts/);

console.log('workspace source changed filter tests passed');
