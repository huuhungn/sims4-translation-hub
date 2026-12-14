import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import { POST } from '../app/api/converter/convert/route';
import { buildStblInstance, writeStblPackage } from '../lib/package-writer';
import { normalizeStblText, parseStblKey, writeStbl, type StblExportEntry } from '../lib/stbl-writer';
import { buildModOverride } from '../scripts/release/mod-override';
import { readPackageStbls, readStbl, STBL_TYPE, type StblResource } from '../scripts/release/package-readback';

// Export bytes pinned before any STBL code moves (SPEC hard constraint 4). A byte change here is a behaviour change:
// it needs its own PR that regenerates the fixture and SHA256SUMS on purpose.

const dir = join(__dirname, 'fixtures', 'stbl');
const fixture = (name: string) => readFileSync(join(dir, name));
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

interface GoldenEntries {
  packageStableName: string;
  entries: StblExportEntry[];
  mod: { instance: string; group: number; strings: StblExportEntry[] };
}
const golden: GoldenEntries = JSON.parse(fixture('golden-entries.json').toString('utf8'));

function buildGoldenStbl() {
  return writeStbl(golden.entries);
}

function buildGoldenPackage() {
  return writeStblPackage([{ stbl: buildGoldenStbl(), instance: buildStblInstance(golden.packageStableName) }]);
}

/** The mod's English table, as the override builder gets it from the mod's package. */
function goldenModTables(): StblResource[] {
  const strings = new Map(golden.mod.strings.map((entry) => [parseStblKey(entry.instance_id), entry.text]));
  return [{ type: STBL_TYPE, group: golden.mod.group, instance: BigInt(golden.mod.instance), strings }];
}

function buildGoldenModOverride() {
  // The hub's text per key is what the exporter wrote into the golden STBL.
  return buildModOverride(goldenModTables(), readStbl(buildGoldenStbl()));
}

/** Key -> text as the binary writer stores it: hex-first key reading, last duplicate wins, newlines escaped. */
function expectedBinaryStrings() {
  const strings = new Map<number, string>();
  for (const entry of golden.entries) strings.set(parseStblKey(entry.instance_id), normalizeStblText(entry.text));
  return strings;
}

function convert(name: string, bytes: Uint8Array, direction: 'excel-to-xml' | 'xml-to-excel') {
  const form = new FormData();
  form.append('file', new File([new Uint8Array(bytes)], name));
  form.append('direction', direction);
  return POST(new Request('http://localhost/api/converter/convert', { method: 'POST', body: form }));
}

test('SHA256SUMS matches every golden fixture', () => {
  const lines = fixture('SHA256SUMS').toString('utf8').trim().split('\n');
  const sums = new Map(lines.map((line) => [line.slice(66), line.slice(0, 64)]));
  assert.deepEqual(
    [...sums.keys()].sort(),
    ['golden-mod-override.package', 'golden.package', 'golden.stbl', 'golden.xml']
  );
  for (const [name, hash] of sums) assert.equal(sha256(fixture(name)), hash, name);
});

test('writeStbl output equals golden.stbl byte for byte', () => {
  const stbl = buildGoldenStbl();
  assert.deepEqual(Buffer.from(stbl), fixture('golden.stbl'));
  assert.deepEqual(readStbl(stbl), expectedBinaryStrings());
  // Digit-only key: the binary writer reads "123" as hex.
  assert.equal(readStbl(stbl).get(0x123), 'Khóa chỉ có chữ số');
});

test('writeStblPackage output equals golden.package and reads back', () => {
  const binary = buildGoldenPackage();
  assert.deepEqual(Buffer.from(binary), fixture('golden.package'));
  const tables = readPackageStbls(binary);
  assert.equal(tables.length, 1);
  assert.equal(tables[0].type, STBL_TYPE);
  assert.equal(tables[0].group, 0x80000000);
  assert.equal(tables[0].instance, buildStblInstance(golden.packageStableName));
  assert.deepEqual(tables[0].strings, expectedBinaryStrings());
});

test('buildModOverride output equals golden-mod-override.package and reads back', () => {
  const built = buildGoldenModOverride();
  assert.deepEqual(Buffer.from(built.binary), fixture('golden-mod-override.package'));
  assert.equal(built.replaced, 2);
  assert.deepEqual(built.unusedKeys, [0x123, 0xa003, 0xa004, 0xa005, 0xa006, 0xa007]);
  const [table, ...rest] = readPackageStbls(built.binary);
  assert.equal(rest.length, 0);
  assert.equal(table.group, golden.mod.group);
  assert.equal(table.instance, BigInt(golden.mod.instance));
  const hub = expectedBinaryStrings();
  assert.deepEqual(
    table.strings,
    new Map([
      [0xa001, hub.get(0xa001)],
      [0xa002, hub.get(0xa002)],
      // Raw CR/LF in the mod's own text: the override must not run normalizeStblText on it.
      [0xb001, 'Mod-only key, kept byte for byte\\n\r\nline two\r'],
    ])
  );
});

test('converter excel-to-xml returns golden.xml for golden-entries.csv', async () => {
  const response = await convert('golden-entries.csv', fixture('golden-entries.csv'), 'excel-to-xml');
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), fixture('golden.xml'));
  assert.equal(response.headers.get('X-Row-Count'), '9');
  assert.equal(response.headers.get('X-Preflight-Error-Count'), '1');
  assert.equal(response.headers.get('X-Preflight-Warning-Count'), '0');
});

test('converter xml-to-excel returns the golden rows', async () => {
  const response = await convert('golden.xml', fixture('golden.xml'), 'xml-to-excel');
  assert.equal(response.status, 200);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()) as unknown as ExcelJS.Buffer);
  const rows: string[][] = [];
  workbook.worksheets[0].eachRow((row) => rows.push([String(row.getCell(1).value), String(row.getCell(2).value)]));
  // The converter reads a digit-only key as decimal ("123" -> 0x7B), unlike the binary writer.
  const toXmlKey = (key: string) => (key === '123' ? '0x0000007B' : key);
  // golden.xml holds LF where the CSV had CRLF (A006): the excel-to-xml direction drops the CR.
  const toXmlText = (text: string) => text.replace(/\r\n/g, '\n');
  assert.deepEqual(rows, [
    ['Key', 'Translated Text'],
    ...golden.entries.map((entry) => [toXmlKey(entry.instance_id), toXmlText(entry.text)]),
  ]);
});
