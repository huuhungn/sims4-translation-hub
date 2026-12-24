import assert from 'node:assert/strict';
import test from 'node:test';
import { pickJumpRow, shouldReloadBeforeNextPage } from '../lib/workspace-page-jump';

const row = (id: string, status = 'needs_review') => ({ id, status });

test('the next page opens at its first unapproved row, the previous page at its last', () => {
  const rows = [row('a', 'approved'), row('b'), row('c'), row('d', 'approved')];
  assert.equal(pickJumpRow(rows, new Set(), 1, true), 'b');
  assert.equal(pickJumpRow(rows, new Set(), -1, true), 'c');
  assert.equal(pickJumpRow([row('a', 'approved')], new Set(), 1, true), null);
});

test('approve and advance opens the next row whatever its status', () => {
  assert.equal(pickJumpRow([row('a', 'approved'), row('b')], new Set(), 1, false), 'a');
});

test('after a reload of the same page only the rows that slid in count', () => {
  // a was approved and left; b was skipped on purpose; x slid in.
  assert.equal(pickJumpRow([row('b'), row('x')], new Set(['a', 'b']), 1, true), 'x');
  assert.equal(pickJumpRow([row('b')], new Set(['a', 'b']), 1, true), null);
});

test('a filtered page with approved rows is reloaded before the page after it', () => {
  const rows = [row('a', 'approved'), row('b')];
  assert.equal(shouldReloadBeforeNextPage(rows, 1, true), true);
  assert.equal(shouldReloadBeforeNextPage(rows, -1, true), false);
  assert.equal(shouldReloadBeforeNextPage(rows, 1, false), false);
  assert.equal(shouldReloadBeforeNextPage([row('b')], 1, true), false);
});
