import assert from 'node:assert/strict';
import { lintTranslation } from '../lib/translation-lint';
import { normalizeWorkspaceVietnameseTextForSave as save } from '../lib/workspace-save-text';

// Stray edge spaces and tabs are dropped, CRLF becomes LF, the middle is never touched.
assert.equal(save('  Rèm Lấp Lánh\t'), 'Rèm Lấp Lánh');
assert.equal(save('Dòng 1\r\nDòng 2\rDòng 3'), 'Dòng 1\nDòng 2\nDòng 3');
assert.equal(save('Hai  khoảng   giữa'), 'Hai  khoảng   giữa');

// Edges equal to the source's own are kept, so the edge_whitespace fix can be saved.
assert.equal(save('Rèm Lấp Lánh ', 'Shiny Drapery '), 'Rèm Lấp Lánh ');
assert.equal(save('      Chi phí: Thay đổi', '      Cost: Varies'), '      Chi phí: Thay đổi');
assert.equal(save('Đúng rồi!\t', 'Right!\t'), 'Đúng rồi!\t');
assert.equal(save(' Một bông hoa.  ', ' A blossom.  '), ' Một bông hoa.  ');
const source = 'Reading that book was a total snooze fest. ';
const fixed = lintTranslation(source, 'Đọc cuốn sách đó chán ngắt.').find((issue) => issue.code === 'edge_whitespace')?.fixed;
assert.equal(fixed, 'Đọc cuốn sách đó chán ngắt. ');
assert.equal(save(fixed!, source), fixed);

// Edges that differ from the source's are still dropped, whole, not cut down to match.
assert.equal(save('Rèm Lấp Lánh  ', 'Shiny Drapery '), 'Rèm Lấp Lánh');
assert.equal(save(' Rèm Lấp Lánh ', 'Shiny Drapery '), 'Rèm Lấp Lánh');
assert.equal(save('Rèm Lấp Lánh ', 'Shiny Drapery'), 'Rèm Lấp Lánh');
assert.equal(save('Rèm Lấp Lánh ', null), 'Rèm Lấp Lánh');
// Blank text stays blank, whatever the source.
assert.equal(save('   ', '   '), '');

console.log('Workspace save text tests passed.');
