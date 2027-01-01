import assert from 'node:assert/strict';
import test from 'node:test';
import { findPartner, gameFrameOf, isHeadingField, renderGameText } from '../lib/game-text';

const plain = (text: string, gender: 'M' | 'F' = 'F') => renderGameText(text, gender).map((run) => run.text).join('');

test('tokens become marked examples that follow the gender', () => {
  assert.equal(plain('{0.SimFirstName} ngủ. {0.SimPronounSubjective|xxUpper} mơ.', 'M'), 'Minh ngủ. Cậu ấy mơ.');
  assert.equal(plain('{0.SimFirstName} ngủ. {0.SimPronounSubjective} mơ.', 'F'), 'Lan ngủ. cô ấy mơ.');
  assert.equal(plain('{M0.Anh}{F0.Chị} {0.SimName} và {1.SimFirstName}', 'M'), 'Anh Minh Trần và Nam');
  assert.deepEqual(renderGameText('Trả {1.Money}', 'F'), [{ text: 'Trả ' }, { text: '§250', sample: true }]);
});

test('a token without an example stays as it is written, and so does a broken one', () => {
  assert.equal(plain('{0.OccultPoints} điểm'), '{0.OccultPoints} điểm');
  assert.equal(plain('a {0.SimFirstName b < c > d'), 'a {0.SimFirstName b < c > d');
});

test('tags become looks, and a tag that is never closed or opened breaks nothing', () => {
  assert.deepEqual(renderGameText("<b>A<i>B</i></b><font color='#ff0000'>C</font>", 'F'), [
    { text: 'A', bold: true },
    { text: 'B', bold: true, italic: true },
    { text: 'C', color: '#ff0000' },
  ]);
  assert.deepEqual(renderGameText('<font color="url(x)">C</b>', 'F'), [{ text: 'C' }]);
});

test('line breaks and lists are drawn', () => {
  assert.equal(plain('Một\\nHai<br>Ba'), 'Một\nHai\nBa');
  assert.equal(plain('Cần:<ul><li>Gỗ</li><li>Đá</li></ul>'), 'Cần:\n• Gỗ\n• Đá');
});

test('the frame follows the class and the field', () => {
  assert.equal(gameFrameOf({ class: 'Buff', field: 'buff_name' }), 'moodlet');
  assert.equal(gameFrameOf({ class: 'SuperInteraction', field: 'display_name' }), 'bubble');
  assert.equal(gameFrameOf({ class: 'PieMenuCategory', field: '_display_name' }), 'bubble');
  assert.equal(gameFrameOf({ class: 'SuperInteraction', field: 'display_text/single' }), 'choice');
  assert.equal(gameFrameOf({ class: 'SuperInteraction', field: 'text/single' }), 'notification');
  assert.equal(gameFrameOf({ class: 'Trait', field: 'display_name' }), 'card');
});

test('a name finds its description and a description its name', () => {
  const strings = ['buff_name', 'buff_description'].map((field, index) => ({ field, stringKey: String(index) }));
  assert.equal(findPartner('buff_name', '0', strings)?.field, 'buff_description');
  assert.equal(findPartner('buff_description', '1', strings)?.field, 'buff_name');
  const trait = ['display_name', 'display_name_gender_neutral', 'trait_description'].map((field, index) => ({ field, stringKey: String(index) }));
  assert.equal(findPartner('trait_description', '2', trait)?.field, 'display_name');
  assert.equal(findPartner('display_name_gender_neutral', '1', trait)?.field, 'trait_description');
  assert.ok(isHeadingField('title/enabled') && isHeadingField('display_text') && !isHeadingField('tooltip'));
});

test('an object with several texts gives no partner instead of a wrong one', () => {
  const strings = ['title/enabled', 'text/single', 'text/single'].map((field, index) => ({ field, stringKey: String(index) }));
  assert.equal(findPartner('title/enabled', '0', strings), null);
});
