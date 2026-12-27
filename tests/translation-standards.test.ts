import assert from 'node:assert/strict';
import rawStandards from '../data/translation-standards.json';
import { targetHasTerm } from '../lib/glossary-matching';
import { lintTranslation } from '../lib/translation-lint';
import { buildTranslationReviewAudit, getApprovalWarnings } from '../lib/translation-review-audit';
import { compileTranslationStandards, findStandardsIssues, packNameTerms, TRANSLATION_STANDARDS } from '../lib/translation-standards';

const codes = (source: string, target: string) => findStandardsIssues(source, target).map((finding) => finding.code);
const finding = (source: string, target: string, code: string) => findStandardsIssues(source, target).find((item) => item.code === code);
const throwsWith = (raw: unknown, pattern: RegExp) => assert.throws(() => compileTranslationStandards(raw), pattern);

// The shipped file is valid and expands keepEnglish groups and pack titles into terms.
const byEn = new Map(TRANSLATION_STANDARDS.terms.map((term) => [term.en, term]));
assert.ok(TRANSLATION_STANDARDS.terms.length > 400);
assert.equal(byEn.get('Willow Creek')?.category, 'world_name');
assert.equal(byEn.get('Mortimer Goth')?.category, 'sim_name');
assert.equal(byEn.get('The Sims 4 High School Years')?.category, 'pack_name');
assert.equal(byEn.get('Inventory')?.vi, 'Kho Đồ');

// Loader validation: every problem is reported, nothing is silently dropped.
const valid = { version: 1, terms: [], keepEnglish: {} };
assert.deepEqual(compileTranslationStandards(valid).terms, []);
throwsWith({ ...valid, version: 2 }, /version must be 1/);
throwsWith({ ...valid, terms: [{ en: 'Lot', vi: 'Lô Đất', lockd: true }] }, /unknown field lockd/);
throwsWith({ ...valid, terms: [{ en: 'Lot', vi: '' }] }, /vi must be a non-empty string/);
throwsWith({ ...valid, terms: [{ en: 'Lot', vi: 'Lô', forbidden: 'khu đất' }] }, /forbidden must be a list/);
throwsWith({ ...valid, terms: [{ en: 'Lot', vi: 'Lô Đất', acceptVariants: ['Lô'], forbidden: ['lô'] }] }, /both accepted and forbidden/);
throwsWith({ ...valid, terms: [{ en: 'Lot', vi: 'Lô Đất', forbidden: ['lô'] }] }, /both accepted and forbidden/);
throwsWith({ ...valid, terms: [{ en: 'Lot', vi: 'Lô Đất', excludePattern: 'x'.repeat(300) }] }, /excludePattern/);
throwsWith({ ...valid, terms: [{ en: 'Mortimer Goth', vi: 'Mortimer Goth' }], keepEnglish: { sim_name: ['mortimer goth'] } }, /listed twice/);
throwsWith({ ...valid, keepEnglish: { sim_name: 'Mortimer Goth' } }, /keepEnglish.sim_name must be a list/);
throwsWith({ ...rawStandards, keepEnglish: { ...rawStandards.keepEnglish, extra: ['Willow Creek'] } }, /"Willow Creek" is listed twice/);

// Rules come from the data: a new entry is a new check, with no code change.
const custom = compileTranslationStandards({
  version: 1,
  terms: [{ en: 'Moodlet', vi: 'Cảm Xúc Tạm', forbidden: ['tâm trạng phụ'] }],
  keepEnglish: { world_name: ['Testville'] },
}, ['EP99 - Test Pack']);
assert.deepEqual(findStandardsIssues('A Moodlet', 'Một Moodlet', custom).map((item) => item.code), ['english_term_left']);
assert.deepEqual(findStandardsIssues('A Moodlet', 'Một tâm trạng phụ', custom).map((item) => item.code), ['forbidden_term']);
assert.deepEqual(findStandardsIssues('Visit Testville', 'Đến Thị Trấn Thử', custom).map((item) => item.code), ['proper_name_translated']);
assert.deepEqual(findStandardsIssues('Visit Testville', 'Đến Testville', custom), []);
assert.deepEqual(packNameTerms(['BASE_GAME - Base Game', 'SP12 - Toddler Stuff']).map((term) => term.en), ['The Sims 4 Toddler Stuff']);

