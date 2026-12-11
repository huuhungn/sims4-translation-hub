import { deflateSync, inflateSync } from 'node:zlib';
import assert from 'node:assert/strict';
import { buildStblInstance, fnv1a64, STBL_RESOURCE_GROUP, STBL_RESOURCE_TYPE, writeStblPackage } from '../lib/package-writer';
import { writeStbl } from '../lib/stbl-writer';
import { markTestString, markTestStringIfFits } from '../lib/test-package-marker';

// FNV-1a 64 reference vectors.
assert.equal(fnv1a64(''), 0xcbf29ce484222325n);
assert.equal(fnv1a64('a'), 0xaf63dc4c8601ec8cn);
assert.equal(fnv1a64('foobar'), 0x85944171f73967e8n);

// Instance: top byte is the locale, low 56 bits are the hash, deterministic.
const name = 'sims4-translation-hub:project-1:my_mod';
const instance = buildStblInstance(name);
assert.equal(instance >> 56n, 0x00n);
assert.equal(instance, fnv1a64(name) & 0x00ffffffffffffffn);
assert.equal(buildStblInstance(name), instance);
assert.notEqual(buildStblInstance(`${name}2`), instance);
assert.equal(buildStblInstance(name, 0x12) >> 56n, 0x12n);
assert.equal(buildStblInstance(name, 0x12) & 0x00ffffffffffffffn, instance);
assert.throws(() => buildStblInstance(name, 0x100));

// Package layout.
const stbl = writeStbl([
  { instance_id: '0x00000001', text: 'Xin chào' },
  { instance_id: '0x00000002', text: 'Thế giới' },
]);
const bytes = writeStblPackage([{ stbl, instance }]);
const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const packed = deflateSync(stbl, { level: 9 });
const indexOffset = 96 + packed.length;

assert.equal(bytes.length, 96 + packed.length + 4 + 32);
assert.equal(new TextDecoder().decode(bytes.subarray(0, 4)), 'DBPF');
assert.equal(view.getUint32(4, true), 2);
assert.equal(view.getUint32(8, true), 1);
assert.equal(view.getUint32(36, true), 1, 'index entry count');
assert.equal(view.getUint32(44, true), 36, 'index size');
assert.equal(view.getUint32(60, true), 3, 'index minor version');
assert.equal(view.getBigUint64(64, true), BigInt(indexOffset), 'index offset');
for (const [start, end] of [[12, 36], [40, 44], [48, 60], [72, 96]]) {
  assert.ok(bytes.subarray(start, end).every((byte) => byte === 0), `header bytes ${start}-${end} are zero`);
}

assert.equal(view.getUint32(indexOffset, true), 0, 'index flags');
const entry = indexOffset + 4;
assert.equal(view.getUint32(entry, true), STBL_RESOURCE_TYPE);
assert.equal(STBL_RESOURCE_TYPE, 0x220557da);
assert.equal(view.getUint32(entry + 4, true), STBL_RESOURCE_GROUP);
assert.equal(STBL_RESOURCE_GROUP, 0x80000000);
assert.equal(view.getUint32(entry + 8, true), Number(instance >> 32n), 'instance high');
assert.equal(view.getUint32(entry + 8, true) >>> 24, 0x00, 'instance top byte is the English locale');
assert.equal(view.getUint32(entry + 12, true), Number(instance & 0xffffffffn), 'instance low');
assert.equal(view.getUint32(entry + 16, true), 96, 'resource offset');
assert.equal(view.getUint32(entry + 20, true), (packed.length | 0x80000000) >>> 0, 'stored size with bit 31 set');
assert.equal(view.getUint32(entry + 24, true), stbl.length, 'mem size');
assert.equal(view.getUint16(entry + 28, true), 0x5a42, 'zlib compression type');
assert.equal(view.getUint16(entry + 30, true), 1, 'committed');

// The embedded resource inflates back to the STBL output, byte for byte.
assert.deepEqual(new Uint8Array(inflateSync(bytes.subarray(96, indexOffset))), stbl);

// Deterministic output.
assert.deepEqual(writeStblPackage([{ stbl, instance }]), bytes);

// Several packs: one index entry per STBL, resources stored back to back in order.
const stbl2 = writeStbl([{ instance_id: '0x00000003', text: 'Gia đình' }]);
const instance2 = buildStblInstance(`${name}:second`);
const multi = writeStblPackage([
  { stbl, instance },
  { stbl: stbl2, instance: instance2 },
]);
const multiView = new DataView(multi.buffer, multi.byteOffset, multi.byteLength);
const packed2 = deflateSync(stbl2, { level: 9 });
const multiIndex = 96 + packed.length + packed2.length;
assert.equal(multi.length, multiIndex + 4 + 32 * 2);
assert.equal(multiView.getUint32(36, true), 2, 'multi index entry count');
assert.equal(multiView.getUint32(44, true), 4 + 64, 'multi index size');
assert.equal(multiView.getBigUint64(64, true), BigInt(multiIndex), 'multi index offset');
const second = multiIndex + 4 + 32;
assert.equal(multiView.getUint32(multiIndex + 4 + 16, true), 96, 'first resource offset');
assert.equal(multiView.getUint32(second + 8, true), Number(instance2 >> 32n), 'second instance high');
assert.equal(multiView.getUint32(second + 12, true), Number(instance2 & 0xffffffffn), 'second instance low');
assert.equal(multiView.getUint32(second + 16, true), 96 + packed.length, 'second resource offset');
assert.equal(multiView.getUint32(second + 24, true), stbl2.length, 'second mem size');
assert.deepEqual(new Uint8Array(inflateSync(multi.subarray(96, 96 + packed.length))), stbl);
assert.deepEqual(new Uint8Array(inflateSync(multi.subarray(96 + packed.length, multiIndex))), stbl2);

assert.throws(() => writeStblPackage([]), /at least one/);
assert.throws(() => writeStblPackage([{ stbl, instance }, { stbl: stbl2, instance }]), /Duplicate/);

// Test-package marker: last 4 hex digits of the 32-bit key, uppercase, zero padded, ASCII only.
assert.equal(markTestString('0xA1B2C3D4', 'Xin chào'), '[C3D4] Xin chào');
assert.equal(markTestStringIfFits('0x1', 'ok'), '[0001] ok');
const nearLimit = 'a'.repeat(0xffff - 3);
assert.equal(markTestStringIfFits('0x1', nearLimit), nearLimit, 'a marker that would overflow the STBL limit is skipped');
assert.equal(markTestString('a1b2c3d4', 'x'), '[C3D4] x', 'bare hex key');
assert.equal(markTestString(0xa1b2c3d4, 'x'), '[C3D4] x', 'numeric key');
assert.equal(markTestString('0x0000002A', 'x'), '[002A] x', 'zero padded to 4 digits');
assert.equal(markTestString('0x00000000', 'x'), '[0000] x');
assert.equal(markTestString('0xFFFFFFFF', 'x'), '[FFFF] x');
assert.match(markTestString('0xDEADBEEF', ''), /^\[[0-9A-F]{4}\] $/);
assert.ok(/^[\x20-\x7e]*$/.test(markTestString('0x1234ABCD', '').slice(0, 7)), 'prefix is printable ASCII');
assert.throws(() => markTestString('not-a-key', 'x'));

// The marked text goes through the same STBL writer, with the prefix at the start of the stored string.
const markedStbl = writeStbl([{ instance_id: '0x0000002A', text: markTestString('0x0000002A', 'Xin chào') }]);
assert.ok(new TextDecoder().decode(markedStbl).endsWith('[002A] Xin chào'));

console.log('package export tests passed');
