import assert from 'node:assert/strict';
import { applyTranslationLintFixes, lintTranslation, type TranslationLintCode } from '../lib/translation-lint';

const ZERO_WIDTH = String.fromCharCode(0x200b);
const NBSP = String.fromCharCode(0x00a0);
const ETH = String.fromCharCode(0x00d0);
const ELLIPSIS = String.fromCharCode(0x2026);

function codes(source: string, target: string): TranslationLintCode[] {
  return lintTranslation(source, target).map((issue) => issue.code);
}

function fixFor(source: string, target: string, code: TranslationLintCode): string | undefined {
  return lintTranslation(source, target).find((issue) => issue.code === code)?.fixed;
}

// Clean pairs produce no issues, including protected syntax at the edges.
assert.deepEqual(codes('Hello there.', 'Xin chào.'), []);
assert.deepEqual(codes('{0.SimFirstName} is happy', '{0.SimFirstName} đang vui'), []);
assert.deepEqual(codes('Wait...', `Chờ đã${ELLIPSIS}`), []);
assert.deepEqual(codes('<b>Note</b>', '<b>Ghi chú</b>'), []);
assert.deepEqual(codes('', ''), []);
assert.deepEqual(codes('Hello', ''), []);
assert.deepEqual(codes('Walk slowly', 'Đi từ từ'), []);

// NFC and lookalikes.
const nfd = 'Xin chào'.normalize('NFD');
assert.ok(codes('Hello', nfd).includes('not_nfc'));
assert.equal(fixFor('Hello', nfd, 'not_nfc'), 'Xin chào');
assert.equal(fixFor('Road', `${ETH}ường`, 'lookalike_characters'), 'Đường');

// Whitespace.
assert.equal(fixFor('Go home', 'Về  nhà', 'double_space'), 'Về nhà');
assert.deepEqual(codes('a  {0.X}', 'a  {0.X}').includes('double_space'), false, 'source has the same double space');
assert.equal(fixFor('Go home', ' Về nhà ', 'edge_whitespace'), 'Về nhà');
assert.equal(fixFor('Go home ', 'Về nhà', 'edge_whitespace'), 'Về nhà ');
assert.equal(fixFor('Ready?', 'Sẵn sàng ?', 'space_before_punctuation'), 'Sẵn sàng?');
assert.equal(fixFor('Go', `Đi${ZERO_WIDTH}`, 'invisible_characters'), 'Đi');
assert.equal(fixFor('Go now', `Đi${NBSP}ngay`, 'invisible_characters'), 'Đi ngay');

// End punctuation and case.
assert.equal(fixFor('Done!', 'Xong.', 'end_punctuation'), 'Xong!');
assert.equal(fixFor('Done', 'Xong.', 'end_punctuation'), 'Xong');
assert.equal(fixFor('Done.', 'Xong', 'end_punctuation'), 'Xong.');
assert.equal(codes('Hi {0.SimFirstName}', 'Chào {0.SimFirstName}.').includes('end_punctuation'), false, 'source ends with a token');
assert.equal(fixFor('Build a house', 'xây nhà', 'first_letter_case'), 'Xây nhà');
assert.equal(fixFor('build a house', 'Xây nhà', 'first_letter_case'), 'xây nhà');

assert.equal(fixFor('Wait...', 'Chờ đã', 'end_punctuation'), 'Chờ đã...', 'keeps the source ellipsis literally');
assert.equal(codes('Wait....', 'Chờ...').includes('end_punctuation'), false);
assert.equal(codes('Rock &amp;', 'Nhạc rock &amp;').includes('end_punctuation'), false, 'entity is not punctuation');
assert.equal(codes('Go go!', 'Đi đi!').includes('repeated_word'), false);
assert.equal(fixFor('Rock &amp;!', 'Nhạc rock.', 'end_punctuation'), 'Nhạc rock!', 'entity terminator is not copied');
assert.equal(fixFor('Rock!', 'Nhạc &amp;.', 'end_punctuation'), 'Nhạc &amp;!', 'target entity is kept');
assert.ok(codes('Really...!', 'Thật...?').includes('end_punctuation'));
assert.ok(codes('Really...?', 'Thật...').includes('end_punctuation'));
assert.equal(codes('Really!!', 'Thật!').includes('end_punctuation'), false);
assert.equal(codes(`Wait${ELLIPSIS}`, 'Chờ...').includes('end_punctuation'), false);

