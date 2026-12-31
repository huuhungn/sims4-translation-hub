// W11-07: markers that stand for placeholders and tags in the text a translation model sees.
import assert from 'node:assert/strict';
import test from 'node:test';
import { maskProtectedSyntax, replaceMarkers, unmaskProtectedSyntax } from '../domain/text/placeholder-mask';

function mask(source: string) {
  const masked = maskProtectedSyntax(source);
  assert.ok(masked, `nothing masked in ${source}`);
  return masked;
}

test('every protected kind makes the round trip', () => {
  for (const [source, text] of [
    ['{0.SimFirstName} is here.', '⟦1⟧ is here.'],
    ['{0.SimPronounSubjective|xxUpper} met {1.SimFirstName}.', '⟦1⟧ met ⟦2⟧.'],
    ['Press <b>Play</b><br/>now', 'Press ⟦1⟧Play⟦2⟧⟦3⟧now'],
    ['<font color="{0.String}">Red</font>', '⟦1⟧Red⟦2⟧'],
    ['[PH] costs %s, 50%% off', '⟦1⟧ costs ⟦2⟧, 50⟦3⟧ off'],
    ['Hug {M0.{0.SimFirstName}}{F0.{1.SimFirstName}}', 'Hug ⟦1⟧⟦2⟧'],
    ['{0.SimFirstName} and {0.SimFirstName}', '⟦1⟧ and ⟦2⟧'],
  ]) {
    const masked = mask(source);
    assert.equal(masked.text, text);
    assert.equal(unmaskProtectedSyntax(masked, masked.text), source);
  }
});

test('branches, § literals and line breaks stay in the masked text', () => {
  const masked = mask('{0.SimFirstName} lost {M0.his}{F0.her} {S1.cat}{P1.cats}.\\n§5 fee\n<i>Ouch</i>');
  assert.equal(masked.text, '⟦1⟧ lost {M0.his}{F0.her} {S1.cat}{P1.cats}.\\n§5 fee\n⟦2⟧Ouch⟦3⟧');
  assert.equal(maskProtectedSyntax('{M0.He}{F0.She} pays §5.'), null);
  assert.equal(maskProtectedSyntax('Plain text'), null);
});

test('an encoded source is masked in its decoded form, also when it was encoded twice', () => {
  assert.deepEqual(mask('&lt;b&gt;Tom &amp; Jerry&lt;/b&gt;'), { text: '⟦1⟧Tom & Jerry⟦2⟧', items: ['<b>', '</b>'] });
  assert.equal(maskProtectedSyntax('&amp;lt;b&amp;gt; {0.String}')?.text, '&lt;b&gt; ⟦1⟧');
});

test('an English-only modifier does not come back with the item', () => {
  assert.deepEqual(mask('Buy {0.String|enAn}.'), { text: 'Buy ⟦1⟧.', items: ['{0.String}'] });
});

test('a source that already uses the marker brackets is not masked', () => {
  assert.equal(maskProtectedSyntax('{0.SimFirstName} saw ⟦1⟧'), null);
  assert.equal(maskProtectedSyntax('{0.SimFirstName} saw ⟧'), null);
});

test('a missing, repeated, unknown or altered marker is reported', () => {
  const masked = mask('{0.SimFirstName} likes <b>tea</b>');
  assert.equal(unmaskProtectedSyntax(masked, '⟦2⟧Trà⟦3⟧ là món ⟦1⟧ thích'), '<b>Trà</b> là món {0.SimFirstName} thích');
  for (const output of [
    '⟦1⟧ thích ⟦2⟧trà',
    '⟦1⟧ thích ⟦1⟧ ⟦2⟧trà⟦3⟧',
    '⟦1⟧ thích ⟦2⟧trà⟦2⟧',
    '⟦1⟧ thích ⟦2⟧trà⟦4⟧',
    '⟦1⟧ thích ⟦2⟧trà⟦3⟧⟦4⟧',
    '⟦1⟧ thích ⟦2⟧trà⟦ 3 ⟧',
    '[1] thích ⟦2⟧trà⟦3⟧',
    '⟦1⟧ thích ⟦2⟧trà⟦3⟧⟧',
  ]) {
    assert.equal(unmaskProtectedSyntax(masked, output), null, output);
  }
});

test('reasoning never keeps a marker, whatever the model wrote', () => {
  const masked = mask('{0.SimFirstName} waves');
  assert.equal(replaceMarkers(masked, 'Kept ⟦1⟧ and ⟦1⟧, dropped ⟦7⟧ and ⟦x⟧.'), 'Kept {0.SimFirstName} and {0.SimFirstName}, dropped  and x.');
});
