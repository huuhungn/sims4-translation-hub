import assert from 'node:assert/strict';
import { applyTranslationLintFixes, findMalformedVietnameseSyllables, lintTranslation, normalizeTypographicDashes, type TranslationLintCode } from '../lib/translation-lint';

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

// A phrase left in English is flagged; pack/brand names, single glue words and translated text are not.
assert.ok(codes('Take care of your plants', 'Take care of your plants').includes('untranslated_english'));
assert.ok(codes('Leave No Stone Unturned', 'Kh\uFFFDng B? S\uFFFDt Manh M?i N\uFFFDo').includes('encoding_damage'));
assert.ok(!codes('Leave No Stone Unturned', 'Không Bỏ Sót Manh Mối Nào').includes('encoding_damage'));
assert.ok(!codes('Bad \uFFFD byte', 'Byte \uFFFD hỏng').includes('encoding_damage'));
assert.ok(codes('Bad \uFFFD byte', 'Byte \uFFFD h\uFFFDng').includes('encoding_damage'));
assert.ok(codes('Ask {0.SimFirstName} about the party', 'Hỏi {0.SimFirstName} about the party').includes('untranslated_english'));
assert.ok(!codes('The Sims™ 4 Get Together', 'The Sims™ 4 Get Together').includes('untranslated_english'));
assert.ok(!codes('For Rent', 'For Rent').includes('untranslated_english'));
assert.ok(!codes('Take care of your plants', 'Chăm sóc cây của bạn').includes('untranslated_english'));
assert.ok(!codes('Go to the park', 'Đi tới công viên to').includes('untranslated_english'));
assert.ok(!codes('{M0.his}{F0.her} and the bag', 'túi {M0.his}{F0.her}').includes('untranslated_english'));
assert.ok(!codes('From the Blast from the Past Event', 'Từ Sự Kiện Blast from the Past').includes('untranslated_english'));
assert.ok(!codes("Play Don't Wake The Llama", "Chơi Don't Wake The Llama").includes('untranslated_english'));
assert.ok(codes('Talk About the Weather With Them', 'Talk About the Weather With Them').includes('untranslated_english'));
assert.ok(codes('Don\u2019t forget the cake for your friend', 'Don\u2019t forget the cake for your friend').includes('untranslated_english'));
assert.ok(codes('Take the\\nbag of the Sim home', 'Take the\\nbag of the Sim home').includes('untranslated_english'));
assert.ok(codes('Tell \u201Cthe joke\u201D to your friend and the family', 'Kể \u201Cthe joke to your friend and the family\u201D').includes('untranslated_english'));
assert.equal(lintTranslation('Find the cat and the dog', 'Tìm the cat and the dog').find((i) => i.code === 'untranslated_english')?.message,
  'Looks untranslated: "the cat and the dog" is still English.');
assert.ok(codes('Your Sim is tired of the noise. Find a quiet place.', 'Sim của bạn is tired of the noise. Tìm nơi yên tĩnh.').includes('untranslated_english'));

