// Run: npx tsx --test components/workspace/review-signals.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getReviewSignals } from './review-signals';

test('flags a target identical to its English source', () => {
  assert.deepEqual(getReviewSignals('Simoleons', 'Simoleons'), [{ kind: 'same_as_source' }]);
  assert.deepEqual(getReviewSignals(' Bella Goth ', 'Bella Goth'), [{ kind: 'same_as_source' }]);
});

test('does not flag numbers, bare tokens or empty texts', () => {
  assert.deepEqual(getReviewSignals('100', '100'), []);
  assert.deepEqual(getReviewSignals('{0.Number}', '{0.Number}'), []);
  assert.deepEqual(getReviewSignals('Cancel', ''), []);
  assert.deepEqual(getReviewSignals('', ''), []);
});

test('flags a target much longer than its source, ignoring tokens', () => {
  const signals = getReviewSignals('Ask about Career', 'Hỏi về sự nghiệp của Sim kia, cùng mọi chuyện ở chỗ làm');
  assert.equal(signals.length, 1);
  assert.equal(signals[0].kind, 'long_target');
  // Short targets stay quiet even at a high ratio; tokens do not inflate the length.
  assert.deepEqual(getReviewSignals('Go', 'Đi làm thôi'), []);
  assert.deepEqual(getReviewSignals('{0.SimFirstName} is Inspired', '{0.SimFirstName} đang Có Cảm Hứng'), []);
});
