import assert from 'node:assert/strict';
import test from 'node:test';
import { previewGenders } from '../lib/gender-preview';

test('each preview keeps the words of its own gender and every other token', () => {
  assert.deepEqual(previewGenders('{0.SimFirstName} mất {M0.anh ấy}{F0.cô ấy} rồi, {F1.chị}{M1.anh} ơi.'), {
    male: '{0.SimFirstName} mất anh ấy rồi, anh ơi.',
    female: '{0.SimFirstName} mất cô ấy rồi, chị ơi.',
  });
});

test('a branch without its partner shows nothing for the other gender', () => {
  assert.deepEqual(previewGenders('Sim{F0. nữ}{M0.}'), { male: 'Sim', female: 'Sim nữ' });
});

test('a text without a branch has no preview', () => {
  assert.equal(previewGenders('{0.SimPronounSubjective} đi {1.Money}'), null);
  assert.equal(previewGenders(''), null);
});