// English words left inside a branch group are flagged; translated, partly translated or name branches are not.
assert.ok(codes('{M0.He}{F0.She} is happy', '{M0.He}{F0.She} đang vui').includes('english_branch'));
assert.match(lintTranslation('{M0.his}{F0.her} bag', 'túi {M0.his}{F0.của cô ấy}').find((i) => i.code === 'english_branch')?.message ?? '', /\{M0\.his\}/);
assert.ok(!codes('{M0.his}{F0.her} bag', 'túi {M0.his}{F0.của cô ấy}').includes('lookalike_characters'));
assert.deepEqual(codes('{M0.He}{F0.She} is happy', '{M0.Cậu ấy}{F0.Cô ấy} đang vui'), []);
assert.deepEqual(codes('{0.SimFirstName} is {S0.a cat}{P0.cats}', '{0.SimFirstName} là {S0.con mèo}{P0.những con mèo}'), []);
assert.ok(!codes('{M0.he}{F0.she} left', '{F0.he} rời đi').includes('english_branch'));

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
assert.equal(codes('Get Up! Alarm Clock', 'Đồng Hồ Báo Thức Get Up!').includes('end_punctuation'), false, 'a kept name keeps its own mark');
assert.ok(codes('Get Up! Alarm Clock', 'Đồng Hồ Báo Thức!').includes('end_punctuation'), 'a mark that is not part of the name is still reported');
const credit = (source: string, target: string) => codes(source, target).includes('translator_credit');
assert.ok(credit('Gardening skill can lead you to grow the rare Cowplant.', 'BẢN DỊCH ĐƯỢC THỰC HIỆN BỞI PHUONG KHONG'), 'a translator name');
assert.ok(credit('Version {0.String}', 'Phiên bản {0.String} được thực hiện bởi Ai Đó'), 'a made-by line');
assert.ok(credit('Tested at EA Baton Rouge', 'Phiên bản Việt Hóa - choithesim.com'), 'a website');
assert.ok(credit('Jill will change this.', 'Lemt sẽ thay đổi điều này.'), 'a name swapped for a known planted one');
assert.equal(credit('Is this wood locally-sourced?', 'Gỗ này có phải từ địa phương không?'), false, 'ordinary words');
assert.equal(credit('Read the Translation', 'Đọc Bản Dịch'), false, 'the source is about a translation');
assert.equal(credit('Visit www.ea.com', 'Truy cập www.ea.com'), false, 'a site of the source');
assert.ok(credit('See the town.', 'Ghé choithesim.com.'), 'a website at the end of a sentence');
assert.ok(credit('Visit www.ea.com', 'Truy cập choithesim.com'), 'another site than the one of the source');
for (const link of ['https://evil.xyz', 'www.evil.io', 'http://bit.ly/abc']) assert.ok(credit('See the town.', `Ghé ${link}.`), link);
assert.equal(credit('See https://help.ea.com/vi/.', 'Xem https://help.ea.com/vi/.'), false, 'a link of the source');
assert.ok(credit('Good morning.', 'Dịch bởi Ai Đó.'), 'a translated-by line');
assert.equal(credit('The epidemic script', 'Kịch bản dịch bệnh'), false, 'epidemic, not translation');
assert.equal(credit('Ask them to move over', 'Bảo người dịch sang một bên'), false, 'to move over');
assert.equal(codes('Get-Up! Clock', 'Đồng Hồ Get-Up!').includes('end_punctuation'), false, 'a hyphenated name counts as one word');
assert.equal(codes('San Myshuno Rent Co.', 'Công Ty Cho Thuê Nhà San Myshuno').includes('end_punctuation'), false, 'the dot of a company suffix is not a full stop');
assert.ok(codes('Pay the rent.', 'Trả tiền thuê').includes('end_punctuation'), 'a real full stop is still needed');
assert.ok(codes('A! B', 'xA!').includes('end_punctuation'), 'only a whole word counts');
assert.ok(codes('Get Up Alarm Clock', 'Đồng Hồ Báo Thức Get Up!').includes('end_punctuation'), 'the source must have the name with its mark');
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
assert.equal(codes('S', 'T7').includes('number_mismatch'), false, 'a weekday letter becomes a numbered weekday');
assert.equal(codes("<span class = 'monday'>M</span> <span class = 'tuesday'>T</span>", "<span class = 'monday'>T2</span> <span class = 'tuesday'>T3</span>").includes('number_mismatch'), false);
assert.equal(codes('<b>M</b><b>T</b>', '<b>T2</b><b>T3</b>').includes('number_mismatch'), false, 'tags without a space between them');
assert.ok(codes('S', 'T8').includes('number_mismatch'), 'there is no weekday T8');
assert.ok(codes('Model T', 'Mẫu T5').includes('number_mismatch'), 'only for a source made of weekday letters');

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

// Stop finals without any tone are malformed too.
assert.deepEqual(findMalformedVietnameseSyllables('đươc đăc hôp', 'English source'), ['đươc', 'đăc', 'hôp']);
assert.deepEqual(findMalformedVietnameseSyllables('được đặc hộp', 'English source'), []);

// Real-data false positives: loanwords written as one word, elongated interjections, lone letters.
for (const word of ['Micrô', 'Nitơ', 'vectơ', 'Décor', 'mâché', 'Khônggg', 'rấtttt', 'Ômmm', 'ơiii', 'Đ']) {
  assert.deepEqual(findMalformedVietnameseSyllables(`Câu có ${word} ở đây`, 'Plain source'), [], word);
}

