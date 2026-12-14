import assert from 'node:assert/strict';
import { diffTables, layerOrder, packName, readSnapshot, type StringTable } from './release/game-patch-delta';
import { decompressRefPack } from './release/package-readback';

// Pack names and layer order follow the game folder layout.
assert.equal(packName('Data/Client/Strings_ENG_US.package'), 'BASE_GAME');
assert.equal(packName('Delta\\EP01\\Strings_ENG_US.package'), 'EP01');
assert.equal(packName('Delta_LE/Data/Client/Strings_ENG_US.package'), 'BASE_GAME');
assert.equal(packName('gp05/Strings_ENG_US.package'), 'GP05');
assert.ok(layerOrder('EP01/Strings_ENG_US.package') < layerOrder('Delta_LE/EP01/Strings_ENG_US.package'));
assert.ok(layerOrder('Delta_LE/EP01/Strings_ENG_US.package') < layerOrder('Delta/EP01/Strings_ENG_US.package'));

// Delta: new, changed, blank and removed keys. CRLF and end whitespace are noise; spacing inside the text is content.
const table = (entries: Array<[number, string]>): StringTable => new Map(entries.map(([k, text]) => [k, { pack: 'EP01', text }]));
const baseline = table([
  [1, 'Hello'], [2, 'Old text'], [3, 'Same text '], [4, 'Gone'], [8, 'Two\r\nlines'], [9, 'One space'], [10, 'Line\nbreak'],
]);
const current = table([
  [1, 'Hello'], [2, 'New text'], [3, ' Same text'], [5, 'Brand new'], [6, ' '], [7, ''], [8, 'Two\nlines'],
  [9, 'One  space'], [10, 'Line break'],
]);
const diff = diffTables(current, baseline);
assert.deepEqual(diff.added, [5]);
assert.deepEqual(diff.changed, [2, 9, 10], 'inner spacing and line-break edits count as changes');
assert.deepEqual(diff.blank, [6, 7]);
assert.deepEqual(diff.removed, [4]);

// The snapshot CSV (TS4 Extractor format) reads back with quotes, commas and a BOM.
const snapshot = readSnapshot('﻿Key,Pack,Locale,Source Text\n0x0000ABCD,EP01,English,"Hi, ""Sim"""\n0x00000001,EP01,French,Salut\n');
assert.equal(snapshot.size, 1, 'other locales are ignored');
assert.deepEqual(snapshot.get(0xabcd), { pack: 'EP01', text: 'Hi, "Sim"' });
assert.throws(() => readSnapshot('Key,Pack,Locale,Text\n0x1,EP01,English,x\n'), /Source Text/);
assert.throws(() => readSnapshot('Key,Pack,Locale,Source Text\nnot-hex,EP01,English,x\n'), /not a hex key/);

// RefPack: 3 literals "abc", then a 6-byte back-reference at distance 3, then the end marker.
const refpack = Uint8Array.from([0x10, 0xfb, 0x00, 0x00, 0x09, 0x0f, 0x02, 0x61, 0x62, 0x63, 0xfc]);
assert.equal(new TextDecoder().decode(decompressRefPack(refpack)), 'abcabcabc');
// A long literal run (0xE0-0xFB) followed by an end marker carrying 2 more literals.
const literals = Uint8Array.from([0x10, 0xfb, 0x00, 0x00, 0x06, 0xe0, 0x31, 0x32, 0x33, 0x34, 0xfe, 0x35, 0x36]);
assert.equal(new TextDecoder().decode(decompressRefPack(literals)), '123456');
assert.throws(() => decompressRefPack(Uint8Array.from([0x10, 0x00, 0, 0, 1])), /RefPack/);
// The stream's own size is checked against the index size before allocating.
assert.throws(() => decompressRefPack(refpack, 3), /claims 9 bytes/);
assert.throws(() => decompressRefPack(Uint8Array.from([0x10, 0xfb, 0, 0, 9, 0x0f, 0x05, 0x61, 0x62, 0x63, 0xfc])), /Corrupt/);

console.log('game patch delta: ok');
