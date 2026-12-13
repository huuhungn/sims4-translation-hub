// Run: npm run test:review-signals
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getReviewSignals } from './review-signals';

test('flags a target identical to its English source', () => {
  assert.deepEqual(getReviewSignals('Simoleons', 'Simoleons'), [{ kind: 'same_as_source' }]);
  assert.deepEqual(getReviewSignals(' Bella Goth ', 'Bella Goth'), [{ kind: 'same_as_source' }]);
  assert.deepEqual(getReviewSignals('Cancel', 'cancel'), [{ kind: 'same_as_source' }]);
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
  assert.deepEqual(signals, [{ kind: 'long_target', ratio: 3.4 }]);
  // Short targets stay quiet even at a high ratio; tokens do not inflate the length.
  assert.deepEqual(getReviewSignals('Go', 'Đi làm thôi'), []);
  assert.deepEqual(getReviewSignals('{0.SimFirstName} is Inspired', '{0.SimFirstName} đang Có Cảm Hứng'), []);
});

test('counts decomposed (NFD) Vietnamese like its composed form', () => {
  const composed = 'Đi làm việc ở thị trấn';
  const decomposed = composed.normalize('NFD');
  assert.notEqual(decomposed.length, composed.length);
  assert.deepEqual(getReviewSignals('Go to work in town', decomposed), getReviewSignals('Go to work in town', composed));
  assert.deepEqual(getReviewSignals('Go to Work', decomposed), []);
  assert.deepEqual(getReviewSignals('Café', 'Café'.normalize('NFD')), [{ kind: 'same_as_source' }]);
});
