// Run: npx tsx --test components/workspace/source-diff.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffWords, groupChanges } from './source-diff';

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

test('changed words side by side become one removed and one added passage', () => {
  const grouped = groupChanges(diffWords('Mục này hiển thị mọi quy định đang áp dụng', 'Mục này cho biết những quy định đang áp dụng'));
  assert.deepEqual(grouped.filter((part) => part.kind !== 'same').map((part) => [part.kind, part.text.trim()]), [
    ['removed', 'hiển thị mọi'],
    ['added', 'cho biết những'],
  ]);
});

test('grouping loses no word of either text', () => {
  for (const [before, after] of [
    ['a b c d', 'a x y d'],
    ['a b', 'a b c'],
    ['x', 'y'],
    ['a  b c', 'b a c e'],
    ['', 'new text'],
  ]) {
    const grouped = groupChanges(diffWords(before, after));
    const words = (skip: string) => grouped.filter((part) => part.kind !== skip).map((part) => part.text).join(' ').split(/\s+/).filter(Boolean);
    assert.deepEqual(words('added'), before.split(/\s+/).filter(Boolean));
    assert.deepEqual(words('removed'), after.split(/\s+/).filter(Boolean));
  }
});
