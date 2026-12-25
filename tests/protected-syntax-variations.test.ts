import assert from 'node:assert/strict';
import { formatProtectedSyntaxSummary, compareProtectedSyntax, repairGeneratedProtectedSyntax } from '../lib/protected-syntax';

const matches = (source: string, target: string) => compareProtectedSyntax(source, target).matches;

// |xxUpper (sentence-start capital) added or removed, in any letter case, is the same placeholder.
assert.equal(matches('{0.SimPronounSubjective} is here', '{0.SimPronounSubjective|xxUpper} ở đây'), true);
assert.equal(matches('{0.SimPronounSubjective|xxUpper} is here', '{0.SimPronounSubjective} ở đây'), true);
assert.equal(matches('{0.SimPronounSubjective} is here', '{0.SimPronounSubjective|XXUPPER} ở đây'), true);
assert.equal(matches('{M0.he}{F0.she} said {0.SimPronounSubjective}', '{M0.anh ấy}{F0.cô ấy} nói {0.SimPronounSubjective|xxUpper}'), true);
// Another modifier, another token or another slot still differs, and the placeholder may not be lost.
assert.equal(matches('{0.SimPronounSubjective} is here', '{0.SimPronounSubjective|xxLower} ở đây'), false);
assert.equal(matches('{0.SimPronounSubjective} is here', '{0.SimPronounObjective|xxUpper} ở đây'), false);
assert.equal(matches('{0.SimFirstName} is here', '{1.SimFirstName|xxUpper} ở đây'), false);
assert.equal(matches('{0.SimFirstName} is here', 'Ở đây'), false);
assert.equal(matches('{1.Number} apples', '{2.Number|xxUpper} táo'), false);
// A repair keeps the capital modifier the translator wrote, and puts back one the translator lost.
assert.equal(repairGeneratedProtectedSyntax('{0.SimPronounSubjective|xxUpper} won', '{0.SimPronounSubjective} thắng').text, '{0.SimPronounSubjective|xxUpper} thắng');
assert.equal(
  repairGeneratedProtectedSyntax('{0.SimPronounSubjective|xxUpper} won, {0.SimPronounSubjective} sat', '{0.SimPronounSubjective} thắng, {0.SimPronounSubjective} ngồi').text,
  '{0.SimPronounSubjective|xxUpper} thắng, {0.SimPronounSubjective} ngồi'
);
assert.equal(
  repairGeneratedProtectedSyntax('{0.SimPronounSubjective|xxUpper} won, {0.SimPronounSubjective} sat', '{0.SimPronounSubjective} thắng').text,
  '{0.SimPronounSubjective} thắng',
  'a placeholder that occurs less often is not guessed'
);
assert.equal(repairGeneratedProtectedSyntax('{0.SimPronounSubjective} won', '{0.SimPronounSubjective|xxUpper} thắng').text, '{0.SimPronounSubjective|xxUpper} thắng');

// |enAn and |enHouseholdNamePlural print an English "a" or "s", so a translation may leave them out; a repair does not put them back.
assert.equal(matches('There is {2.String|enAn} here', 'Ở đây có {2.String}'), true);
assert.equal(matches('Visit the {1.String|enHouseholdNamePlural}', 'Ghé Thăm Nhà {1.String}'), true);
assert.equal(matches('There is {2.String|enAn} here', 'Ở đây có {1.String}'), false, 'another slot');
assert.equal(matches('There is {2.String|enAn} here', 'Ở đây có'), false, 'a lost placeholder');
assert.equal(repairGeneratedProtectedSyntax('There is {2.String|enAn} here', 'Ở đây có {2.String}').text, 'Ở đây có {2.String}');
assert.equal(repairGeneratedProtectedSyntax('Got {0.String|enAn} now', 'Có {0.Chuoi} rồi').text, 'Có {0.String} rồi', 'a broken placeholder comes back without the modifier');
assert.equal(matches('{0.String|enAn|xxUpper} is here', '{0.String} ở đây'), true, 'stacked modifiers');
assert.equal(repairGeneratedProtectedSyntax('{0.String|enAn|xxUpper} is here', '{0.String} ở đây').text, '{0.String|xxUpper} ở đây');
assert.match(formatProtectedSyntaxSummary('There is {2.String|enAn} here'), /leave out the modifiers/);
assert.doesNotMatch(formatProtectedSyntaxSummary('There is {2.String} here'), /leave out the modifiers/);

