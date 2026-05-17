import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const workspaceServiceSource = readFileSync('services/workspace.service.ts', 'utf8');
const workspacePageSource = readFileSync('app/workspace/page.tsx', 'utf8');

const dictionaryChangedHelper = workspaceServiceSource.match(
  /function buildDictionarySourceChangedWhere[\s\S]*?\n}\n\nfunction buildDictionarySourceStateWhere/
)?.[0] ?? '';

assert.match(dictionaryChangedHelper, /exists \(/);
assert.match(dictionaryChangedHelper, /from "translations" changed_translation/);
assert.match(dictionaryChangedHelper, /changed_translation\."source_id" = \$\{lot51StringSources\.id\}/);
assert.match(dictionaryChangedHelper, /changed_translation\."source_content_hash_at_last_edit" <> \$\{lot51StringSources\.contentHash\}/);
assert.doesNotMatch(dictionaryChangedHelper, /\$\{translations\.sourceContentHashAtLastEdit\}/);
assert.doesNotMatch(dictionaryChangedHelper, /\$\{translations\.id\}/);

const dictionaryStateHelper = workspaceServiceSource.match(
  /function buildDictionarySourceStateWhere[\s\S]*?\n}\n\nfunction buildWorkspaceSourceStateWhere/
)?.[0] ?? '';

assert.match(dictionaryStateHelper, /sourceState === 'changed'[\s\S]*buildDictionarySourceChangedWhere\(scope\)/);
assert.match(dictionaryStateHelper, /sourceState\.startsWith\('target_'\)[\s\S]*translations\.lastTargetImportState/);

assert.match(workspacePageSource, /workspaceFilterPresets/);
assert.match(workspacePageSource, /Needs Review/);
assert.match(workspacePageSource, /Source Changed/);
assert.match(workspacePageSource, /Pending Best/);
assert.match(workspacePageSource, /function isSafeRecommendedWorkspaceOption/);
assert.match(workspacePageSource, /key === 'enter'[\s\S]*handleApproveRecommendedAndAdvanceRef\.current/);
assert.match(workspacePageSource, /No safe recommended\/best option is available for Ctrl\+Enter/);
assert.match(workspacePageSource, /\/api\/workspace\/strings\/bulk-approve-best/);
assert.match(workspacePageSource, /Approve Best/);
assert.match(workspacePageSource, /Imported draft/);
assert.match(workspacePageSource, /AI suggestion/);
assert.match(workspacePageSource, /Version History/);
assert.match(workspacePageSource, /Translation Memory/);

console.log('workspace source changed filter tests passed');
