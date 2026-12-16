import assert from 'node:assert/strict';
import { DISMISSABLE_LINT_CODES, lintTranslation } from '../lib/translation-lint';

const codes = (source: string, target: string) => lintTranslation(source, target).map((issue) => issue.code);

// length_ratio: a long source rendered far too short (cut) or far too long (added text).
const longSource = 'If you think about it, this desk has everything. It is a desk used for studious things, and a snack tray too.';
assert.ok(codes(longSource, 'Bàn này có tất cả.').includes('length_ratio'), 'over-condensed translation is flagged');
assert.match(lintTranslation(longSource, 'Bàn này có tất cả.').find((issue) => issue.code === 'length_ratio')!.message, /shorter/);
assert.ok(!codes(longSource, 'Nghĩ kỹ thì chiếc bàn này có đủ mọi thứ. Nó là bàn học, và cũng là khay đồ ăn vặt.').includes('length_ratio'));
const padded = 'Nghĩ kỹ thì chiếc bàn này có đủ mọi thứ. '.repeat(7);
assert.match(lintTranslation(longSource, padded).find((issue) => issue.code === 'length_ratio')!.message, /longer/);

// Sources under 40 visible characters are skipped: labels legitimately change length.
assert.ok(!codes('Offer to Tell Fortune', 'Xem Bói').includes('length_ratio'));
assert.ok(!codes('Tired', 'Mệt Mỏi Rã Rời Cả Người').includes('length_ratio'));
const source39 = 'Sims who garden every day grow happier.'; // 39 visible characters
assert.equal([...source39].length, 39);
assert.ok(!codes(source39, 'Vui.').includes('length_ratio'), 'just under the 40-character floor');
assert.ok(codes(`${source39}!`, 'Vui.').includes('length_ratio'), 'at the 40-character floor');

// Protected syntax does not count toward the length.
const tagged = '{0.SimFirstName} has learned everything there is to know about {1.SimFirstName}:\n\n{2.String}';
assert.ok(!codes(tagged, '{0.SimFirstName} đã biết hết mọi điều về {1.SimFirstName}:\n\n{2.String}').includes('length_ratio'));

// bracket_balance: the translation breaks brackets the source keeps balanced.
assert.ok(codes('(From Crying and Fussing)', '(Từ Việc Khóc Và Quấy').includes('bracket_balance'));
assert.ok(codes('Use the [Phone] icon', 'Dùng biểu tượng [Điện Thoại').includes('bracket_balance'));
assert.ok(!codes('(From Crying and Fussing)', '(Từ Việc Khóc Và Quấy)').includes('bracket_balance'));
assert.ok(!codes('Smile :)', 'Cười :)').includes('bracket_balance'), 'unbalanced in the source too');

// Both are reviewer-dismissable warnings, like the other style checks.
assert.ok(DISMISSABLE_LINT_CODES.has('length_ratio'));
assert.ok(DISMISSABLE_LINT_CODES.has('bracket_balance'));

console.log('lint-shape tests passed');
