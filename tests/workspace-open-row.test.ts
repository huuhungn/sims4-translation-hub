import assert from 'node:assert/strict';
import test from 'node:test';
import { findRowToOpen } from '../lib/workspace-open-row';

const row = (n: number, id = `target:${n}`) => ({ id, sourceId: `s${n}` });
const before = [row(1), row(2), row(3, 'source:s3'), row(4), row(5)];

test('a row that gets its first translation stays open under its new id', () => {
  const after = [row(1), row(2), row(3), row(4), row(5)];
  assert.equal(findRowToOpen(after, 'source:s3', before), 'target:3');
  // and back again, when a reload that started earlier still has the old id
  assert.equal(findRowToOpen(before, 'target:3', after), 'source:s3');
});

test('when the open row leaves the list the next row that is still there opens', () => {
  assert.equal(findRowToOpen([row(1), row(4), row(5)], 'target:2', before), 'target:4');
  assert.equal(findRowToOpen([row(1), row(5)], 'target:2', before), 'target:5');
});

test('at the end of the list the row above opens', () => {
  assert.equal(findRowToOpen([row(1), row(2)], 'target:5', before), 'target:2');
});

test('rows without a dictionary source are never mistaken for each other', () => {
  const manual = [{ id: 'target:8', sourceId: null }, { id: 'target:9', sourceId: null }];
  assert.equal(findRowToOpen([{ id: 'target:7', sourceId: null }, manual[1]], 'target:8', manual), 'target:9');
});

test('a list without any of the old rows opens at its first row', () => {
  assert.equal(findRowToOpen([row(6), row(7)], 'target:2', before), 'target:6');
  assert.equal(findRowToOpen([row(6), row(7)], null, []), 'target:6');
  assert.equal(findRowToOpen([], 'target:2', before), null);
});