// Gender branch letters in lowercase or mixed case are the same branches as uppercase ones.
assert.equal(matches('{m0.he}{f0.she} is sad', '{m0.anh ấy}{f0.cô ấy} buồn'), true);
assert.equal(matches('{m0.his}{F0.her} dog', '{m0.chó của anh ấy}{F0.chó của cô ấy}'), true);
assert.equal(matches('{M0.his}{F0.her} dog', '{m0.của anh ấy}{f0.của cô ấy}'), true);
assert.equal(matches('{s0.is}{p0.are} here', '{s0.ở}{p0.ở} đây'), true);
assert.equal(matches('{m0.he}{f0.she} is sad', '{m1.anh ấy}{f1.cô ấy} buồn'), false, 'another slot');
assert.equal(matches('{m0.he}{f0.she} is sad', '{m0.anh ấy} buồn'), false, 'a lone branch');
assert.equal(matches('{x0.he} is sad', '{y0.anh ấy} buồn'), false, 'other lowercase words are no branch letters');

// A gender pair with different words for M and F, of a Sim slot the source names, may be added (English hardcodes "his").
assert.equal(matches('{0.SimFirstName} lost his keys', '{0.SimFirstName} làm mất chìa khóa của {M0.cậu ấy}{F0.cô ấy}'), true);
assert.equal(matches('{0.SimFirstName} lost their keys', '{0.SimFirstName} làm mất chìa khóa của {M0.cậu ấy}{F0.cô ấy}'), true);
assert.equal(matches('{0.SimFirstName} hit {M0.him}{F0.her} and {M0.him}{F0.her}', '{0.SimFirstName} đánh {M0.cậu ấy}{F0.cô ấy}, {M0.cậu ấy}{F0.cô ấy}, {M0.cậu ấy}{F0.cô ấy}'), true);
assert.equal(matches('{0.SimPronounSubjective} lost his keys', '{0.SimPronounSubjective} làm mất chìa khóa của {M0.cậu ấy}{F0.cô ấy}'), true);
// A source branch that lost its closing brace is replaced by a well-formed pair.
assert.equal(matches('Boss told {M0.him}{F0.her) off, said {0.SimFirstName}', 'Sếp mắng {M0.cậu ấy}{F0.cô ấy}, {0.SimFirstName} nói'), true);
// The added pair needs a Sim slot of the source, two branches, and words that differ between them.
assert.equal(matches('{0.SimFirstName} lost his keys', '{0.SimFirstName} làm mất chìa khóa của {M2.cậu ấy}{F2.cô ấy}'), false, 'slot the source lacks');
// A pair of the source that is left out cannot come back as another slot's pair, in another place, or across a tag or token.
assert.equal(matches('{0.SimFirstName} gives {M0.his}{F0.her} book to {1.SimFirstName}', '{0.SimFirstName} đưa sách của {M1.anh}{F1.cô} cho {1.SimFirstName}'), false, 'swapped slot');
assert.equal(matches('{0.SimFirstName} {1.SimFirstName} {0.SimPronounObjective}', '{0.SimFirstName} {1.SimFirstName} {M1.anh}{F1.cô}'), false, 'pronoun of another Sim');
assert.equal(matches('<b>{M0.he}{F0.she}</b> {0.SimFirstName}', '<b></b> {0.SimFirstName} {M0.anh}{F0.cô}'), false, 'pair moved out of a tag');
assert.equal(matches('{M0.he}{F0.she} <b>x</b> {0.SimFirstName}', '<b>{M0.anh}{F0.cô} x</b> {0.SimFirstName}'), false, 'pair moved into a tag');
assert.equal(matches('{0.SimFirstName} {M0.he}{F0.she} %s', '{0.SimFirstName} %s {M0.anh}{F0.cô}'), false, 'pair moved across a token');
assert.equal(matches('{0.SimFirstName} {M0.he}{F0.she} left', '{0.SimFirstName} đi, {M0.anh}{F0.cô} đã {M0.đi}{F0.về}'), true, 'kept pair plus an added one');
assert.equal(matches('{0.Number} lost his keys', '{0.Number} làm mất chìa khóa của {M0.cậu ấy}{F0.cô ấy}'), false, 'a number is no Sim');
assert.equal(matches('{0.SimFirstName} lost his keys', '{0.SimFirstName} làm mất chìa khóa của {M0.cậu ấy}'), false, 'lone branch');
assert.equal(matches('{0.SimFirstName} lost his keys', '{0.SimFirstName} làm mất chìa khóa của {M0.cậu ấy}{M0.cô ấy}'), false, 'two M branches');
assert.equal(matches('{0.SimFirstName} lost his keys', '{0.SimFirstName} làm mất chìa khóa của {M0.lắm}{F0.lắm}'), false, 'same words in both branches');
assert.equal(matches('{0.SimFirstName} lost his keys', '{0.SimFirstName} làm mất {S0.chìa khóa}{P0.các chìa khóa}'), false, 'number branches');
assert.equal(matches('{0.SimFirstName} lost his keys', '{0.SimFirstName} làm mất {M0.<b>cậu ấy</b>}{F0.cô ấy}'), false, 'a tag inside a branch');
assert.equal(matches('Boss told {M0.him}{F0.her) off', 'Sếp mắng {M0.cậu ấy}{F1.cô ấy}'), false, 'broken source, other slot');

