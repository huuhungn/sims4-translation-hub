import assert from 'node:assert/strict';
import test from 'node:test';
import { getFirstJumpPage, getPageJumpStep, type PageJump } from '../lib/workspace-page-jump';

const row = (id: string, status = 'needs_review') => ({ id: `target:${id}`, sourceId: id, status });
const jump = (patch: Partial<PageJump> = {}): PageJump => ({
  direction: 1,
  unapprovedOnly: true,
  page: 2,
  pagesLeft: 20,
  seen: new Set(),
  ...patch,
});

test('the next page opens at its first unapproved row, the previous page at its last', () => {
  const loaded = { rows: [row('a', 'approved'), row('b'), row('c'), row('d', 'approved')], page: 2, totalPages: 3 };
  assert.deepEqual(getPageJumpStep(jump(), loaded), { open: 'target:b' });
  assert.deepEqual(getPageJumpStep(jump({ direction: -1 }), loaded), { open: 'target:c' });
});

test('approve and advance opens the next row whatever its status', () => {
  const loaded = { rows: [row('a', 'approved'), row('b')], page: 2, totalPages: 3 };
  assert.deepEqual(getPageJumpStep(jump({ unapprovedOnly: false }), loaded), { open: 'target:a' });
});

test('a page without an unapproved row leads to the page after it, until the end or the limit', () => {
  const loaded = { rows: [row('a', 'approved')], page: 2, totalPages: 3 };
  assert.deepEqual(getPageJumpStep(jump(), loaded), { page: 3 });
  assert.deepEqual(getPageJumpStep(jump({ direction: -1 }), loaded), { page: 1 });
  assert.deepEqual(getPageJumpStep(jump({ pagesLeft: 1 }), loaded), { stop: 'limit' });
  assert.deepEqual(getPageJumpStep(jump(), { ...loaded, totalPages: 2 }), { stop: 'end' });
  assert.deepEqual(getPageJumpStep(jump({ direction: -1, page: 1 }), { ...loaded, page: 1 }), { stop: 'end' });
});

test('after a reload of the same page only the rows that slid in count', () => {
  // a was approved, b was skipped on purpose, x slid in.
  const seen = new Set(['a', 'b']);
  const loaded = { page: 2, totalPages: 2 };
  assert.deepEqual(getPageJumpStep(jump({ seen }), { ...loaded, rows: [row('b'), row('x')] }), { open: 'target:x' });
  assert.deepEqual(getPageJumpStep(jump({ seen }), { ...loaded, rows: [row('b')] }), { stop: 'end' });
  // A row translated and approved here got a new id; it is still the row that was left.
  assert.deepEqual(
    getPageJumpStep(jump({ seen, unapprovedOnly: false }), { ...loaded, rows: [row('a', 'approved'), row('x')] }),
    { open: 'target:x' }
  );
});

test('nothing is left when the reload finds fewer pages than the open one', () => {
  assert.deepEqual(getPageJumpStep(jump(), { rows: [row('z')], page: 1, totalPages: 1 }), { stop: 'end' });
});

test('a filtered page with approved rows is loaded again before the page after it', () => {
  const base = { rows: [row('a', 'approved'), row('b')], page: 2, direction: 1, unapprovedOnly: true, filtered: true } as const;
  assert.equal(getFirstJumpPage(base), 2);
  assert.equal(getFirstJumpPage({ ...base, rows: [row('b')] }), 3);
  assert.equal(getFirstJumpPage({ ...base, filtered: false }), 3);
  assert.equal(getFirstJumpPage({ ...base, direction: -1 }), 1);
  // Right after an approval the list may not show the new status yet.
  assert.equal(getFirstJumpPage({ ...base, rows: [row('b')], unapprovedOnly: false }), 2);
});