// english_term_left: a translated term came back in English.
assert.deepEqual(codes('Open your Inventory', 'Mở kho đồ của bạn'), []);
assert.deepEqual(codes('Open your Inventory', 'Mở Inventory của bạn'), ['english_term_left']);
assert.deepEqual(finding('Open your Inventory', 'Mở Inventory của bạn', 'english_term_left')?.terms, ['Inventory']);
assert.match(finding('Open your Inventory', 'Mở Inventory của bạn', 'english_term_left')?.message ?? '', /"Inventory" \(use "Kho Đồ"\)/);
// The English idiom excluded by the term is not the term ("a lot of" is not a Lot).
assert.deepEqual(codes('Buy a lot of food', 'Mua a lot of đồ ăn'), []);
// Reaper, Grim Reaper and the Reaper career are "Thần Chết" (owner decision 2026-12-16, glossary 20 and 398).
assert.deepEqual(codes('Become a Reaper', 'Trở thành một Thần Chết'), []);
assert.deepEqual(codes('The Reaper Career', 'Sự Nghiệp Thần Chết'), []);
assert.deepEqual(codes('The Grim Reaper is here', 'Thần Chết ở đây'), []);
assert.deepEqual(codes('Play with a Grimtern', 'Chơi với một Thực Tập Sinh Thần Chết'), []);
assert.deepEqual(codes('The Grim Reaper is here', 'Grim Reaper ở đây'), ['english_term_left']);
assert.deepEqual(codes('Two Reapers arrive', 'Hai Reapers đến'), ['english_term_left']);
// The term stays case-sensitive, so lowercase placeholders such as "reaper_GEN01" are not flagged.
assert.deepEqual(codes('reaper_GEN01 outfit', 'reaper_GEN01 outfit'), []);
// The book series "Reapers Creepers" keeps its English title.
assert.deepEqual(codes('Reapers Creepers: Training Manual Installment', 'Reapers Creepers: Tập Hướng Dẫn Huấn Luyện'), []);
// The term mechanics below use the replaced Reaper rule as synthetic data, so they no longer depend on that decision.
const reaperRule = compileTranslationStandards({
  version: 1,
  terms: [
    { en: 'Reaper', vi: 'Grim Reaper', caseSensitive: true, acceptVariants: ['Reaper'], forbidden: ['thần chết'] },
    { en: 'Grim Reaper', vi: 'Grim Reaper' },
    { en: 'Grimtern', vi: 'Thực Tập Sinh Thần Chết', sourceVariants: ['Grimterns'] },
  ],
  keepEnglish: {},
});
const rc = (source: string, target: string) => findStandardsIssues(source, target, reaperRule).map((item) => item.code);
// English allowed by the standards does not count: the term's own spelling and kept-English names.
assert.deepEqual(rc("The Reaper's Rewards", 'Phần Thưởng Của Grim Reaper'), []);
// An accepted variant: a source with only "Reaper" accepts "Reaper" as well as "Grim Reaper", but a source with
// "Grim Reaper" still needs "Grim Reaper".
assert.deepEqual(rc('Become a Reaper', 'Trở thành một Reaper'), []);
assert.deepEqual(rc('The Reaper Career', 'Sự Nghiệp Reaper'), []);
assert.deepEqual(rc('The Grim Reaper is here', 'Reaper ở đây'), ['proper_name_translated']);
assert.deepEqual(rc('The Grim Reaper is here', 'Grim Reaper ở đây'), []);
assert.deepEqual(rc('Become a Reaper', 'Trở thành một Thần Chết'), ['forbidden_term']);
assert.deepEqual(codes('Thanatology Skill', 'Kỹ Năng Tử Học'), []);
assert.deepEqual(codes('Thanatology Skill', 'Kỹ Năng Tử Thần Học'), ['forbidden_term']);
assert.deepEqual(codes('Thanatology Skill', 'Kỹ Năng Thanatology'), ['english_term_left']);
assert.deepEqual(codes('Campground Sign Entrance', 'Biển Lối Vào Khu Cắm Trại'), []);
assert.deepEqual(codes('Insects are found and caught in campgrounds.', 'Côn trùng được tìm thấy và bắt trong các khu cắm trại.'), []);
assert.deepEqual(codes('Campground', 'Campground'), ['english_term_left']);
assert.deepEqual(codes('decoGP01_lightCampground_01', 'decoGP01_lightCampground_01'), []);
// A kept-English name only hides English the source also has: the short pack name "Toddler" does not hide a lone Toddler.
assert.deepEqual(codes('Your Toddler is sad', 'Toddler của bạn đang buồn'), ['english_term_left']);
assert.deepEqual(codes('Lead Artist - Toddler Stuff', 'Họa Sĩ Chính - Toddler Stuff'), []);
// Decomposed accents match like composed ones.
assert.deepEqual(codes('Feed the llamas', 'Cho lạc đà ăn'.normalize('NFD')), ['forbidden_term', 'proper_name_translated']);
assert.deepEqual(codes('Give your toddlers toys with The Sims 4 Toddler Stuff', 'Cho trẻ nhỏ đồ chơi với The Sims 4 Toddler Stuff'), []);

