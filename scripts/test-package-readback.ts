import assert from 'node:assert/strict';
import { buildStblInstance, writeStblPackage } from '../lib/package-writer';
import { normalizeStblText, writeStbl } from '../lib/stbl-writer';
import { markTestStringIfFits } from '../lib/test-package-marker';
import { compareWithExpected, findKeyConflicts, readPackageStbls, stripTestMarker, type ExpectedPack } from './release/package-readback';

const packA = [
  { instance_id: '0x00000001', text: 'Xin chào' },
  { instance_id: '0x0000ABCD', text: 'Dòng một\nDòng hai' },
];
const packB = [{ instance_id: '0x12345678', text: 'Lô đất' }];
const build = (test: boolean) =>
  writeStblPackage(
    [packA, packB].map((entries, i) => ({
      stbl: writeStbl(entries.map((e) => ({ ...e, text: test ? markTestStringIfFits(e.instance_id, e.text) : e.text }))),
      instance: buildStblInstance(`pack-${i}`),
    }))
  );

// The writer's output reads back resource by resource, with the instance and every string intact.
const resources = readPackageStbls(build(false));
assert.equal(resources.length, 2);
assert.equal(resources[0].instance, buildStblInstance('pack-0'));
assert.equal(resources[0].strings.get(0xabcd), 'Dòng một\\nDòng hai', 'LF is stored as a literal \\n');
assert.equal(resources[1].strings.get(0x12345678), 'Lô đất');

const expected = new Map<bigint, ExpectedPack>(
  [packA, packB].map((entries, i) => [
    buildStblInstance(`pack-${i}`),
    {
      name: `pack-${i}`,
      strings: new Map(entries.map((e) => [Number.parseInt(e.instance_id, 16), normalizeStblText(e.text)])),
    },
  ])
);
const clean = compareWithExpected(resources, expected, false);
assert.deepEqual(
  [clean.missing, clean.mismatch, clean.notApproved, clean.missingTables, clean.unknownTables],
  [[], [], [], [], []]
);
assert.equal(clean.packageKeys, 3);
assert.equal(clean.expectedKeys, 3);
assert.equal(clean.tables, 2);

// The test variant compares equal once the "[XXXX] " marker is stripped.
const test = compareWithExpected(readPackageStbls(build(true)), expected, true);
assert.deepEqual([test.missing, test.mismatch, test.notApproved, test.unmarked], [[], [], [], 0]);
assert.equal(stripTestMarker(0x12345678, '[5678] Lô đất'), 'Lô đất');
assert.equal(stripTestMarker(0x12345678, '[1234] Lô đất'), '[1234] Lô đất', 'a marker for another key stays');

// Each kind of drift is reported, per pack.
const pack0 = expected.get(buildStblInstance('pack-0'))!;
const drift = new Map(expected);
drift.set(buildStblInstance('pack-0'), {
  name: 'pack-0',
  strings: new Map([...pack0.strings].map(([k, v]) => [k, k === 0x1 ? 'Bản mới hơn' : v]) as [number, string][]).set(0x99, 'Thiếu'),
});
const bad = compareWithExpected(resources, drift, false);
assert.deepEqual(bad.missing, ['pack-0 0x00000099']);
assert.deepEqual(bad.mismatch, ['pack-0 0x00000001'], 'an older approved text in the package is a mismatch');
assert.deepEqual(bad.notApproved, []);

// A text placed in the wrong pack: pack-1's key shows up as unapproved in pack-0 and missing from pack-1.
const swapped = readPackageStbls(
  writeStblPackage([
    { stbl: writeStbl([...packA, ...packB]), instance: buildStblInstance('pack-0') },
    { stbl: writeStbl([{ instance_id: '0x00000001', text: 'Xin chào' }]), instance: buildStblInstance('pack-1') },
  ])
);
const wrongPack = compareWithExpected(swapped, expected, false);
assert.deepEqual(wrongPack.notApproved, ['pack-0 0x12345678', 'pack-1 0x00000001']);
assert.deepEqual(wrongPack.missing, ['pack-1 0x12345678']);

// A table for an unknown pack, and an expected pack with no table.
const extra = readPackageStbls(
  writeStblPackage([{ stbl: writeStbl(packA), instance: buildStblInstance('pack-x') }])
);
const tables = compareWithExpected(extra, expected, false);
assert.deepEqual(tables.unknownTables, [`0x${buildStblInstance('pack-x').toString(16).padStart(16, '0')}`]);
assert.deepEqual(tables.missingTables, ['pack-0', 'pack-1']);
assert.equal(tables.missing.length, 3);

// One key in two tables: the same text is harmless, a different text is a conflict.
const table = (instance: bigint, strings: [number, string][]) => ({ type: 0x220557da, group: 0, instance, strings: new Map(strings) });
assert.deepEqual(findKeyConflicts([table(1n, [[0x3262cb21, 'a'], [2, 'same']]), table(2n, [[0x3262cb21, 'b'], [2, 'same']])], new Map([[1n, { name: 'base', strings: new Map() }]])), [
  'base / 0x0000000000000002 0x3262CB21',
]);

// Game-style package: constant type in the index flags, one uncompressed STBL and one deleted entry.
const stbl = writeStbl([{ instance_id: '0x00000042', text: 'Hello' }]);
const index = new Uint8Array(4 + 4 + 2 * 28);
const bytes = new Uint8Array(96 + stbl.length + index.length);
const view = new DataView(bytes.buffer);
bytes.set(new TextEncoder().encode('DBPF'), 0);
view.setUint32(4, 2, true);
view.setUint32(8, 1, true);
view.setUint32(36, 2, true);
view.setBigUint64(64, BigInt(96 + stbl.length), true);
bytes.set(stbl, 96);
let p = 96 + stbl.length;
const put = (value: number, size: 2 | 4 = 4) => {
  if (size === 4) view.setUint32(p, value, true);
  else view.setUint16(p, value, true);
  p += size;
};
put(1); // flags: constant type
put(0x220557da);
for (const [low, compression, size] of [[1, 0x0000, stbl.length], [2, 0xffe0, 0]]) {
  put(0x80000000); // group
  put(0); // instance high
  put(low);
  put(96);
  put((size | 0x80000000) >>> 0);
  put(size);
  put(compression, 2);
  put(1, 2);
}
const game = readPackageStbls(bytes);
assert.equal(game.length, 1, 'the deleted entry is skipped');
assert.equal(game[0].strings.get(0x42), 'Hello');

assert.throws(() => readPackageStbls(new Uint8Array(96)), /DBPF/);

console.log('package readback: ok');