// Numbers are compared without separators and ignore placeholders.
assert.ok(codes('Pay 1,000 Simoleons', 'Trả 100 Simoleon').includes('number_mismatch'));
assert.equal(codes('Pay 1,000 Simoleons', 'Trả 1.000 Simoleon').includes('number_mismatch'), false);
assert.equal(codes('Have {0.Number} items', 'Có {0.Number} món').includes('number_mismatch'), false);
assert.ok(codes('Costs 1.5 points', 'Tốn 15 điểm').includes('number_mismatch'), 'decimal point matters');
assert.equal(codes('Level 1.0', 'Cấp 1').includes('number_mismatch'), false);
assert.equal(codes('Costs 1.5 points', 'Tốn 1,5 điểm').includes('number_mismatch'), false, 'Vietnamese decimal comma');
assert.ok(codes('Pay 1,234.50', 'Trả 9.876,50').includes('number_mismatch'), 'different grouped decimals');
assert.equal(codes('Pay 1,234.50', 'Trả 1.234,50').includes('number_mismatch'), false);
assert.equal(codes('Pay 1,234.50', 'Trả 1234,50').includes('number_mismatch'), false);
assert.ok(codes('Cost: 0.125', 'Giá: 125').includes('number_mismatch'), 'fractions are not thousands');
assert.ok(codes('Temperature: -5', 'Nhiệt độ: 5').includes('number_mismatch'), 'sign matters');
assert.equal(codes('Ages 5-6', 'Tuổi 5-6').includes('number_mismatch'), false, 'ranges are not negatives');

// Repeated words, with Vietnamese reduplication allowed.
assert.ok(codes('The house', 'Ngôi nhà của của bạn').includes('repeated_word'));
assert.equal(fixFor('The house', 'Ngôi nhà của của bạn', 'repeated_word'), undefined, 'repeats are never auto-removed');
assert.equal(applyTranslationLintFixes('The water is slightly green', 'Nước xanh xanh'), 'Nước xanh xanh');
assert.equal(codes('Every day', 'Ngày ngày').includes('repeated_word'), false);

// Fixes never touch protected syntax.
assert.equal(fixFor('Costs §100', 'Giá §100 .', 'space_before_punctuation'), undefined, 'fix would grow the § token');
assert.equal(fixFor('Use [X]', `Dùng [${ETH}]`, 'lookalike_characters'), undefined, 'bracket tokens are protected by the audit');
const ZWJ_EMOJI = String.fromCodePoint(0x1f469, 0x200d, 0x1f4bb);
assert.equal(codes('Hello!', `Xin chào ${ZWJ_EMOJI}!`).includes('invisible_characters'), false, 'emoji joiner is kept');
assert.equal(applyTranslationLintFixes(`<a href="/${ETH}">Home</a>`, `<a href="/${ETH}">Trang chủ</a>`), `<a href="/${ETH}">Trang chủ</a>`);
assert.equal(
  applyTranslationLintFixes('See https://x.example/a', `Xem https://x.example/a${ZERO_WIDTH}`),
  `Xem https://x.example/a${ZERO_WIDTH}`,
  'zero-width inside a protected URL is left alone'
);
assert.equal(fixFor('A {0.X}', 'A  {0.X}', 'double_space'), 'A {0.X}');
assert.equal(applyTranslationLintFixes('Hello <b>world</b>!', ' xin  chào <b>thế giới</b> !'), 'Xin chào <b>thế giới</b>!');

// Reviewer regressions: closing quotes and emoji at the end, version-like numbers, empty fixes.
const SMILE = String.fromCodePoint(0x1f60a);
assert.equal(codes('He said "Hi."', 'Anh ấy nói "Chào".').includes('end_punctuation'), false, 'period outside the quote is fine');
assert.equal(codes('Are you sure?', `Bạn có chắc? ${SMILE}`).includes('end_punctuation'), false, 'emoji after the mark');
assert.equal(fixFor('Are you sure?', `Bạn có chắc ${SMILE}`, 'end_punctuation'), undefined, 'no auto fix next to an emoji');
assert.equal(fixFor('Hello.', 'Xin chào :', 'end_punctuation'), 'Xin chào.', 'drops the space before the new mark');
assert.ok(codes('Version 1.2.3', 'Phiên bản 123').includes('number_mismatch'));
assert.equal(codes('Options 1,2,3', 'Lựa chọn 1, 2, 3').includes('number_mismatch'), false);
assert.equal(codes('Version 1.2.3', 'Phiên bản 1.2.3').includes('number_mismatch'), false);
assert.ok(codes('Pay 1,234.50', 'Trả 1,234,50').includes('number_mismatch'), 'malformed grouping is not the same amount');
assert.equal(applyTranslationLintFixes(':', ZERO_WIDTH), ZERO_WIDTH, 'invisible-only target counts as empty');
assert.deepEqual(codes(':', ZERO_WIDTH), []);

// Apply-all converges and is idempotent.
const fixedAll = applyTranslationLintFixes('Done!', ` xong  ${ZERO_WIDTH}.`);
assert.equal(fixedAll, 'Xong!');
assert.equal(applyTranslationLintFixes('Done!', fixedAll), fixedAll);

console.log('translation lint tests passed');