// forbidden_term: a spelling the standard replaced came back.
assert.deepEqual(codes('Open your Inventory', 'Mở hành trang của bạn'), ['forbidden_term']);
assert.match(finding('Club Perks', 'Phúc Lợi Câu Lạc Bộ', 'forbidden_term')?.message ?? '', /"phúc lợi" for "Perk" \(use "Đặc Quyền"\)/);
assert.deepEqual(codes('Club Perks', 'Đặc Quyền Câu Lạc Bộ'), []);
assert.deepEqual(codes('Feed the llamas', 'Cho lạc đà ăn'), ['forbidden_term', 'proper_name_translated']);
// Chocolate: hyphenated and joined spellings are replaced; the spaced standard passes in names and prose.
assert.deepEqual(codes('Chocolate Milk', 'Sữa Sô-cô-la'), ['forbidden_term']);
assert.deepEqual(codes('Chocolate Milk', 'Sữa Socola'), ['forbidden_term']);
assert.deepEqual(codes('Bring chocolates', 'Mang sôcôla'), ['forbidden_term']);
assert.deepEqual(codes('Learn To Make Chocolatey Treat', 'Học Cách Làm Bánh Ngọt Socola'), ['forbidden_term']);
assert.deepEqual(codes('Chocolate Milk', 'Sữa so co la'), ['forbidden_term']);
assert.match(finding('Chocolate Milk', 'Sữa Socola', 'forbidden_term')?.message ?? '', /"socola" for "Chocolate" \(use "Sô Cô La"\)/);
// A replaced spelling is only flagged when the source has the word: a Chocoberry name may say anything.
assert.deepEqual(codes('Chocoberry Muffin', 'Bánh Socola Việt Quất'), []);
assert.deepEqual(codes('Chocolate Milk', 'Sữa Sô Cô La'), []);
assert.deepEqual(codes('A cup of chocolate.', 'Một cốc sô cô la.'), []);
assert.deepEqual(codes('Chocolate Syrup', 'Siro Chocolate'), ['english_term_left']);
// Names that only contain the word stay English: #TeamChocolate and pain au chocolat.
assert.deepEqual(codes('#TeamVanilla or #TeamChocolate', '#TeamVanilla hoặc #TeamChocolate'), []);
assert.deepEqual(codes('a fresh pain au chocolat', 'một chiếc pain au chocolat mới ra lò'), []);
// Gemology: the skill is Ngọc Học; the old "Đá Quý Học" is flagged, gemstones stay "đá quý".
assert.deepEqual(codes('Gemology Skill', 'Kỹ Năng Đá Quý Học'), ['forbidden_term']);
assert.match(finding('Likes Gemology', 'Thích đá quý học', 'forbidden_term')?.message ?? '', /"đá quý học" for "Gemology" \(use "Ngọc Học"\)/);
assert.deepEqual(codes('Gemology Skill', 'Kỹ Năng Ngọc Học'), []);
assert.deepEqual(codes('for any budding gemologist', 'cho bất kỳ nhà đá quý học mới vào nghề'), ['forbidden_term']);
assert.deepEqual(codes('Cut Gemstone at a Gemology Table', 'Cắt Đá Quý tại Bàn Ngọc Học'), []);
// Flower Bunny and Night Wraith are translated since 2026-12-27; Social Bunny is a brand and stays English.
assert.deepEqual(codes('Fight the Flower Bunny', 'Đánh Thỏ Hoa'), []);
assert.deepEqual(codes('Fight the Flower Bunny', 'Đánh Flower Bunny'), ['english_term_left']);
assert.deepEqual(codes('FIGHT THE FLOWER BUNNY', 'ĐÁNH FLOWER BUNNY'), ['english_term_left']);
assert.deepEqual(codes('FIGHT THE FLOWER BUNNY', 'ĐÁNH THỎ HOA'), []);
assert.deepEqual(codes('Curse of the Night Wraith', 'Lời Nguyền Của U Linh Bóng Đêm'), []);
assert.deepEqual(codes('Curse of the Night Wraith', 'Lời Nguyền Của Night Wraith'), ['english_term_left']);
assert.deepEqual(codes('Social Bunny Friends', 'Bạn Social Bunny'), []);
// One finding per replaced spelling: the Grim Reaper entry does not repeat the Reaper one.
assert.deepEqual(findStandardsIssues('The Grim Reaper is here', 'Thần Chết ở đây', reaperRule).find((item) => item.code === 'forbidden_term')?.terms, ['Reaper']);
// A replaced spelling inside another source term's standard spelling is that term's wording: "Thực Tập Sinh Thần Chết"
// for "Grimtern" is not the forbidden "thần chết" for "Reaper".
assert.deepEqual(rc('Play with a Grimtern', 'Chơi với một Thực Tập Sinh Thần Chết'), []);
assert.deepEqual(rc('A Grimtern meets the Reaper', 'Một Thực Tập Sinh Thần Chết gặp Grim Reaper'), []);
assert.deepEqual(rc('Ask the Grimterns about the Reaper', 'Hỏi các Thực Tập Sinh Thần Chết về Grim Reaper'), []);
// ...but a lone "Thần Chết" next to it is still flagged, and so is the wording when the source has no Grimtern.
assert.deepEqual(rc('A Grimtern meets the Reaper', 'Một Thực Tập Sinh Thần Chết gặp Thần Chết'), ['forbidden_term']);
assert.deepEqual(rc('An intern meets the Reaper', 'Một Thực Tập Sinh Thần Chết gặp Grim Reaper'), ['forbidden_term']);
assert.deepEqual(codes('Meet the Grimtern', 'Gặp Grimtern'), ['english_term_left']);
// Only when the source has the term: "khu đất" is fine for other words.
assert.deepEqual(codes('Wide field', 'Khu đất rộng'), []);

