import assert from 'node:assert/strict';
import { describeSyntaxMismatch, lintTranslation } from '../lib/translation-lint';
import { buildTranslationReviewAudit, getApprovalWarnings } from '../lib/translation-review-audit';

const syntaxIssue = (source: string, target: string) => lintTranslation(source, target).find((issue) => issue.code === 'syntax_mismatch');

// Pass: every kind of protected syntax kept, in any order the review audit accepts.
assert.equal(syntaxIssue('{0.SimFirstName} is happy', '{0.SimFirstName} đang vui'), undefined);
assert.equal(syntaxIssue('Line one\\nLine two', 'Dòng một\\nDòng hai'), undefined);
assert.equal(syntaxIssue('<b>Hot</b> tub', 'Bồn <b>nóng</b>'), undefined);
assert.equal(syntaxIssue('Cost §100', 'Giá §100'), undefined);
assert.equal(syntaxIssue('Use %s now', 'Dùng %s ngay'), undefined);
// A bracket with spaces is a note players read, so its words are translated; a bracket token stays.
assert.equal(syntaxIssue('A tunnel [insert witty comment here].', 'Một đường hầm [chèn lời bình dí dỏm vào đây].'), undefined);
assert.equal(syntaxIssue('[<i>A hand slams down</i>] No!', '[<i>Một bàn tay đập xuống</i>] Không!'), undefined);
assert.equal(describeSyntaxMismatch('Hello [PH]', 'Xin chào'), 'format tokens (%s, [..]) 1 -> 0; missing [PH]');
// "[Redacted]" is the one space-free bracket players read as a word.
for (const word of ['[REDACTED]', '[Redacted]', '[redacted]']) assert.equal(syntaxIssue(`Property of ${word}`, 'Tài sản của [BẢO MẬT]'), undefined);
assert.equal(syntaxIssue('{0.SimFirstName} and {1.SimFirstName}', '{1.SimFirstName} và {0.SimFirstName}'), undefined);
// Allowed variations from the protected-syntax rules: a dropped gender pair, a pronoun token written as a gender group.
assert.equal(syntaxIssue('{M0.He}{F0.She} is here', 'Cậu ấy ở đây'), undefined);
assert.equal(syntaxIssue('{0.SimPronounSubjective} is here', '{M0.Cậu ấy}{F0.Cô ấy} ở đây'), undefined);

// Fail: each kind reports its own count.
assert.equal(describeSyntaxMismatch('{0.SimFirstName} is happy', 'đang vui'), 'placeholders {..} 1 -> 0; missing {0.SimFirstName}');
assert.equal(describeSyntaxMismatch('Line one\\nLine two', 'Dòng một Dòng hai'), 'line breaks 1 -> 0');
assert.equal(describeSyntaxMismatch('Line one\\nLine two', 'Dòng một\\n\\nDòng hai'), 'line breaks 1 -> 2');
assert.equal(describeSyntaxMismatch('<b>Hot</b> tub', 'Bồn <b>nóng'), 'tags <..> 2 -> 1; missing </b>');
assert.equal(describeSyntaxMismatch('Cost §100', 'Giá 100'), '§ literals 1 -> 0; missing §100');
assert.equal(describeSyntaxMismatch('Use %s now', 'Dùng ngay'), 'format tokens (%s, [..]) 1 -> 0; missing %s');
assert.equal(describeSyntaxMismatch('Hi', 'Chào {0.SimFirstName}'), 'placeholders {..} 0 -> 1; unexpected {0.SimFirstName}');
// Same counts, but line breaks written another way, or syntax in another order.
assert.equal(describeSyntaxMismatch('A\\nB', 'A\nB'), 'line breaks written as \\n (real) instead of \\n');
assert.equal(describeSyntaxMismatch('A\\r\\nB', 'A\\nB'), 'line breaks written as \\n instead of \\r\\n');
assert.equal(describeSyntaxMismatch('<b>A</b> %s', '%s <b>A</b>'), 'same syntax in a different order');
assert.match(syntaxIssue('{0.SimFirstName} is happy', 'đang vui')?.message ?? '', /^Protected syntax differs from the source: placeholders/);
// A mismatch is never auto-fixed: a lost placeholder needs a human.
assert.equal(syntaxIssue('{0.SimFirstName} is happy', 'đang vui')?.fixed, undefined);

// The approval list names the mismatch once (the audit line), not again through the lint.
const audit = buildTranslationReviewAudit({ sourceText: '{0.SimFirstName} is happy', targetText: 'đang vui' });
assert.ok(audit.lint.some((issue) => issue.code === 'syntax_mismatch'));
const warnings = getApprovalWarnings(audit);
assert.ok(warnings.includes('Protected syntax does not match the source.'));
assert.equal(warnings.filter((warning) => warning.startsWith('Protected syntax')).length, 1);

console.log('lint syntax mismatch tests passed');