// Apply-all converges and is idempotent.
const fixedAll = applyTranslationLintFixes('Done!', ` xong  ${ZERO_WIDTH}.`);
assert.equal(fixedAll, 'Xong!');
assert.equal(applyTranslationLintFixes('Done!', fixedAll), fixedAll);
// Dismissed codes are left as they are while the other fixes still apply.
assert.equal(applyTranslationLintFixes('Done.', ' Xong  rồi.', ['double_space']), 'Xong  rồi.');

// Malformed Vietnamese syllables: warning only, one issue per call.
const VALID_VIETNAMESE = [
  // Edge cases called out in the rules.
  'gì', 'gìn', 'giếng', 'quốc', 'quý', 'quyển', 'khuỷu', 'Nguyễn', 'xoong', 'người', 'thuở', 'hoà', 'hòa', 'khoẻ', 'khỏe', 'ừ', 'ở', 'ấy', 'yêu', 'oẳn',
  // Every tone mark on common words.
  'à', 'là', 'và', 'của', 'không', 'được', 'những', 'một', 'có', 'này', 'cho', 'trong', 'với', 'các', 'nhà', 'trường', 'đường', 'tiền', 'bạn',
  'tôi', 'chúng', 'nước', 'cuộc', 'sống', 'thế', 'giới', 'hỏi', 'ngã', 'nặng', 'sắc', 'huyền', 'ngày', 'tháng', 'năm', 'việc', 'biết', 'muốn',
  'thích', 'thương', 'hạnh', 'phúc', 'tuổi', 'muối', 'cuối', 'khuya', 'khuyên', 'chuyện', 'hoặc', 'oanh', 'huynh', 'quỳnh', 'thuê', 'tuân',
  'huề', 'huế', 'quả', 'quế', 'quít', 'nghe', 'nghỉ', 'nghĩ', 'kỹ', 'kí', 'ghế', 'ghi', 'kiên', 'kia', 'bìa', 'mía', 'dịu', 'rượu', 'hươu',
  'bưởi', 'khuấy', 'ngoeo', 'hoài', 'khoảng', 'nghiệp', 'quyết', 'định', 'ước', 'mơ', 'đời', 'ốc', 'bắt', 'mắt', 'lắp', 'mút', 'bút', 'thức',
  'mặt', 'hát', 'rắc', 'đạp', 'ớt', 'cộng', 'tổng', 'tám', 'tên', 'hình', 'ảnh', 'ánh', 'sáng',
  // Phrases, including a realistic Sims sentence with protected syntax.
  'Xin chào, thị trấn mới của bạn!',
  'Bạn có muốn xây ngôi nhà mơ ước không?',
  '{0.SimFirstName} đang chơi đùa cùng {1.SimFirstName} ở nhà bếp.',
  'Sim của bạn cần ngủ, tắm rửa và ăn uống để có năng lượng.',
];
assert.ok(VALID_VIETNAMESE.length >= 60, 'valid word list is large enough');
for (const text of VALID_VIETNAMESE) {
  assert.deepEqual(findMalformedVietnameseSyllables(text, ''), [], `valid Vietnamese flagged: ${text}`);
  assert.equal(codes('Hello', text).includes('malformed_vi_syllable'), false, `lint flagged valid Vietnamese: ${text}`);
}

// One failing example per rule.
const INVALID_BY_RULE: Record<string, string[]> = {
  'rule 1: more than one tone mark': ['hóà', 'ngườì'],
  'rule 2: no vowel': ['đng', 'ờ'.slice(0, 0) + 'đmt'],
  'rule 3: invalid onset': ['đxa', 'blà', 'xđà'],
  'rule 4: k, gh, ngh before a back vowel': ['kà', 'ghà', 'nghà', 'kâu'],
  'rule 5: invalid coda': ['mềl', 'đẹk', 'tưnk'],
  'rule 6: invalid vowel cluster': ['ngưòi', 'đuôa', 'hưoa'],
  'rule 7: stop coda with a flat, falling, rising-hook or tilde tone': ['hàt', 'hầp', 'bẻc', 'mãch'],
};
for (const [rule, words] of Object.entries(INVALID_BY_RULE)) {
  for (const word of words) {
    assert.deepEqual(findMalformedVietnameseSyllables(word, ''), [word], `${rule}: ${word}`);
  }
}