// proper_name_translated: Sim, household, world, place and pack names stay in English.
assert.deepEqual(codes('Visit Willow Creek', 'Đến Willow Creek'), []);
assert.deepEqual(codes('Visit Willow Creek', 'Đến Lạch Liễu'), ['proper_name_translated']);
assert.deepEqual(codes('Mortimer Goth is here', 'Mortimer Goth ở đây'), []);
assert.deepEqual(codes('Mortimer Goth is here', 'Mortimer nhà Goth ở đây'), ['proper_name_translated']);
assert.deepEqual(codes('Feed the llamas', 'Cho Llama ăn'), []);
assert.deepEqual(codes('Ask the Sims', 'Hỏi các Sim'), []);
assert.deepEqual(codes('Requires The Sims™ 4 Pastel Pop Kit', 'Cần Bộ Kit The Sims™ 4 Pastel Pop'), []);
assert.deepEqual(codes('Requires The Sims 4 Snowy Escape', 'Cần gói Chốn Tuyết'), ['proper_name_translated']);
// Names are case-sensitive: lowercase words are not the name.
assert.deepEqual(codes('a willow creek bed', 'lòng suối liễu'), []);
// ...in the target too: a lowercased name is not the kept name, and a lowercased accepted variant is not the variant.
assert.deepEqual(codes('Visit Willow Creek', 'Đến willow creek'), ['proper_name_translated']);
assert.deepEqual(codes('Take a Photo of Two Sims', 'Chụp ảnh hai sim'), ['proper_name_translated']);
assert.deepEqual(codes('Take a Photo of Two Sims', 'Chụp ảnh hai Sim'), []);
// All caps still counts as the kept name (an upper-case heading); mixed or lower case does not.
assert.deepEqual(codes('Visit Willow Creek', 'ĐẾN WILLOW CREEK'), []);
assert.deepEqual(codes('Visit Willow Creek', '<b>WILLOW CREEK</b> đang chờ'), []);
assert.deepEqual(codes('Ask the Sims', 'HỎI CÁC SIM'), []);
assert.deepEqual(codes('Visit Willow Creek', 'Đến Willow creek'), ['proper_name_translated']);
assert.deepEqual(codes('Visit Willow Creek', 'ĐẾN LẠCH LIỄU'), ['proper_name_translated']);
// A term without caseSensitive still matches in any case.
assert.deepEqual(codes('Feed the llamas', 'Cho LLAMA ăn'), []);
// A replaced spelling is wrong in any case, even for a case-sensitive term ("Reaper").
assert.deepEqual(rc('The Reaper is here', 'Thần Chết ở đây'), ['forbidden_term']);
assert.equal(targetHasTerm('Đến willow creek', 'Willow Creek'), true);
assert.equal(targetHasTerm('Đến willow creek', 'Willow Creek', [], true), false);
assert.equal(targetHasTerm('Hai sim', 'Sims', ['Sim'], true), false);
assert.equal(targetHasTerm('Hai Sim', 'Sims', ['Sim'], true), true);

