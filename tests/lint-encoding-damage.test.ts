import assert from 'node:assert/strict';
import { findEncodingDamage, lintTranslation } from '../lib/translation-lint';
import { buildTranslationReviewAudit } from '../lib/translation-review-audit';

const REPLACEMENT = String.fromCharCode(0xfffd);
// Real damage, made the way it happens: UTF-8 bytes decoded with the wrong codepage.
const asWindows1252 = (text: string) => new TextDecoder('windows-1252').decode(Buffer.from(text, 'utf8'));
const asLatin1 = (text: string) => Buffer.from(text, 'utf8').toString('latin1');
const damaged = (source: string, target: string) => lintTranslation(source, target).some((issue) => issue.code === 'encoding_damage');

const source = 'Leave No Stone Unturned';
const clean = 'Không Bỏ Sót Manh Mối Nào';

// Pass: clean Vietnamese, including capitals that share a lead character with damage (Â, Ã) before closing punctuation.
assert.deepEqual(findEncodingDamage(source, clean), []);
assert.deepEqual(findEncodingDamage('"No!"', `"NGÃ${String.fromCharCode(0x201d)}`), []);
assert.deepEqual(findEncodingDamage('Wait...', `TẤT CẢ ĐÃ${String.fromCharCode(0x2026)}`), []);
assert.deepEqual(findEncodingDamage('Is it?', 'Thật sao? Được'), []);
assert.deepEqual(findEncodingDamage('ÂM NHẠC', 'ÂM NHẠC'), []);
assert.deepEqual(findEncodingDamage('Done.', 'ĐÃ— xong'), []);
// One "?" inside a word is a missing space, not lost letters.
assert.deepEqual(findEncodingDamage('Really? Yes', 'Thật sao?được'), []);
assert.deepEqual(findEncodingDamage('Open page?id=1', 'Mở page?id=1'), []);
assert.equal(damaged(source, clean), false);

// Fail: UTF-8 read as Windows-1252 ("KhÃ´ng"), including three-byte letters (ạ...ỹ) and đ/ơ/ư.
const cp1252 = asWindows1252(clean);
assert.notEqual(cp1252, clean);
assert.match(findEncodingDamage(source, cp1252).join(), /UTF-8 read as Windows-1252/);
assert.ok(damaged(source, cp1252));
assert.ok(damaged('Lot', asWindows1252('Lô đất')));
assert.ok(damaged('Fan', asWindows1252('Người hâm mộ')));
assert.ok(damaged('Done', asWindows1252('Xong rồi')));
// Capitals whose second byte reads as punctuation (Ô as Ã + U+201D, à as Ã + NBSP) are caught when a letter follows or precedes.
// A lone all-caps word ending in Ó/Ô ("CÓ") reads like "NGÃ" + a closing quote; the next damaged letter gives it away.
for (const word of ['KHÔNG', 'CÓ THỂ', 'Ôi', 'Và', 'Nhà', 'MÕM']) {
  assert.match(findEncodingDamage('Text', asWindows1252(word)).join(), /UTF-8 read as Windows-1252/, word);
}
// Decomposed tone marks read as Ì + one more.
assert.match(findEncodingDamage('Dance', asWindows1252('Múa'.normalize('NFD'))).join(), /UTF-8 read as Windows-1252/);

// Fail: UTF-8 read as Latin-1 leaves C1 control characters as well.
const latin1 = asLatin1(clean);
assert.ok(findEncodingDamage(source, latin1).includes('C1 control characters'));

// Fail: a codepage without the letter leaves U+FFFD or "?" inside the word.
assert.ok(findEncodingDamage(source, `Kh${REPLACEMENT}ng B? S${REPLACEMENT}t`).includes(`replacement character ${REPLACEMENT}`));
assert.ok(findEncodingDamage(source, 'Kh?ng B? S?t Manh M?i N?o').includes('"?" in place of letters'));

// Only damage beyond the source counts.
assert.deepEqual(findEncodingDamage(`Bad ${REPLACEMENT} byte`, `Byte ${REPLACEMENT} hỏng`), []);
assert.deepEqual(findEncodingDamage('Kh?ng', 'Kh?ng'), []);

// Every finding is a review blocker and has no automatic fix.
const audit = buildTranslationReviewAudit({ sourceText: source, targetText: cp1252 });
assert.ok(audit.reviewBlockers.includes('encoding_damage'));
assert.equal(lintTranslation(source, cp1252).find((issue) => issue.code === 'encoding_damage')?.fixed, undefined);

console.log('lint encoding damage tests passed');
