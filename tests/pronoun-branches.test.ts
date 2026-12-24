import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writePronounsAsBranches } from '../domain/stbl/pronoun-branches';

test('pronoun tokens become gender branches of the same slot', () => {
  assert.equal(
    writePronounsAsBranches('{0.SimFirstName} nghĩ {1.SimPronounSubjective} thích đồ của {0.SimPronounPossessiveIndependent}.'),
    '{0.SimFirstName} nghĩ {M1.cậu ấy}{F1.cô ấy} thích đồ của {M0.cậu ấy}{F0.cô ấy}.'
  );
  assert.equal(
    writePronounsAsBranches('{0.SimPronounSubjective|xxUpper} tin vào {0.SimPronounReflexive}.'),
    '{M0.Cậu ấy}{F0.Cô ấy} tin vào bản thân.'
  );
  assert.equal(writePronounsAsBranches('Nhờ {0.SimpronounObjective} giúp'), 'Nhờ {M0.cậu ấy}{F0.cô ấy} giúp');
  // A sentence whose only words are inside branches is still a sentence.
  assert.equal(writePronounsAsBranches('{0.SimPronounSubjective} {M0.mến}{F0.thích} {1.SimName}.'), '{M0.cậu ấy}{F0.cô ấy} {M0.mến}{F0.thích} {1.SimName}.');
});

test('a dictionary entry looks the same but no longer equals the branches in sentences', () => {
  const entry = writePronounsAsBranches('{M0.cậu ấy}{F0.cô ấy}{N0.họ}');
  assert.equal(entry, '{M0.cậu\u00a0ấy}{F0.cô\u00a0ấy}{N0.họ}');
  assert.equal(writePronounsAsBranches(entry), entry);
  assert.equal(writePronounsAsBranches('{M0.cậu ấy}{F0.cô ấy}{N0.họ} '), '{M0.cậu\u00a0ấy}{F0.cô\u00a0ấy}{N0.họ}\u00a0');
});

test('other text is untouched', () => {
  for (const text of [
    '{0.SimPronounSubjective}/{0.SimPronounObjective}',
    '{0.SimName} ({0.SimPronouns})',
    'Bạn của {0.SimName} là {0.SimPronouns}',
    '{0.SimFirstName} chọn {M0.cậu ấy}{F0.cô ấy}{N0.họ}.',
    '',
  ]) {
    assert.equal(writePronounsAsBranches(text), text);
  }
});
