import assert from 'node:assert/strict';
import { englishFor, newInstanceRecords, refreshedRecord, type EnglishByPack } from './etl/refresh-tuning-knowledge';

const english: EnglishByPack = new Map([
  ['0x0310A016', new Map([['BG', 'Bath Time']])],
  ['0xDEADBEEF', new Map([['BG', 'Happy now']])],
  ['0x0BADF00D', new Map([['BG', 'Same'], ['EP01', 'Same']])],
  ['0x3262CB21', new Map([['BG', 'Practice Writing'], ['SP13', 'Green Clean Washing Machine']])],
]);
// Per-pack lookup: own pack first, a shared text when packs agree, nothing when they differ.
assert.equal(englishFor(english, '0x3262CB21', 'SP13'), 'Green Clean Washing Machine');
assert.equal(englishFor(english, '0x3262CB21', 'EP02'), undefined);
assert.equal(englishFor(english, '0x0BADF00D', 'GP01'), 'Same');

const row = {
  sourceKey: 'a.xml:1', pack: 'BG', tuningType: 'buff', tuningName: 'buff_Test', tuningClass: 'Buff', title: 'Buff/Moodlet: Test',
  summary: '[Buff/Moodlet] buff_Test (BG)\nName: "Happy"\nText: "Bath Time"',
  linkedStringIds: ['0XDEADBEEF', '0X310A016'], linkedStrings: { '0XDEADBEEF': 'Happy', '0X310A016': 'Bath Time' },
};
const refreshed = refreshedRecord(row, english);
assert.equal(refreshed?.linkedStrings['0XDEADBEEF'], 'Happy now');
assert.equal(refreshed?.summary, '[Buff/Moodlet] buff_Test (BG)\nName: "Happy now"\nText: "Bath Time"');
assert.equal(refreshedRecord({ ...row, linkedStrings: { '0XDEADBEEF': 'Happy now', '0X310A016': 'Bath Time' } }, english), null);

// Two lines with the same old text: only the line of the id that changed is rewritten.
const twins = refreshedRecord({
  ...row, summary: '[Buff/Moodlet] buff_Test (BG)\nName: "Bath Time"\nText: "Happy"\nTooltip: "Happy"',
  linkedStringIds: ['0X310A016', '0X0BADF00D', '0XDEADBEEF'],
  linkedStrings: { '0X310A016': 'Bath Time', '0X0BADF00D': 'Happy', '0XDEADBEEF': 'Happy' },
}, english);
assert.equal(twins?.summary, '[Buff/Moodlet] buff_Test (BG)\nName: "Bath Time"\nText: "Same"\nTooltip: "Happy now"');

// Long text keeps the 117 + "..." truncation of parse-tuning-xmls.
const long = 'x'.repeat(130);
const longRow = refreshedRecord({ ...row, summary: `h\nName: "${'y'.repeat(117)}..."`, linkedStringIds: ['0XDEADBEEF'], linkedStrings: { '0XDEADBEEF': 'y'.repeat(130) } },
  new Map([['0xDEADBEEF', new Map([['BG', long]])]]));
assert.equal(longRow?.summary, `h\nName: "${'x'.repeat(117)}..."`);

const uses = [{ pack: 'BG', kind: 'simdata', class: 'Objective', type: '', name: 'objective_New', field: 'display_text' }];
const added = newInstanceRecords([
  { key: '0xDEADBEEF', uses },
  { key: '0x0310A016', uses: [{ ...uses[0], name: 'buff_test', pack: 'EP01' }] }, // known under another pack
], english, new Set(['buff_test']));
assert.equal(added.length, 1);
assert.equal(added[0].sourceKey, 'game-context:BG:Objective:objective_New');
assert.deepEqual(added[0].linkedStrings, { '0XDEADBEEF': 'Happy now' });
assert.equal(added[0].summary, '[Objective] objective_New (BG)\nDisplay Text: "Happy now"');
console.log('refresh-tuning-knowledge checks passed');
