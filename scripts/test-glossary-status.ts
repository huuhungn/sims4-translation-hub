import assert from 'node:assert/strict';
import { readModuleSource } from '../tests/_lib/module-source';
import { formatErrorResponse } from '../lib/errors';
import {
  GLOSSARY_STATUSES,
  getExcludedTermsByProject,
  glossaryStatusSchema,
  normalizeGlossaryTermKey,
  resolveExcludedReason,
} from '../lib/glossary-status';
import { optionalBooleanQuerySchema } from '../lib/query-params';

// Schema: only the two known statuses pass; anything else is a validation error (HTTP 400 in the routes).
assert.deepEqual([...GLOSSARY_STATUSES], ['accepted', 'excluded']);
assert.equal(glossaryStatusSchema.parse('accepted'), 'accepted');
assert.equal(glossaryStatusSchema.parse('excluded'), 'excluded');
for (const bad of ['', 'Accepted', 'rejected', null, 1]) {
  assert.equal(glossaryStatusSchema.safeParse(bad).success, false, `rejects ${String(bad)}`);
}

// Query-string booleans: "false" must stay false (z.coerce.boolean() would make it true); anything else is rejected.
assert.equal(optionalBooleanQuerySchema.parse('true'), true);
assert.equal(optionalBooleanQuerySchema.parse('false'), false);
assert.equal(optionalBooleanQuerySchema.parse(undefined), undefined);
for (const bad of ['', '0', '1', 'TRUE', 'yes']) {
  assert.equal(optionalBooleanQuerySchema.safeParse(bad).success, false, `rejects ${bad}`);
}

// A failed status parse reaches the routes' error helper, which must answer 400 (not 500).
const failed = glossaryStatusSchema.safeParse('rejected');
assert.ok(!failed.success);
assert.equal(formatErrorResponse(failed.error).status, 400);

// Impact audit exclusions are per project and compare normalized (trimmed, lower-cased) terms.
assert.equal(getExcludedTermsByProject([]).size, 0);
assert.equal(normalizeGlossaryTermKey('  TRAIT '), 'trait');
const byProject = getExcludedTermsByProject([
  // Project A excludes Trait, project B accepts it: only A skips it.
  { projectId: 'A', englishTerm: 'Trait', status: 'excluded' },
  { projectId: 'B', englishTerm: 'Trait', status: 'accepted' },
  // Case variants of one term in one project: excluded only when every variant is excluded.
  { projectId: 'A', englishTerm: 'Lot', status: 'excluded' },
  { projectId: 'A', englishTerm: 'lot', status: 'accepted' },
  { projectId: 'A', englishTerm: 'Aspiration', status: 'excluded' },
  { projectId: 'A', englishTerm: ' ASPIRATION', status: 'excluded' },
  // An excluded lower-case row is still found for the core term "Moodlet".
  { projectId: 'B', englishTerm: 'moodlet', status: 'excluded' },
]);
assert.deepEqual([...(byProject.get('A') ?? [])].sort(), ['aspiration', 'trait']);
assert.deepEqual([...(byProject.get('B') ?? [])], ['moodlet']);
assert.equal(byProject.get('C'), undefined);

// Every place that applies glossary rows must keep filtering on accepted status.
const read = (file: string) => readModuleSource(file);
const accepted = /eq\(glossary\.status, 'accepted'\)/;
const glossaryService = read('services/glossary.service.ts');
const matchesFn = glossaryService.slice(glossaryService.indexOf('export async function getGlossaryMatchesForText'));
assert.match(matchesFn.slice(0, matchesFn.indexOf('export function formatGlossaryForPrompt')), accepted);
for (const file of [
  'services/rag-retrieval.service.ts',
  'services/rag-health.service.ts',
  'scripts/ops/approved-quality-sweep.ts',
  'scripts/qa/check-glossary-violations.ts',
]) {
  assert.match(read(file), accepted, `${file} ignores excluded terms`);
}
assert.match(read('services/glossary-impact-audit.service.ts'), /getExcludedTermsByProject/);
assert.match(read('app/workspace/page.tsx'), /status: 'accepted'/);
assert.match(read('hooks/workspace/useWorkspaceInsights.ts'), /params\.set\('status', 'accepted'\)/);

// The management list must not filter by default so excluded terms stay visible.
const listFn = glossaryService.slice(glossaryService.indexOf('export async function listGlossaryEntries'));
assert.doesNotMatch(listFn.slice(0, listFn.indexOf('export async function getGlossaryEntryById')), accepted);

// Exclusion reason: accepting clears it, omitting keeps it, blank clears it, text is trimmed.
assert.equal(resolveExcludedReason('accepted', 'kept?', 'old'), null);
assert.equal(resolveExcludedReason('excluded', undefined, 'old'), 'old');
assert.equal(resolveExcludedReason('excluded', '  ', 'old'), null);
assert.equal(resolveExcludedReason('excluded', null, 'old'), null);
assert.equal(resolveExcludedReason('excluded', '  Too generic  ', null), 'Too generic');

console.log('glossary status tests passed');
