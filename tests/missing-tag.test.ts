import assert from 'node:assert/strict';
import test from 'node:test';
import { getNextMissingTag } from '../lib/missing-tag';

const SOURCE = '<b>{0.SimFirstName}</b> gave {M1.him}{F1.her} {2.Money}.';

test('the tags are offered in the order of the English text', () => {
  const order: string[] = [];
  let draft = '';
  for (let tag = getNextMissingTag(SOURCE, draft); tag; tag = getNextMissingTag(SOURCE, draft)) {
    order.push(tag);
    draft += tag;
  }
  assert.deepEqual(order, ['<b>', '{0.SimFirstName}', '</b>', '{M1.him}', '{F1.her}', '{2.Money}']);
});

test('a tag that the draft has elsewhere, or with translated words, is not offered again', () => {
  assert.equal(getNextMissingTag(SOURCE, '{2.Money} <b>{0.SimFirstName}</b> {M1.anh}{F1.cô}'), null);
});

test('a tag used twice in English is offered until the draft has both', () => {
  assert.equal(getNextMissingTag('{0.Number} of {0.Number}', '{0.Number}'), '{0.Number}');
});

test('a pronoun written as a gender branch of the same Sim is not offered', () => {
  assert.equal(getNextMissingTag('{0.SimPronounSubjective} left', '{M0.Anh ấy}{F0.Cô ấy} đã đi'), null);
  assert.equal(getNextMissingTag('{1.SimPronounSubjective} left', '{M0.Anh ấy}{F0.Cô ấy} đã đi'), '{1.SimPronounSubjective}');
});

test('a sentence-start pronoun without its modifier counts as present', () => {
  assert.equal(getNextMissingTag('{0.SimPronounSubjective|xxUpper} left', '{0.SimPronounSubjective} đã đi'), null);
});
