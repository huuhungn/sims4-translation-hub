import assert from 'node:assert/strict';
import { activeLintDismissalCodes, lintDismissalHash } from '../lib/lint-dismissal';
import { lintTranslation } from '../lib/translation-lint';
import { buildTranslationReviewAudit, getApprovalWarnings } from '../lib/translation-review-audit';

const source = 'The door is open.';
const target = 'Cánh cửa  đang mở.';
assert.ok(lintTranslation(source, target).some((issue) => issue.code === 'double_space'), 'fixture must trigger double_space');

// The hash depends on both texts and on where the boundary between them falls.
assert.equal(lintDismissalHash(source, target), lintDismissalHash(source, target));
assert.notEqual(lintDismissalHash(source, target), lintDismissalHash(source, `${target} `));
assert.notEqual(lintDismissalHash(source, target), lintDismissalHash(`${source} `, target));
assert.notEqual(lintDismissalHash('ab', 'c'), lintDismissalHash('a', 'bc'));

// A dismissal holds only while both texts are unchanged: editing either side revives the warning.
const rows = [
  { code: 'double_space', textHash: lintDismissalHash(source, target) },
  { code: 'end_punctuation', textHash: lintDismissalHash(source, 'Bản dịch cũ') },
];
assert.deepEqual(activeLintDismissalCodes(rows, source, target), ['double_space']);
assert.deepEqual(activeLintDismissalCodes(rows, source, 'Cánh cửa đang mở.'), []);
assert.deepEqual(activeLintDismissalCodes(rows, 'The door is shut.', target), []);

// A dismissed code leaves `lint` (and the approval warnings) and is kept in `lintDismissed` so it can be undone.
const shown = buildTranslationReviewAudit({ sourceText: source, targetText: target });
const hidden = buildTranslationReviewAudit({ sourceText: source, targetText: target, dismissedLintCodes: ['double_space'] });
assert.ok(shown.lint.some((issue) => issue.code === 'double_space'));
assert.equal(shown.lintDismissed.length, 0);
assert.ok(!hidden.lint.some((issue) => issue.code === 'double_space'));
assert.deepEqual(hidden.lintDismissed.map((issue) => issue.code), ['double_space']);
assert.equal(hidden.lint.length, shown.lint.length - 1, 'only the dismissed code is removed');
assert.ok(getApprovalWarnings(shown).length > getApprovalWarnings(hidden).length);

// Codes that are not in the text's lint are ignored, and no dismissal hides encoding damage (a review blocker).
const none = buildTranslationReviewAudit({ sourceText: source, targetText: target, dismissedLintCodes: ['not_nfc'] });
assert.deepEqual(none.lint, shown.lint);
assert.equal(none.lintDismissed.length, 0);
const damaged = buildTranslationReviewAudit({
  sourceText: source,
  targetText: 'Cánh cửa \uFFFD mở.',
  dismissedLintCodes: ['encoding_damage'],
});
assert.ok(damaged.lint.some((issue) => issue.code === 'encoding_damage'));
assert.ok(damaged.reviewBlockers.includes('encoding_damage'));

console.log('Lint dismissal tests passed.');
