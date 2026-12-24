import assert from 'node:assert/strict';
import test from 'node:test';
import { containsPattern } from '../lib/like-pattern';

test('plain text is wrapped and unchanged', () => {
  assert.equal(containsPattern('Sim'), '%Sim%');
});

test('wildcards and the escape character are matched as typed', () => {
  assert.equal(containsPattern('100%'), '%100\\%%');
  assert.equal(containsPattern('a_b\\c'), '%a\\_b\\\\c%');
});

test('decomposed Vietnamese is composed', () => {
  assert.equal(containsPattern('gia đình'.normalize('NFD')), '%gia đình%');
});
