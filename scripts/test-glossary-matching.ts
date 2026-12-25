import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readModuleSource } from '../tests/_lib/module-source';
import { z } from 'zod';
import {
  SIMS_LOT_EXCLUDE_PATTERN,
  findSourceTermRanges,
  findTargetTermRanges,
  formatAcceptedVariants,
  isValidExcludePhrases,
  sourceHasTerm,
  targetHasTerm,
} from '../lib/glossary-matching';
import { glossaryMatchingFieldsSchema } from '../lib/glossary-status';
import { buildTranslationReviewAudit, getApprovalWarnings } from '../lib/translation-review-audit';

const lot = { excludePattern: SIMS_LOT_EXCLUDE_PATTERN };
const lotWithPlural = { ...lot, sourceVariants: ['Lots'] };

// The migration backfills the same phrases the code seeds.
assert.equal(SIMS_LOT_EXCLUDE_PATTERN, 'a lot|a lots|lot of|lots of');
assert.ok(readFileSync('db/migrations/0035_glossary_source_variants.sql', 'utf8').includes(`'${SIMS_LOT_EXCLUDE_PATTERN}'`));

// Exclude phrases: the English idiom is not the term, the parcel meaning is.
assert.equal(sourceHasTerm('Lot', 'Buy a lot of food', lot), false);
assert.equal(sourceHasTerm('Lot', 'That is a lot of clutter.', lot), false);
assert.equal(sourceHasTerm('Lot', 'There are lots of rewards.', lotWithPlural), false);
assert.equal(sourceHasTerm('Lot', 'lots of fun', lotWithPlural), false);
assert.equal(sourceHasTerm('Lot', 'We have A LOT   OF fun', lot), false);
assert.equal(sourceHasTerm('Lot', 'Lot Type', lot), true);
assert.equal(sourceHasTerm('Lot', 'No traits are assigned to this lot.', lot), true);
assert.equal(sourceHasTerm('Lot', 'Visit a lot of friends, then go to the Lot', lot), true);
assert.equal(sourceHasTerm('Lot', 'a lot a lot Lot', lot), true);
assert.equal(sourceHasTerm('Lot', 'Lot Type', {}), true);
assert.equal(sourceHasTerm('Lot', 'Buy a lot of food', {}), true);

// Source variants count as the term; exclusions apply to them too.
assert.equal(sourceHasTerm('Lot', 'Residential Lots', lot), false);
assert.equal(sourceHasTerm('Lot', 'Residential Lots', lotWithPlural), true);
assert.equal(sourceHasTerm('Lot', 'Buy lots of food', lotWithPlural), false);
assert.equal(sourceHasTerm('Lot', 'Buy a lot', lotWithPlural), false);
assert.equal(sourceHasTerm('Lot', 'Buy a lot of food and visit Lots', lotWithPlural), true);

// Plain matching keeps whole-word semantics.
assert.equal(sourceHasTerm('Trait', 'Portrait reference image'), false);
assert.equal(sourceHasTerm('Trait', 'Trait reference label'), true);
assert.equal(sourceHasTerm('Build/Buy', 'Open Build/Buy mode'), true);
assert.equal(sourceHasTerm('', 'anything'), false);

// Case sensitivity applies to the English term in the source only.
assert.equal(sourceHasTerm('Lot', 'this lot is big'), true);
assert.equal(sourceHasTerm('Lot', 'this lot is big', { caseSensitive: true }), false);
assert.equal(sourceHasTerm('Lot', 'Lot Type', { caseSensitive: true }), true);
assert.equal(targetHasTerm('mot lo dat lon', 'Lo Dat'), true);

// Accepted variants satisfy target presence.
assert.equal(targetHasTerm('Chon dac diem', 'Đặc Điểm'), false);
assert.equal(targetHasTerm('Chon dac diem', 'Đặc Điểm', ['Dac Diem']), true);
assert.equal(targetHasTerm('Chọn đặc điểm của Sim', 'Đặc Điểm', ['đặc điểm']), true);
assert.equal(targetHasTerm('Chon dac diem', 'Đặc Điểm', ['  ', 'Dac Diem']), true);
assert.equal(targetHasTerm('', 'Đặc Điểm', ['Dac Diem']), false);

