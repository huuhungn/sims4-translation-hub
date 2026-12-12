import assert from 'node:assert/strict';
import { newInstanceRecords, refreshedRecord } from './etl/refresh-tuning-knowledge';

const english = new Map([['0x0310A016', 'Bath Time'], ['0xDEADBEEF', 'Happy now']]);
const row = {
  sourceKey: 'a.xml:1', pack: 'BG', tuningType: 'buff', tuningName: 'buff_Test', tuningClass: 'Buff', title: 'Buff/Moodlet: Test',
  summary: '[Buff/Moodlet] buff_Test (BG)\nName: "Happy"\nText: "Bath Time"',
  linkedStringIds: ['0XDEADBEEF', '0X310A016'], linkedStrings: { '0XDEADBEEF': 'Happy', '0X310A016': 'Bath Time' },
};
const refreshed = refreshedRecord(row, english);
assert.equal(refreshed?.linkedStrings['0XDEADBEEF'], 'Happy now');
assert.equal(refreshed?.summary, '[Buff/Moodlet] buff_Test (BG)\nName: "Happy now"\nText: "Bath Time"');
assert.equal(refreshedRecord({ ...row, linkedStrings: { '0XDEADBEEF': 'Happy now', '0X310A016': 'Bath Time' } }, english), null);

const uses = [{ pack: 'EP01', kind: 'simdata', class: 'Objective', type: '', name: 'objective_New', field: 'display_text' }];
const added = newInstanceRecords([{ key: '0xDEADBEEF', uses }, { key: '0x0310A016', uses: [{ ...uses[0], name: 'buff_test', pack: 'BG' }] }], english, new Set(['BG|buff_test']));
assert.equal(added.length, 1);
assert.equal(added[0].sourceKey, 'game-context:EP01:Objective:objective_New');
assert.deepEqual(added[0].linkedStrings, { '0XDEADBEEF': 'Happy now' });
assert.equal(added[0].summary, '[Objective] objective_New (EP01)\nDisplay Text: "Happy now"');
console.log('refresh-tuning-knowledge checks passed');
