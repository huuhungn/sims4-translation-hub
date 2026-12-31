import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import {
  COMMUNITY_TM_MAX_DECOMPRESSED_BYTES,
  CommunityTmParseError,
  parseCommunityTmFile,
} from '../lib/community-tm-import';

const rows = [
  [0x1a2b3c4d, 'Buy the House', 'Mua nhà', ''],
  [0x00000002, 'Line one\\nLine two', 'Dòng một\\nDòng hai', 'note'],
  [3, 'Same text', 'Same text', ''], // identical to source
  [4, '', 'Nguồn rỗng', ''], // empty source
  [5, 'Empty target', '', ''], // empty target
];

function packerString(json: string, compress: boolean): Buffer {
  const raw = Buffer.from(json, 'utf8');
  const payload = compress ? deflateSync(raw) : raw;
  const head = Buffer.alloc(5);
  head.writeUInt32LE(payload.length, 0);
  head[4] = compress ? 1 : 0;
  return Buffer.concat([head, payload]);
}

const dct = (json: string, compress: boolean) => Buffer.concat([Buffer.from('DCT'), Buffer.from([4]), packerString(json, compress)]);

function assertParsed(result: ReturnType<typeof parseCommunityTmFile>) {
  assert.deepEqual(result.entries, [
    { key: '1a2b3c4d', source: 'Buy the House', target: 'Mua nhà' },
    { key: '00000002', source: 'Line one\nLine two', target: 'Dòng một\nDòng hai' },
  ]);
  assert.equal(result.skipped, 3);
}

// DCT header, compressed and uncompressed payload
assertParsed(parseCommunityTmFile(dct(JSON.stringify(rows), true)));
assertParsed(parseCommunityTmFile(dct(JSON.stringify(rows), false)));

// Legacy headerless zlib JSON: ids are hex strings
const legacyRows = rows.map((row) => [(row[0] as number).toString(16).toUpperCase(), ...row.slice(1, 3)]);
assertParsed(parseCommunityTmFile(deflateSync(Buffer.from(JSON.stringify(legacyRows), 'utf8'))));

// XML export
const xml = `<?xml version="1.0" encoding="utf-8"?>
<STBLXMLResources>
  <Content>
    <Table instance="0000000000000001" group="80000000">
      <String id="1a2b3c4d"><Source>Buy the House</Source><Dest>Mua nhà</Dest></String>
      <String id="00000002"><Source>Line one
Line two</Source><Dest>Dòng một\\nDòng hai</Dest><Comment>note</Comment></String>
    </Table>
    <Table instance="0000000000000002">
      <String id="00000003"><Source>Same text</Source><Dest>Same text</Dest></String>
      <String id="00000004"><Source></Source><Dest>Nguồn rỗng</Dest></String>
      <String id="00000005"><Source>Empty target</Source><Dest/></String>
    </Table>
  </Content>
</STBLXMLResources>`;
const parsedXml = parseCommunityTmFile(Buffer.from(`﻿${xml}`, 'utf8'));
assert.equal(parsedXml.entries[0].source, 'Buy the House');
assert.equal(parsedXml.entries[1].source, 'Line one\nLine two');
assert.equal(parsedXml.entries[1].target, 'Dòng một\nDòng hai');
assert.deepEqual(parsedXml.entries.map((entry) => entry.key), ['1a2b3c4d', '00000002']);
assert.equal(parsedXml.skipped, 3);

// A single table is not an array in the XML tree
assert.equal(
  parseCommunityTmFile(
    Buffer.from('<STBLXMLResources><Content><Table><String id="9"><Source>A</Source><Dest>B</Dest></String></Table></Content></STBLXMLResources>')
  ).entries.length,
  1
);

// Malformed input gives a clear error
const fails = (data: Uint8Array, pattern: RegExp) =>
  assert.throws(() => parseCommunityTmFile(data), (error) => error instanceof CommunityTmParseError && pattern.test(error.message));
fails(Buffer.alloc(0), /empty/);
fails(Buffer.from('plain text, not a dictionary'), /corrupt/);
fails(Buffer.from('DCT\u0004\u0001'), /truncated/);
fails(Buffer.concat([Buffer.from('DCT'), Buffer.from([4]), Buffer.from([255, 255, 255, 127, 0, 1, 2])]), /truncated/);
fails(Buffer.concat([Buffer.from('DCT'), Buffer.from([4]), packerString('not json {', false)]), /not valid JSON/);
fails(dct('{"a":1}', true), /not a list/);
fails(Buffer.from('<root><nothing/></root>'), /Not a Sims 4 Translator XML/);
fails(Buffer.from('<STBLXMLResources><Content><Table>'), /could not be parsed/);