// Stored values are only ever literal phrases: regex syntax is never compiled, so it cannot backtrack.
const hostileSource = `Lot ${'a'.repeat(5000)}!`;
for (const hostile of ['(a|aa)+$', '(a+)+$', String.raw`(\w*)*x`, '(', '[', String.raw`(lot)\s+\1`]) {
  const started = performance.now();
  assert.equal(sourceHasTerm('Lot', hostileSource, { excludePattern: hostile }), true);
  assert.ok(performance.now() - started < 50, `exclude phrases ${hostile} must match quickly`);
}
assert.equal(sourceHasTerm('Lot', 'Lot (a|aa)+$', { excludePattern: '(a|aa)+$' }), true);
assert.equal(sourceHasTerm('Lot', '(a)+', { excludePattern: '(a)+' }), false);
assert.doesNotThrow(() => sourceHasTerm('Lot', 'a lot of fun', { excludePattern: '(' }));

// Phrase list limits.
assert.equal(isValidExcludePhrases(SIMS_LOT_EXCLUDE_PATTERN), true);
assert.equal(isValidExcludePhrases(''), true);
assert.equal(isValidExcludePhrases('a lot||lots of'), false);
assert.equal(isValidExcludePhrases('a lot|'), false);
assert.equal(isValidExcludePhrases('x'.repeat(61)), false);
assert.equal(isValidExcludePhrases(Array.from({ length: 21 }, (_, i) => `p${i}`).join('|')), false);
assert.equal(isValidExcludePhrases('x'.repeat(201)), false);

// Request validation rejects bad phrase lists and oversized variant lists.
const bodySchema = z.object(glossaryMatchingFieldsSchema);
assert.equal(bodySchema.safeParse({ excludePattern: 'a lot||lots of' }).success, false);
assert.equal(bodySchema.safeParse({ excludePattern: 'x'.repeat(201) }).success, false);
assert.equal(bodySchema.safeParse({ excludePattern: SIMS_LOT_EXCLUDE_PATTERN, caseSensitive: true }).success, true);
assert.equal(bodySchema.safeParse({ excludePattern: null }).success, true);
for (const field of ['acceptVariants', 'sourceVariants'] as const) {
  assert.equal(bodySchema.safeParse({ [field]: Array.from({ length: 21 }, (_, i) => `v${i}`) }).success, false);
  assert.equal(bodySchema.safeParse({ [field]: ['ok', '   '] }).success, false);
  assert.equal(bodySchema.safeParse({ [field]: ['x'.repeat(201)] }).success, false);
  assert.deepEqual(bodySchema.parse({ [field]: ['  Lots '] })[field], ['Lots']);
}

// Review audit: entry data drives matching, variants and ambiguity.
const lotEntry = {
  englishTerm: 'Lot',
  vietnameseTerm: 'Lô Đất',
  isLocked: true,
  excludePattern: SIMS_LOT_EXCLUDE_PATTERN,
  sourceVariants: ['Lots'],
};
const idiom = buildTranslationReviewAudit({
  sourceText: 'Buy a lot of food',
  targetText: 'Mua nhieu thuc an',
  glossaryEntries: [lotEntry],
});
assert.deepEqual(idiom.glossaryAudit.lockedMissing, []);
const parcel = buildTranslationReviewAudit({
  sourceText: 'Save this lot',
  targetText: 'Luu khu nay',
  glossaryEntries: [lotEntry],
});
assert.equal(parcel.glossaryAudit.lockedMissing.length, 1);
assert.deepEqual(parcel.reviewBlockers, ['locked_glossary_missing:Lot']);
const plural = buildTranslationReviewAudit({
  sourceText: 'Residential Lots',
  targetText: 'Khu dan cu',
  glossaryEntries: [lotEntry],
});
assert.equal(plural.glossaryAudit.lockedMissing.length, 1);
assert.deepEqual(plural.reviewBlockers, ['locked_glossary_missing:Lot']);
const pluralPresent = buildTranslationReviewAudit({
  sourceText: 'Residential Lots',
  targetText: 'Các Lô Đất dân cư',
  glossaryEntries: [lotEntry],
});
assert.deepEqual(pluralPresent.glossaryAudit.lockedMissing, []);

const trait = { englishTerm: 'Trait', vietnameseTerm: 'Đặc Điểm', isLocked: true };
const variantAudit = buildTranslationReviewAudit({
  sourceText: 'Pick a Trait',
  targetText: 'Chon dac diem',
  glossaryEntries: [{ ...trait, acceptVariants: ['Dac Diem'] }],
});
assert.deepEqual(variantAudit.glossaryAudit.lockedMissing, []);
assert.equal(variantAudit.glossaryAudit.lockedMatched.length, 1);