// Realm of Magic spell names stay in English as names and labels (owner decisions, review rounds 9 and 10).
const spellNames = [...TRANSLATION_STANDARDS.terms.filter((term) => term.category === 'spell_name').map((term) => term.en), 'Delicioso'];
assert.equal(spellNames.length, 23);
assert.deepEqual(codes('Burgliate', 'Burgliate'), []);
assert.deepEqual(codes('Burgliate', 'Trộm'), ['proper_name_translated']);
assert.deepEqual(codes('Tome of Burgliate', 'Sách Thuật Burgliate'), []);
assert.deepEqual(codes('(From Burgliate Spell)', '(Từ Phép Burgliate)'), []);
assert.deepEqual(codes('(From Burgliate Spell)', '(Từ Phép Trộm)'), ['proper_name_translated']);
assert.deepEqual(codes('Always Transportalate', 'Luôn Transportalate'), []);
assert.deepEqual(codes('Always Transportalate', 'Luôn Dịch Chuyển Tức Thời'), ['proper_name_translated']);
assert.deepEqual(codes('Delicioso', 'Ngon Lành'), ['proper_name_translated']);
assert.deepEqual(codes('Grand Delicioso', 'Grand Delicioso'), []);
// The spell used as a verb keeps its Vietnamese meaning: inflected forms are not the name.
assert.deepEqual(codes('{0.SimFirstName} successfully Burgliated an object.', '{0.SimFirstName} đã trộm vật phẩm thành công.'), []);
assert.deepEqual(codes('Nothing is more thrilling than Burgliating objects from others.', 'Không gì hồi hộp hơn việc trộm đồ của người khác.'), []);
assert.deepEqual(codes('Recently Burgliated an Object', 'Vừa trộm một Vật Phẩm'), []);
// The Spanish exclamation in a food description is not the spell; only that exact sentence is excluded.
assert.deepEqual(codes('Served with a side of salad. Delicioso!', 'Ăn kèm salad. Tuyệt hảo!'), []);
assert.deepEqual(codes('Cast Delicioso!', 'Thi Triển Ngon Lành!'), ['proper_name_translated']);
assert.deepEqual(codes('Cast Delicioso!', 'Thi Triển Delicioso!'), []);
// "Infatuate" is also an English verb: only the exact capitalized name counts, not "infatuated" or "Infatuated".
assert.deepEqual(codes('Infatuated with {0.SimFirstName}', 'Say mê {0.SimFirstName}'), []);
assert.deepEqual(codes('Infatuate', 'Gây Say Mê'), ['proper_name_translated']);