// Malformed rows are skipped, not fatal
const mixed = parseCommunityTmFile(dct(JSON.stringify([['x'], 'text', [1, 2, 3], [6, 'A', 'B']]), true));
assert.deepEqual(mixed.entries, [{ key: '00000006', source: 'A', target: 'B' }]);
assert.equal(mixed.skipped, 3);

// Zip bomb: a tiny zlib stream that inflates past the cap
const bomb = deflateSync(Buffer.alloc(COMMUNITY_TM_MAX_DECOMPRESSED_BYTES + 1024, 0x20));
assert.ok(bomb.length < 1024 * 1024);
fails(bomb, /exceeds 50 MB/);
fails(Buffer.concat([Buffer.from('DCT'), Buffer.from([4]), packerString(' '.repeat(COMMUNITY_TM_MAX_DECOMPRESSED_BYTES + 1024), true)]), /exceeds 50 MB/);

// Entry cap
const manyRows = Array.from({ length: 500_001 }, () => 0);
fails(dct(JSON.stringify(manyRows), true), /maximum is 500000/);

// Sims 4 Studio JSON and TextStringDefinitions XML carry no English: their entries are key-only
const BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const keyOnly = {
  entries: [
    { key: '1a2b3c4d', target: 'Mua nhà' },
    { key: '00000002', target: 'Dòng một\nDòng "hai"' },
  ],
  skipped: 2, // an empty text and a bad key
};
for (const name of ['sims4-studio.json', 'text-string-definitions.xml']) {
  const file = readFileSync(`tests/fixtures/community-tm/${name}`);
  assert.deepEqual(parseCommunityTmFile(file), keyOnly, name);
  assert.deepEqual(parseCommunityTmFile(Buffer.concat([BOM, file])), keyOnly, `${name} with a BOM`);
}
const nothing = { entries: [], skipped: 0 };

assert.deepEqual(parseCommunityTmFile(Buffer.from('{"Entries":[]}')), nothing);
assert.deepEqual(parseCommunityTmFile(Buffer.from('{"Entries":[null,7,{"Key":"0x1"},{"Key":"0x1","Value":5}]}')), { entries: [], skipped: 4 });
fails(Buffer.from('{"Entries":[{"Key"'), /JSON file could not be parsed/);
fails(Buffer.from('{"Locale":"Vietnamese"}'), /Not a Sims 4 Studio JSON/);
fails(Buffer.from('{"Entries":{"Key":"0x1","Value":"A"}}'), /Not a Sims 4 Studio JSON/);
fails(Buffer.from(JSON.stringify({ Entries: manyRows })), /maximum is 500000/);
fails(Buffer.alloc(COMMUNITY_TM_MAX_DECOMPRESSED_BYTES + 1, '{'), /JSON file exceeds 50 MB/);

const definitionsXml = (body: string) => Buffer.from(`<TextStringDefinitions>${body}</TextStringDefinitions>`);
assert.deepEqual(parseCommunityTmFile(definitionsXml('')), nothing);
assert.deepEqual(parseCommunityTmFile(Buffer.from('<StblData><TextStringDefinitions/></StblData>')), nothing);
// One definition, as the document root, with a line break the way XML writers store it in an attribute
assert.deepEqual(parseCommunityTmFile(definitionsXml('<TextStringDefinition InstanceID="0xA" TextString="M&#7897;t&#xA;Hai &amp; Ba"/>')), {
  entries: [{ key: '0000000a', target: 'Một\nHai & Ba' }],
  skipped: 0,
});
// Every block of a file with more than one is read
const block = (id: string) => `<TextStringDefinitions><TextStringDefinition InstanceID="${id}" TextString="T${id}"/></TextStringDefinitions>`;
assert.deepEqual(parseCommunityTmFile(Buffer.from(`<StblData>${block('0x1')}<TextStringDefinitions/>${block('0x2')}</StblData>`)), {
  entries: [{ key: '00000001', target: 'T0x1' }, { key: '00000002', target: 'T0x2' }],
  skipped: 0,
});
fails(Buffer.from('<StblData><TextStringDefinitions><TextStringDefinition'), /XML file could not be parsed/);
fails(definitionsXml('<TextStringDefinition/>'.repeat(500_001)), /maximum is 500000/);
fails(Buffer.alloc(COMMUNITY_TM_MAX_DECOMPRESSED_BYTES + 1, '<'), /XML file exceeds 50 MB/);

console.log('community tm import tests passed');
