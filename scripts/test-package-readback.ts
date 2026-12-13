import assert from 'node:assert/strict';
import { buildStblInstance, writeStblPackage } from '../lib/package-writer';
import { normalizeStblText, writeStbl } from '../lib/stbl-writer';
import { markTestStringIfFits } from '../lib/test-package-marker';
import { compareWithExpected, readPackageStbls, stripTestMarker } from './release/package-readback';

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

const expected = new Map<number, Set<string>>(
  [...packA, ...packB].map((e) => [Number.parseInt(e.instance_id, 16), new Set([normalizeStblText(e.text)])])
);
const clean = compareWithExpected(resources, expected, false);
assert.deepEqual([clean.missing, clean.mismatch, clean.notApproved], [[], [], []]);
assert.equal(clean.packageKeys, 3);
assert.equal(clean.tables, 2);

// The test variant compares equal once the "[XXXX] " marker is stripped.
const test = compareWithExpected(readPackageStbls(build(true)), expected, true);
assert.deepEqual([test.missing, test.mismatch, test.notApproved, test.unmarked], [[], [], [], 0]);
assert.equal(stripTestMarker(0x12345678, '[5678] Lô đất'), 'Lô đất');
assert.equal(stripTestMarker(0x12345678, '[1234] Lô đất'), '[1234] Lô đất', 'a marker for another key stays');

// Each kind of drift is reported.
const drift = new Map(expected);
drift.set(0x99, new Set(['Thiếu trong gói']));
drift.set(0x1, new Set(['Bản khác']));
drift.delete(0x12345678);
const bad = compareWithExpected(resources, drift, false);
assert.deepEqual(bad.missing, [0x99]);
assert.deepEqual(bad.mismatch, [0x1]);
assert.deepEqual(bad.notApproved, [0x12345678]);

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
