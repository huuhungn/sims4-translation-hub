// Run: npx tsx --test components/workspace/source-diff.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffWords } from './source-diff';

const render = (previous: string, current: string) =>
  diffWords(previous, current)
    .map((part) => (part.kind === 'same' ? part.text : part.kind === 'removed' ? `[-${part.text}]` : `{+${part.text}}`))
    .join('');

test('marks replaced words and keeps the rest', () => {
  assert.equal(render('Repair Sink', 'Fix Sink'), '[-Repair]{+Fix} Sink');
  assert.equal(render('Buy', 'Buy Mode'), 'Buy{+ Mode}');
});

test('round-trips: same+removed rebuilds the old text, same+added the new', () => {
  const previous = '{0.SimFirstName} wants to Ask about Career today';
  const current = '{0.SimFirstName} would like to ask about their Career';
  const parts = diffWords(previous, current);
  assert.equal(parts.filter((p) => p.kind !== 'added').map((p) => p.text).join(''), previous);
  assert.equal(parts.filter((p) => p.kind !== 'removed').map((p) => p.text).join(''), current);
});

test('handles identical and empty inputs', () => {
  assert.deepEqual(diffWords('Cancel', 'Cancel'), [{ kind: 'same', text: 'Cancel' }]);
  assert.deepEqual(diffWords('', ''), []);
  assert.deepEqual(diffWords('', 'New'), [{ kind: 'added', text: 'New' }]);
});