// Wired into lintTranslation, with protected syntax blanked: {0.SimFirstName} is not the word "Sim".
assert.deepEqual(lintTranslation('{0.SimFirstName} went out', '{0.SimFirstName} đã ra ngoài').filter((issue) => issue.terms), []);
assert.ok(lintTranslation('Open your Inventory', 'Mở hành trang của bạn').some((issue) => issue.code === 'forbidden_term'));

// The approval list does not repeat a kept-English name the glossary audit already reports missing.
const glossaryEntries = [{ englishTerm: 'Willow Creek', vietnameseTerm: 'Willow Creek', isLocked: true }];
const audit = buildTranslationReviewAudit({ sourceText: 'Visit Willow Creek', targetText: 'Đến Lạch Liễu', glossaryEntries });
assert.ok(audit.lint.some((issue) => issue.code === 'proper_name_translated'));
assert.deepEqual(getApprovalWarnings(audit), ['Locked glossary term missing: Willow Creek -> Willow Creek']);
const withoutGlossary = buildTranslationReviewAudit({ sourceText: 'Visit Willow Creek', targetText: 'Đến Lạch Liễu' });
assert.deepEqual(getApprovalWarnings(withoutGlossary), ['Name should stay in English: "Willow Creek".']);

// English left for a term the glossary audit already reports is not repeated either.
const inventoryAudit = buildTranslationReviewAudit({
  sourceText: 'Open your Inventory',
  targetText: 'Mở Inventory',
  glossaryEntries: [{ englishTerm: 'Inventory', vietnameseTerm: 'Kho Đồ', isLocked: true }],
});
assert.ok(inventoryAudit.lint.some((issue) => issue.code === 'english_term_left'));
assert.deepEqual(getApprovalWarnings(inventoryAudit), ['Locked glossary term missing: Inventory -> Kho Đồ']);
// Partial overlap: only the names the glossary audit does not list stay in the lint message.
const twoNames = buildTranslationReviewAudit({ sourceText: 'Willow Creek or Oasis Springs', targetText: 'Lạch Liễu hoặc Suối Ốc Đảo', glossaryEntries });
assert.deepEqual(getApprovalWarnings(twoNames), [
  'Locked glossary term missing: Willow Creek -> Willow Creek',
  'Name should stay in English: "Oasis Springs".',
]);

console.log('translation standards tests passed');