// Message: one issue per call, offending words listed, no auto fix.
const malformedIssues = lintTranslation('Hello there', 'Chào ngưòi hàt').filter((issue) => issue.code === 'malformed_vi_syllable');
assert.equal(malformedIssues.length, 1);
assert.equal(malformedIssues[0].message, 'Possible misspelled Vietnamese syllables: "ngưòi", "hàt".');
assert.equal(malformedIssues[0].fixed, undefined, 'warning only, no fix');
assert.equal(fixFor('Hello there', 'Chào ngưòi hàt', 'malformed_vi_syllable'), undefined);
assert.equal(applyTranslationLintFixes('Hello there', 'Chào ngưòi hàt'), 'Chào ngưòi hàt', 'apply-all leaves it untouched');
assert.deepEqual(findMalformedVietnameseSyllables('hàt hàt Hàt ngưòi', ''), ['hàt', 'ngưòi'], 'duplicates are listed once');
const manyBad = 'hàt hầp bẻc mãch kà ghà đxa';
assert.equal(
  lintTranslation('Hello there', manyBad).find((issue) => issue.code === 'malformed_vi_syllable')?.message,
  'Possible misspelled Vietnamese syllables: "hàt", "hầp", "bẻc", "mãch", "kà" and 2 more.'
);
assert.equal(lintTranslation('Hello there', manyBad).filter((issue) => issue.code === 'malformed_vi_syllable').length, 1);

// Protected syntax, English names, uppercase, foreign letters and source words are ignored.
assert.equal(codes('Hello', 'Chào {0.ngưòi}').includes('malformed_vi_syllable'), false, 'placeholder');
assert.equal(codes('Hello', 'Chào <a href="https://x.example/hàt">bạn</a>').includes('malformed_vi_syllable'), false, 'tag and URL');
assert.equal(codes('Hello', 'Chào https://x.example/ngưòi').includes('malformed_vi_syllable'), false, 'URL');
assert.equal(codes('Hello %s', 'Chào %s').includes('malformed_vi_syllable'), false, 'format token');
assert.equal(codes('Hello', 'Chào [hàt]').includes('malformed_vi_syllable'), false, 'bracket token');
assert.equal(codes('Hello', 'Chào hàt').includes('malformed_vi_syllable'), true, 'same word outside protected syntax is flagged');
assert.deepEqual(findMalformedVietnameseSyllables('Sim Bob đang vui cùng Chloe và Mortimer', ''), [], 'English names');
assert.deepEqual(findMalformedVietnameseSyllables('NGƯÒI HÀT', ''), [], 'all caps is an acronym');
assert.deepEqual(findMalformedVietnameseSyllables(`${ETH}ường Smørrebrød Sæl`, ''), [], 'letters outside the Vietnamese alphabet are left to other checks');
assert.deepEqual(findMalformedVietnameseSyllables('hàt', 'Say hàt'), [], 'word present in the source');
assert.deepEqual(findMalformedVietnameseSyllables('Hàt', 'say hàt'), [], 'source match ignores case');
assert.equal(codes('Use ngưòi', 'Dùng ngưòi').includes('malformed_vi_syllable'), false, 'source word is skipped by lint');
assert.equal(codes('Hello', 'Chào ngưòi'.normalize('NFD')).includes('malformed_vi_syllable'), true, 'decomposed text is still checked');
assert.equal(codes('Hello', 'Chào người'.normalize('NFD')).includes('malformed_vi_syllable'), false, 'valid decomposed text');