const ambiguousAudit = buildTranslationReviewAudit({
  sourceText: 'Pick a Trait',
  targetText: 'Chon mot muc',
  glossaryEntries: [{ ...trait, ambiguous: true }],
});
assert.deepEqual(ambiguousAudit.glossaryAudit.lockedMissing, []);
assert.equal(ambiguousAudit.glossaryAudit.referenceMatched.length, 1);
assert.deepEqual(ambiguousAudit.reviewBlockers, []);
assert.deepEqual(getApprovalWarnings(ambiguousAudit), []);

const unambiguousAudit = buildTranslationReviewAudit({
  sourceText: 'Pick a Trait',
  targetText: 'Chon mot muc',
  glossaryEntries: [trait],
});
assert.equal(unambiguousAudit.glossaryAudit.lockedMissing.length, 1);

// Prompt retrieval has no pure filter (it is a SQL condition), so check the source keeps ambiguous rows out of it.
const glossaryService = readModuleSource('services/glossary.service.ts');
assert.match(glossaryService, /includeReference \? undefined : and\(eq\(glossary\.isLocked, true\), eq\(glossary\.ambiguous, false\)\)/);
assert.match(readModuleSource('services/rag-retrieval.service.ts'), /eq\(glossary\.ambiguous, false\)/);

// Overlapping exclusion phrases blank their union in any order.
for (const excludePattern of ['a lot|a lot of lots', 'a lot of lots|a lot']) {
  assert.equal(sourceHasTerm('Lot', 'Buy a lot of lots', { sourceVariants: ['Lots'], excludePattern }), false);
}
// Astral characters before an exclusion do not shift the blanked span.
assert.equal(sourceHasTerm('Lot', '\u{1F3E0} a lot', { excludePattern: SIMS_LOT_EXCLUDE_PATTERN }), false);
assert.equal(sourceHasTerm('Lot', '\u{1F3E0} a lot near the Lot', { excludePattern: SIMS_LOT_EXCLUDE_PATTERN }), true);

// Prompt guidance names accepted target variants.
assert.equal(formatAcceptedVariants(['Đặc Tính', ' ', 'đặc điểm']), ' (also accepted: Đặc Tính, đặc điểm)');
assert.equal(formatAcceptedVariants([]), '');

// Highlight ranges follow the same rules: exclusions, source variants, case, whole words.
const spans = (text: string, term: string, rule = {}) =>
  findSourceTermRanges(text, term, rule).map(({ start, end }) => text.slice(start, end));
assert.deepEqual(spans('Buy a lot of food, then visit the Lot', 'Lot', lotWithPlural), ['Lot']);
assert.deepEqual(spans('Residential Lots and one lot', 'Lot', lotWithPlural), ['Lots', 'lot']);
assert.deepEqual(spans('Residential Lots', 'Lot', lot), []);
assert.deepEqual(spans('Lot and lot', 'Lot', { caseSensitive: true }), ['Lot']);
assert.deepEqual(spans('Lot and lot', 'Lot'), ['Lot', 'lot']);
assert.deepEqual(spans('Portrait of a Trait', 'Trait'), ['Trait']);
assert.deepEqual(spans('Open Build/Buy mode', 'Build/Buy'), ['Build/Buy']);
assert.deepEqual(spans('a lot a lot Lot', 'Lot', lot), ['Lot']);
assert.deepEqual(spans('\u{1F3E0} a lot near the Lot', 'Lot', lot), ['Lot']);
assert.deepEqual(findSourceTermRanges('', 'Lot'), []);
assert.deepEqual(findSourceTermRanges('Lot', '  '), []);
// Whenever the matcher says the term is present, there is something to highlight, and vice versa.
const cases: Array<[string, string, Parameters<typeof sourceHasTerm>[2]]> = [
  ['Lot', 'Buy a lot of food', lot],
  ['Lot', 'There are lots of rewards.', lotWithPlural],
  ['Lot', 'Visit a lot of friends, then go to the Lot', lot],
  ['Lot', 'Residential Lots', lotWithPlural],
  ['Lot', 'Residential Lots', lot],
  ['Lot', 'this lot is big', { caseSensitive: true }],
  ['Lot', 'Buy a lot of lots', { sourceVariants: ['Lots'], excludePattern: 'a lot of lots|a lot' }],
  ['Trait', 'Portrait reference image', {}],
  ['Build/Buy', 'Open Build/Buy mode', {}],
];
for (const [term, text, rule] of cases) {
  assert.equal(findSourceTermRanges(text, term, rule).length > 0, sourceHasTerm(term, text, rule), `${term} in ${text}`);
}

