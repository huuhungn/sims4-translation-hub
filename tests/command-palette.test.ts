import assert from 'node:assert/strict';
import test from 'node:test';
import { foldText, matchesQuery, moveHighlight } from '../lib/command-palette';

test('page names are found without Vietnamese marks and in any word order', () => {
  assert.equal(foldText('  Từ Điển '), 'tu dien');
  assert.ok(matchesQuery('Bảng thuật ngữ', 'ngu thuat'));
  assert.ok(matchesQuery('Tải lên CSV', ''));
  assert.ok(!matchesQuery('Dự án', 'pack'));
});

test('the highlight wraps at both ends and stays at 0 in an empty list', () => {
  assert.equal(moveHighlight(2, 1, 3), 0);
  assert.equal(moveHighlight(0, -1, 3), 2);
  assert.equal(moveHighlight(0, 1, 0), 0);
});
