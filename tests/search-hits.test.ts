import assert from 'node:assert/strict';
import test from 'node:test';
import { splitSearchHits } from '../lib/search-hits';

const hits = (text: string, search: string) => splitSearchHits(text, search).filter((part) => part.hit).map((part) => part.text);

test('every hit is marked whatever its case, and the text stays whole', () => {
  const parts = splitSearchHits('Mèo và mèo con', 'mèo');
  assert.deepEqual(parts, [
    { text: 'Mèo', hit: true },
    { text: ' và ', hit: false },
    { text: 'mèo', hit: true },
    { text: ' con', hit: false },
  ]);
});

test('combining and composed accents match each other', () => {
  assert.deepEqual(hits('Bản dịch'.normalize('NFD'), 'bản dịch'), ['Bản dịch']);
  assert.deepEqual(hits('Bản dịch', 'dịch'.normalize('NFD')), ['dịch']);
  assert.deepEqual(hits('Bản dịch', 'ban'), []);
});

test('characters with a meaning in a pattern are plain text', () => {
  assert.deepEqual(hits('{0.SimFirstName} 50% (a|b)', '{0.simfirstname}'), ['{0.SimFirstName}']);
  assert.deepEqual(hits('50% (a|b)', '(a|b)'), ['(a|b)']);
  assert.deepEqual(hits('x-y_z', '-y_'), ['-y_']);
});

test('no search marks nothing', () => {
  assert.deepEqual(splitSearchHits('abc', '  '), [{ text: 'abc', hit: false }]);
});