// Target highlighting covers accepted variants, prefers the longer spelling and stays whole-word.
const targetSpans = (text: string, term: string, variants: string[] | null = []) =>
  findTargetTermRanges(text, term, variants).map(({ start, end }) => text.slice(start, end));
assert.deepEqual(targetSpans('Mua Lô Đất rồi xây trên lô này', 'Lô Đất', ['Lô']), ['Lô Đất', 'lô']);
assert.deepEqual(targetSpans('Mua Lô Đất rồi xây trên lô này', 'Lô Đất'), ['Lô Đất']);
assert.deepEqual(targetSpans('Mua Lô Đất', 'Lô', ['Lô Đất']), ['Lô Đất']);
assert.deepEqual(targetSpans('Lốc xoáy', 'Lô Đất', ['Lô']), []);
assert.deepEqual(targetSpans('Mua lô', 'Lô Đất', null), []);
assert.deepEqual(findTargetTermRanges('', 'Lô Đất', ['Lô']), []);
// Another entry's highlight blocks the long variant, so the shorter spelling still gets a highlight.
const blockedText = 'Hộ Gia Đình mới';
const blockedBy = findTargetTermRanges(blockedText, 'Gia Đình');
assert.deepEqual(
  findTargetTermRanges(blockedText, 'Hộ', ['Hộ Gia Đình'], blockedBy).map(({ start, end }) => blockedText.slice(start, end)),
  ['Hộ']
);
assert.deepEqual(
  findSourceTermRanges('Residential Lots', 'Lot', { sourceVariants: ['Residential Lots', 'Lots'] }, [{ start: 0, end: 11 }]).map(
    ({ start, end }) => 'Residential Lots'.slice(start, end)
  ),
  ['Lots']
);
const targetCases: Array<[string, string, string[]]> = [
  ['Lô Đất', 'Mua lô này', ['Lô']],
  ['Lô Đất', 'Mua lô này', []],
  ['Lô Đất', 'Lốc xoáy', ['Lô']],
  ['Đặc Điểm', 'Chọn đặc điểm mới', ['Tính Cách']],
  ['Đặc Điểm', 'Chọn tính cách mới', ['Tính Cách']],
];
for (const [term, text, variants] of targetCases) {
  assert.equal(findTargetTermRanges(text, term, variants).length > 0, targetHasTerm(text, term, variants), `${term} in ${text}`);
}

// A literal "\n" line break (backslash + n) in Sims strings ends the previous word.
assert.equal(targetHasTerm(String.raw`Tuyệt vời!\n\nSims giờ đây`, 'Sims'), true);
assert.equal(targetHasTerm(String.raw`Dòng một\nLô đất của bạn`, 'Lô Đất'), true);
assert.equal(targetHasTerm('nSims giờ đây', 'Sims'), false);
assert.equal(targetHasTerm(String.raw`Một\nSimsy`, 'Sims'), false);
assert.equal(sourceHasTerm('Lot', String.raw`Title\nLot traits`, lot), true);
assert.equal(sourceHasTerm('Lot', String.raw`Wow\na lot of fun`, lot), false);
assert.deepEqual(targetSpans(String.raw`Một\nLô đất`, 'Lô Đất', ['Lô']), ['Lô đất']);
assert.equal(sourceHasTerm('Lot', String.raw`A\r\nLot`, { caseSensitive: true }), true);
assert.deepEqual(
  findSourceTermRanges(String.raw`Wow\na lot of fun\nLot traits`, 'Lot', lot).map(({ start, end }) => [start, end]),
  [[19, 22]]
);

// A whole-table scan repeats each term for every row: its pattern is compiled once, and a repeated call answers the same.
const NativeRegExp = globalThis.RegExp;
let compiled = 0;
globalThis.RegExp = new Proxy(NativeRegExp, {
  construct(target, args) {
    compiled += 1;
    return Reflect.construct(target, args);
  },
});
try {
  for (let row = 0; row < 50; row += 1) {
    assert.equal(targetHasTerm('Mua lô cache này', 'Lô Cache'), true);
    assert.equal(targetHasTerm('Mua lô cache này', 'Lô Cache', [], true), false);
  }
} finally {
  globalThis.RegExp = NativeRegExp;
}
assert.equal(compiled, 2, 'one pattern per term and case rule');

console.log('glossary matching tests passed');
