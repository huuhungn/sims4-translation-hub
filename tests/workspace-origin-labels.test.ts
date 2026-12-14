import assert from 'node:assert/strict';
import { readModuleSource } from './_lib/module-source';
import { localizeWorkspaceOriginLabel, localizeWorkspaceOriginLabels } from '../lib/workspace-origin-labels';

// Internal origin values stay English; the display layer maps them to the same Vietnamese labels the page already uses.
assert.equal(localizeWorkspaceOriginLabel('Manual Draft'), 'Thủ công');
assert.equal(localizeWorkspaceOriginLabel('Upload'), 'Bản nháp đã nhập');
assert.equal(localizeWorkspaceOriginLabel('AI'), 'Gợi ý AI');
assert.equal(localizeWorkspaceOriginLabel('Translation Memory'), 'Bộ nhớ dịch');
// Anything else (already Vietnamese, or another server label) passes through untouched.
assert.equal(localizeWorkspaceOriginLabel('Lịch sử phiên bản'), 'Lịch sử phiên bản');
assert.equal(localizeWorkspaceOriginLabel('Approved'), 'Approved');

// Labels that map to the same Vietnamese text collapse to one badge, keeping order.
assert.deepEqual(localizeWorkspaceOriginLabels(['Upload', 'AI']), ['Bản nháp đã nhập', 'Gợi ý AI']);
assert.deepEqual(localizeWorkspaceOriginLabels(['Gợi ý AI', 'AI']), ['Gợi ý AI']);
assert.deepEqual(localizeWorkspaceOriginLabels(['Thủ công', 'Manual Draft']), ['Thủ công']);
assert.deepEqual(localizeWorkspaceOriginLabels([]), []);

// The server keeps producing and comparing the English values, and the page localizes at display time.
const suggestionsService = readModuleSource('services/translation-suggestions.service.ts');
assert.ok(suggestionsService.includes("label !== 'Manual Draft'"));
const workspacePage = readModuleSource('app/workspace/page.tsx');
assert.ok(workspacePage.includes("from '@/lib/workspace-origin-labels'"));
assert.ok(workspacePage.includes('localizeWorkspaceOriginLabels('));

console.log('workspace origin labels test passed');
