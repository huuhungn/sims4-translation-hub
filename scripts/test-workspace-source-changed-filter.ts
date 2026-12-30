import assert from 'node:assert/strict';
import { readModuleSource } from '../tests/_lib/module-source';

const workspaceServiceSource = readModuleSource('services/workspace.service.ts');
const workspacePageSource = readModuleSource('app/workspace/page.tsx');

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

assert.match(workspacePageSource, /label: 'Cần soát',/);
assert.match(workspacePageSource, /Bản tiếng Anh đã đổi/);
assert.match(workspacePageSource, /Độ tin cậy cao \(>= 85\)/);
assert.match(workspacePageSource, /Dòng đã dịch/);
assert.doesNotMatch(workspacePageSource, /workspaceFilterPresets/);
assert.doesNotMatch(workspacePageSource, /applyFilterPreset/);
assert.doesNotMatch(workspacePageSource, /Pending Best/);
assert.match(workspacePageSource, /function isSafeRecommendedWorkspaceOption/);
assert.match(workspacePageSource, /key === 'enter'[\s\S]*handleApproveRecommendedAndAdvanceRef\.current/);
assert.match(workspacePageSource, /Chưa có phương án đề xuất\/tốt nhất an toàn cho Ctrl\+Enter/);
assert.match(workspacePageSource, /workspaceApi\.bulkApproveBest\(selectedApprovableIds\)/);
assert.match(workspacePageSource, /Duyệt phương án tốt nhất/);
assert.match(workspacePageSource, /Bản nháp đã nhập/);
assert.match(workspacePageSource, /Gợi ý AI/);
assert.match(workspacePageSource, /Lịch sử phiên bản/);
assert.match(workspacePageSource, /Bộ nhớ dịch/);
assert.match(workspacePageSource, /const shouldDeferWorkspaceCounts[\s\S]*workspaceKind === 'vanilla'/);
assert.match(workspacePageSource, /deferCounts: shouldDeferWorkspaceCounts/);

console.log('workspace source changed filter tests passed');
