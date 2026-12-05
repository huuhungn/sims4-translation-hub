import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { SIMS_LOT_EXCLUDE_PATTERN, isValidExcludePattern, sourceHasTerm, targetHasTerm } from '../lib/glossary-matching';
import { glossaryMatchingFieldsSchema } from '../lib/glossary-status';
import { buildTranslationReviewAudit, getApprovalWarnings } from '../lib/translation-review-audit';

const lot = { excludePattern: SIMS_LOT_EXCLUDE_PATTERN };

// The migration backfills the same pattern the code seeds.
assert.ok(readFileSync('db/migrations/0034_glossary_matching_rules.sql', 'utf8').includes(SIMS_LOT_EXCLUDE_PATTERN));
assert.equal(SIMS_LOT_EXCLUDE_PATTERN, '\\ba\\s+lots?\\b|\\blots?\\s+of\\b');

// Exclude pattern: the English idiom is not the term, the parcel meaning is.
assert.equal(sourceHasTerm('Lot', 'Buy a lot of food', lot), false);
assert.equal(sourceHasTerm('Lot', 'That is a lot of clutter.', lot), false);
assert.equal(sourceHasTerm('Lot', 'There are lots of rewards.', lot), false);
assert.equal(sourceHasTerm('Lot', 'lots of fun', lot), false);
assert.equal(sourceHasTerm('Lot', 'We have A LOT OF fun', lot), false);
assert.equal(sourceHasTerm('Lot', 'Lot Type', lot), true);
assert.equal(sourceHasTerm('Lot', 'No traits are assigned to this lot.', lot), true);
assert.equal(sourceHasTerm('Lot', 'Visit a lot of friends, then go to the Lot', lot), true);
assert.equal(sourceHasTerm('Lot', 'Lot Type', {}), true);
assert.equal(sourceHasTerm('Lot', 'Buy a lot of food', {}), true);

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

// An invalid stored regex never throws and excludes nothing.
assert.equal(isValidExcludePattern('('), false);
assert.equal(isValidExcludePattern(SIMS_LOT_EXCLUDE_PATTERN), true);
// Catastrophic-backtracking shapes are rejected at write time.
assert.equal(isValidExcludePattern('(a+)+$'), false);
assert.equal(isValidExcludePattern(String.raw`(\w*)*x`), false);
assert.equal(isValidExcludePattern(String.raw`(lot)\s+\1`), false);
assert.equal(isValidExcludePattern(String.raw`\bkind\s+of\b`), true);
// A stored pattern only runs when the term is present.
assert.equal(sourceHasTerm('Lot', 'Nothing here', { excludePattern: '(a+)+$' }), false);
assert.doesNotThrow(() => sourceHasTerm('Lot', 'a lot of fun', { excludePattern: '(' }));
assert.equal(sourceHasTerm('Lot', 'a lot of fun', { excludePattern: '(' }), true);

// Request validation rejects bad patterns and oversized variant lists.
const bodySchema = z.object(glossaryMatchingFieldsSchema);
assert.equal(bodySchema.safeParse({ excludePattern: '(' }).success, false);
assert.equal(bodySchema.safeParse({ excludePattern: 'x'.repeat(201) }).success, false);
assert.equal(bodySchema.safeParse({ excludePattern: SIMS_LOT_EXCLUDE_PATTERN, caseSensitive: true }).success, true);
assert.equal(bodySchema.safeParse({ excludePattern: null }).success, true);
assert.equal(bodySchema.safeParse({ acceptVariants: Array.from({ length: 21 }, (_, i) => `v${i}`) }).success, false);
assert.equal(bodySchema.safeParse({ acceptVariants: ['ok', '   '] }).success, false);
assert.equal(bodySchema.safeParse({ acceptVariants: ['x'.repeat(201)] }).success, false);
assert.deepEqual(bodySchema.parse({ acceptVariants: ['  Dac Diem '] }).acceptVariants, ['Dac Diem']);

// Review audit: entry data drives matching, variants and ambiguity.
const lotEntry = { englishTerm: 'Lot', vietnameseTerm: 'Lo Dat', isLocked: true, excludePattern: SIMS_LOT_EXCLUDE_PATTERN };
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

console.log('glossary matching tests passed');