// Tone mark placement: old style on the second vowel of an open oa, oe, uy syllable becomes the new style.
const nfc = (text: string) => text.normalize('NFC');
const toneFix = (target: string) => fixFor('Hello', nfc(target), 'tone_mark_placement');
assert.equal(toneFix('hoà'), nfc('hòa'));
assert.equal(toneFix('Khoẻ mạnh'), nfc('Khỏe mạnh'));
assert.equal(toneFix('thuỷ'), nfc('thủy'));
assert.equal(toneFix('HOÀ'), nfc('HÒA'));
assert.equal(toneFix('Hoà'), nfc('Hòa'));
assert.equal(toneFix('tuỳ chọn'), nfc('tùy chọn'));
assert.equal(toneFix('hoạ hoá hoả hoã tuý tuỷ tuỹ tuỵ xoè xoé xoẻ xoẽ xoẹ'), nfc('họa hóa hỏa hõa túy tủy tũy tụy xòe xóe xỏe xõe xọe'));
assert.equal(toneFix('hoà và khoẻ, thuỷ và tuỳ'), nfc('hòa và khỏe, thủy và tùy'), 'several occurrences');
assert.equal(toneFix('Chào {0.SimFirstName} hoà'), nfc('Chào {0.SimFirstName} hòa'));
for (const ok of ['hoàn', 'hoạt', 'khoắn', 'thuyền', 'tuyết', 'quyển', 'hoằng', 'quý', 'quỳ', 'quỷ', 'quỹ', 'quỵ', 'Quý', 'hòa', 'khỏe', 'thủy', 'tùy', 'huỳnh', 'khuỷu', 'Xin chào']) {
  assert.equal(codes('Hello', nfc(ok)).includes('tone_mark_placement'), false, `not flagged: ${ok}`);
}
assert.equal(codes('Hello', nfc('Chào {0.hoà}')).includes('tone_mark_placement'), false, 'placeholder');
assert.equal(codes('Hello', nfc('Chào <a href="https://x.example/hoà">bạn</a>')).includes('tone_mark_placement'), false, 'tag and URL');
assert.equal(codes('Hello %s', nfc('Chào %s')).includes('tone_mark_placement'), false, 'format token');
assert.equal(codes('Hello', nfc('Chào [hoà]')).includes('tone_mark_placement'), false, 'bracket token');
assert.equal(codes('Hello', nfc('Chào [lời hoà giải]')).includes('tone_mark_placement'), true, 'a spaced bracket is text players read');
assert.equal(toneFix('hoà [hoà] {0.hoà}'), nfc('hòa [hoà] {0.hoà}'), 'only text outside protected syntax changes');
assert.equal(applyTranslationLintFixes('', nfc('thuỷ hoà')), nfc('thủy hòa'));
assert.equal(applyTranslationLintFixes('', nfc('thủy hòa')), nfc('thủy hòa'), 'idempotent');
assert.equal(applyTranslationLintFixes('', applyTranslationLintFixes('', nfc('Khoẻ HOÀ'))), nfc('Khỏe HÒA'));
assert.equal(applyTranslationLintFixes('', 'hoà'.normalize('NFD')), nfc('hòa'), 'decomposed text is normalised first');

console.log('translation lint tests passed');

// A lone "<" makes the game drop the rest of the string; tags and a "<" already in the source are fine.
assert.ok(codes('Earn a Bachelor Degree', 'Đạt bằng < Cử nhân >').includes('stray_angle_bracket'));
assert.ok(!codes('<b>Hot</b> tub', 'Bồn <b>nóng</b>').includes('stray_angle_bracket'));
assert.ok(!codes('Love <3', 'Yêu <3').includes('stray_angle_bracket'));
assert.ok(!codes('Use -> here', 'Dùng -> ở đây').includes('stray_angle_bracket'));

// The game prints the backslash of an escaped quote; a backslash already in the source is left alone.
assert.ok(codes('Ask "who is it?"', 'Hỏi \\"ai vậy?\\"').includes('escaped_quote'));
assert.equal(fixFor('Ask "who is it?"', 'Hỏi \\"ai vậy?\\"', 'escaped_quote'), 'Hỏi "ai vậy?"');
assert.equal(fixFor("It's", "Của \\'nó\\'", 'escaped_quote'), "Của 'nó'");
assert.equal(fixFor('Ask "x"', 'Hỏi \\\\"x"', 'escaped_quote'), 'Hỏi "x"', 'every backslash before the quote goes in one fix');
assert.equal(applyTranslationLintFixes('Line\\n"Hi"', 'Dòng\\n\\"Chào\\"'), 'Dòng\\n"Chào"', 'a literal \\n stays');
assert.ok(!codes('Ask "who is it?"', 'Hỏi "ai vậy?"').includes('escaped_quote'));
assert.ok(!codes('Path \\"x\\"', 'Đường dẫn \\"x\\"').includes('escaped_quote'));
assert.ok(!codes('Line one\\nLine two', 'Dòng một\\nDòng hai').includes('escaped_quote'));