// A source that nests its tags wrongly may be translated with the nesting fixed; nothing else about tags relaxes.
assert.equal(matches('You <i><b>BETTER</i></b> pay', 'Bạn <i><b>NÊN</b></i> trả'), true);
assert.equal(matches('Be <b><i>GLORIOUS</b></i>!', 'Hãy <b><i>VINH QUANG</i></b>!'), true);
assert.equal(matches('You <i><b>BETTER</b></i> pay', 'Bạn <i><b>NÊN</i></b> trả'), false, 'a well-formed source broken');
assert.equal(matches('You <i><b>BETTER</i></b> pay', 'Bạn <i><b>NÊN</i></b> trả'), true, 'the same broken nesting is kept');
assert.equal(matches('You <i><b>BETTER</i></b> pay', 'Bạn <i>NÊN</i> trả'), false, 'a tag lost');
assert.equal(matches('You <i><b>BETTER</i></b> pay', 'Bạn <i><b><u>NÊN</u></b></i> trả'), false, 'a tag added');
assert.equal(matches('<b>a</b><i>b</i>', '<i>b</i><b>a</b>'), false, 'tag order of a well-formed source');
assert.equal(matches('<i>A<b>B {0.SimFirstName}</i>C</b>', '<b>A</b><i>B</i> C {0.SimFirstName}'), false, 'opening tags swapped');
assert.equal(matches('<b>Hot</b> tub', 'Bồn <b>nóng'), false, 'unclosed tag');

// Placeholders may move past a whole tag pair, but never into or out of one, nor across a token.
const attracted = '{1.SimFirstName} is now <b>Very Attracted</b> to {0.SimPronounObjective}.';
assert.equal(matches(attracted, '{1.SimFirstName} thấy {0.SimPronounObjective} <b>Rất Hấp Dẫn</b>.'), true);
assert.equal(matches('<b>{0.SimFirstName}</b> won', '<b></b>{0.SimFirstName} thắng'), false);
assert.equal(matches('<b></b>{0.SimFirstName} won', '<b>{0.SimFirstName}</b> thắng'), false);
assert.equal(matches('{0.String} %s {1.String}', '{0.String} {1.String} %s'), false);
assert.equal(matches('{0.SimFirstName}<br>won', '<br>{0.SimFirstName} thắng'), true, 'a break tag is not a pair');
assert.equal(matches(attracted, 'Họ thấy {0.SimPronounObjective} <b>Rất Hấp Dẫn</b>.'), false, 'name lost');

// A line break at the very start or end is whitespace; breaks between words still count.
assert.equal(matches('aerosolSmlFragranceGEN_01\r\n', 'aerosolSmlFragranceGEN_01'), true);
assert.equal(matches("<font color='{1.String}'> {0.String} </font>\r\n", "<font color='{1.String}'> {0.String} </font>"), true);
assert.equal(matches('Hello', '\\nXin chào\\n'), true);
assert.equal(matches('Hello\\n', 'Xin chào\n'), true, 'a break at the edge counts however it is written');
assert.equal(matches('Line one\\nLine two', 'Dòng một Dòng hai'), false);
assert.equal(matches('Line one\\nLine two\\n', 'Dòng một Dòng hai'), false);
assert.equal(matches('Line one\\nLine two', 'Dòng một\\n\\nDòng hai'), false);

// A bracket word stays protected text.
assert.equal(matches(' [Recovered]', '[Đã Khôi Phục]'), false);
assert.equal(matches('Hello [PH]', 'Xin chào'), false);

console.log('protected syntax variation tests passed');
