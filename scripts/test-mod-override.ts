import assert from 'node:assert/strict';
import { writeStblPackage } from '../lib/package-writer';
import { writeStbl } from '../lib/stbl-writer';
import { readPackageStbls } from './release/package-readback';
import { buildModOverride, checkModOverride, englishTables, overrideFilename } from './release/mod-override';

// A mod with an English table in group 0 (like S4CL) and a French table, which the override leaves alone.
const englishInstance = BigInt('0x0023d9544f0d5061');
const frenchInstance = BigInt('0x0723d9544f0d5061');
const modStrings = { '0x0000000a': 'Cancel', '0x0000000b': 'Go To: {0.String}', '0x0000000c': '{0.String}{1.String}' };
const entries = Object.entries(modStrings).map(([instance_id, text]) => ({ instance_id, text }));
const mod = writeStblPackage([
  { stbl: writeStbl(entries), instance: englishInstance, group: 0 },
  { stbl: writeStbl(entries), instance: frenchInstance, group: 0x80000000 },
]);

const tables = englishTables(mod);
assert.equal(tables.length, 1);
assert.equal(tables[0].group, 0);

const hub = new Map([
  [0x0a, 'Hủy'],
  [0x0b, 'Đi đến: {0.String}'],
  [0x0f, 'Không còn trong mod'],
]);
const built = buildModOverride(tables, hub);
assert.equal(built.replaced, 2);
assert.deepEqual(built.unusedKeys, [0x0f]);

// Same type, group and instance as the mod's English table; every key kept; untranslated key keeps the mod's text.
const [written] = readPackageStbls(built.binary);
assert.equal(readPackageStbls(built.binary).length, 1);
assert.equal(written.instance, englishInstance);
assert.equal(written.group, 0);
assert.deepEqual([...written.strings], [
  [0x0a, 'Hủy'],
  [0x0b, 'Đi đến: {0.String}'],
  [0x0c, '{0.String}{1.String}'],
]);

const expected = new Map([
  [0x0a, 'Hủy'],
  [0x0b, 'Đi đến: {0.String}'],
]);
const check = checkModOverride(built.binary, tables, expected, false);
assert.equal(check.ok, true);
assert.equal(check.keys, 3);
assert.equal(check.translated, 2);

// A wrong text, or the table written in another group, fails the check.
const wrong = buildModOverride(tables, new Map([[0x0a, 'Sai']])).binary;
assert.deepEqual(checkModOverride(wrong, tables, expected, false).mismatch, ['0x0000000A', '0x0000000B']);
const otherGroup = writeStblPackage([{ stbl: writeStbl(entries), instance: englishInstance }]);
assert.equal(checkModOverride(otherGroup, tables, expected, false).ok, false);

// Test variant: markers are stripped before comparing.
const marked = buildModOverride(tables, new Map([[0x0a, '[000A] Hủy'], [0x0b, '[000B] Đi đến: {0.String}']])).binary;
assert.equal(checkModOverride(marked, tables, expected, true).ok, true);

// The test variant fails when the exporter wrote no marker at all.
assert.equal(checkModOverride(built.binary, tables, expected, true).ok, false);
assert.equal(checkModOverride(built.binary, tables, expected, true).unmarked, 2);

// An approved key the mod no longer has fails the check (its text would be lost).
const stale = checkModOverride(built.binary, tables, new Map([...expected, [0x0f, 'Không còn trong mod']]), false);
assert.deepEqual(stale.notInMod, ['0x0000000F']);
assert.equal(stale.ok, false);

// A key the mod's table does not have fails the check.
const extraKey = writeStblPackage([
  { stbl: writeStbl([...entries, { instance_id: '0x0d', text: 'Thừa' }]), instance: englishInstance, group: 0 },
]);
assert.deepEqual(checkModOverride(extraKey, tables, new Map(), false).extra, ['0x0000000D']);

// Kept text is copied byte for byte: a real line break and a CR stay as the mod has them.
const rawMod = writeStblPackage([
  { stbl: writeStbl([{ instance_id: '0x0a', text: 'Line one\r\nLine two', raw: true }]), instance: englishInstance, group: 0 },
]);
const rawTables = englishTables(rawMod);
const rawOverride = buildModOverride(rawTables, new Map()).binary;
assert.equal(readPackageStbls(rawOverride)[0].strings.get(0x0a), 'Line one\r\nLine two');
assert.equal(checkModOverride(rawOverride, rawTables, new Map(), false).ok, true);
// A normalized copy of that text is a mismatch.
const normalized = writeStblPackage([{ stbl: writeStbl([{ instance_id: '0x0a', text: 'Line one\r\nLine two' }]), instance: englishInstance, group: 0 }]);
assert.deepEqual(checkModOverride(normalized, rawTables, new Map(), false).mismatch, ['0x0000000A']);

assert.throws(() => buildModOverride([], hub), /no English string table/);
assert.equal(overrideFilename('C:/mods/sims4communitylib.package', false), '!sims4communitylib.vi-VN.l10n.package');
assert.equal(overrideFilename('sims4communitylib.package', true), '!sims4communitylib.vi-VN.l10n-TEST.package');

console.log('mod override tests passed');