// Long dashes cannot be typed by players: every em/en dash becomes the keyboard "-".
const EM = String.fromCharCode(0x2014);
const EN = String.fromCharCode(0x2013);
assert.equal(normalizeTypographicDashes(`em bé${EM}tự mình`), 'em bé - tự mình');
assert.equal(normalizeTypographicDashes(`lúc này ${EM} một`), 'lúc này - một');
assert.equal(normalizeTypographicDashes(`bẩn${EM} àhem`), 'bẩn - àhem');
assert.equal(normalizeTypographicDashes(`Đóng ${EN} ESC`), 'Đóng - ESC');
assert.equal(normalizeTypographicDashes(`1883${EN}1920 và 1991 ${EN} 1995`), '1883-1920 và 1991 - 1995');
assert.equal(normalizeTypographicDashes(`Đen${EN}Trắng`), 'Đen-Trắng');
assert.equal(normalizeTypographicDashes(`sử.\\n\\n${EM} Ai đó`), 'sử.\\n\\n- Ai đó');
assert.equal(normalizeTypographicDashes(`${EM}một tin`), '- một tin');
assert.equal(normalizeTypographicDashes(`Josh của tôi${EM}`), 'Josh của tôi -');
assert.equal(normalizeTypographicDashes(`${EM}${EM}${EM}${EN}\\n`), '----\\n');
assert.equal(normalizeTypographicDashes('a - b'), 'a - b');
assert.equal(normalizeTypographicDashes(`trung cổ nà${EM}${ELLIPSIS} ý tôi`), `trung cổ nà-${ELLIPSIS} ý tôi`);
assert.equal(fixFor(`Hi${EM}there`, `Chào${EM}bạn`, 'typographic_dash'), 'Chào - bạn');
assert.equal(fixFor('{0.String}—{1.String}', `{0.String}${EM}{1.String}`, 'typographic_dash'), '{0.String} - {1.String}');
assert.ok(!codes('Hi - there', 'Chào - bạn').includes('typographic_dash'));
assert.equal(fixFor('There is {2.String|enAn} here', 'Ở đây có {2.String|enAn}', 'english_token_modifier'), 'Ở đây có {2.String}');
assert.equal(fixFor('The {1.String|enHouseholdNamePlural}', 'Nhà {1.String|enHouseholdNamePlural}', 'english_token_modifier'), 'Nhà {1.String}');
assert.ok(!codes('There is {2.String|enAn} here', 'Ở đây có {2.String}').some((code) => code === 'english_token_modifier' || code === 'syntax_mismatch'));
assert.ok(!codes('{0.SimPronounSubjective|xxUpper} is here', '{0.SimPronounSubjective|xxUpper} ở đây').includes('english_token_modifier'));
assert.ok(!codes(`Hi ${EM} there`, 'Chào - bạn').includes('number_mismatch'));
assert.ok(!codes(`Born 1883${EN}1920`, 'Sinh 1883-1920').includes('number_mismatch'));
assert.equal(normalizeTypographicDashes(`Giảm ${EN}20%`), 'Giảm -20%');
assert.equal(normalizeTypographicDashes(`<b>${EM}Chào</b>`), '<b>- Chào</b>');
assert.equal(normalizeTypographicDashes(`Chào${EM}</b>`), 'Chào -</b>');
assert.equal(normalizeTypographicDashes(`nói${EM}"Chạy!"`), 'nói - "Chạy!"');
assert.equal(normalizeTypographicDashes(`nói${EM}" rồi`), 'nói-" rồi');
assert.equal(normalizeTypographicDashes(`{0.Number}${EN}{1.Number}`), '{0.Number}-{1.Number}');
