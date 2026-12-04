import assert from 'node:assert/strict';
import { buildStblInstance, fnv1a64, STBL_RESOURCE_GROUP, STBL_RESOURCE_TYPE, writeStblPackage } from '../lib/package-writer';
import { writeStbl } from '../lib/stbl-writer';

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
const bytes = writeStblPackage({ stbl, instance });
const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const indexOffset = 96 + stbl.length;

assert.equal(bytes.length, 96 + stbl.length + 4 + 32);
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
assert.equal(view.getUint32(entry + 20, true), (stbl.length | 0x80000000) >>> 0, 'file size with bit 31 set');
assert.equal(view.getUint32(entry + 24, true), stbl.length, 'mem size');
assert.equal(view.getUint16(entry + 28, true), 0, 'compression type');
assert.equal(view.getUint16(entry + 30, true), 1, 'committed');

// The embedded resource is the STBL output, byte for byte.
assert.deepEqual(bytes.subarray(96, 96 + stbl.length), stbl);

// Deterministic output.
assert.deepEqual(writeStblPackage({ stbl, instance }), bytes);

console.log('package export tests passed');
