import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseTabularArrayBuffer } from '../lib/tabular-upload';
import { parseDictionaryUploadPayload, parseSimpleVietnameseRows } from '../services/dictionary.service';

// Characterization of the DB-free dictionary parsers (tests F7) before `dictionary.service.ts` code moves: each sample
// file is read into rows, then goes through the service parser its upload uses. The source rows are mapped to the
// payload exactly as `app/api/ingest/source/route.ts` maps them. A change in `expected.json` is a behaviour change.
// Only the service parsers are pinned. The real upload reads files in the browser (`parseUploadCsv` and
// `buildParsedResult` in `components/UploadCenterPage.tsx`), which this test does not cover; `parseTabularArrayBuffer`
// is only the vehicle that turns the samples into rows, and the samples avoid the cases where it differs from the
// browser reader (runs of spaces in trimmed columns, HTML entities, wrong headers, short rows).

const dir = join(__dirname, 'fixtures', 'dictionary');
const expected = JSON.parse(readFileSync(join(dir, 'expected.json'), 'utf8')) as Record<string, unknown>;

async function readSheet(name: string, rawTextColumns?: string[]) {
  // Spelled out instead of join(dir, name): the text-assert ratchet resolves this form only.
  const bytes = readFileSync(join(__dirname, 'fixtures', 'dictionary', name));
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return parseTabularArrayBuffer({ buffer, filename: name, options: { rawTextColumns } });
}

async function parseSourceFile(name: string) {
  const sheet = await readSheet(name, ['Source Text']);
  const payload = sheet.rows.map((row) => ({
    instanceId: row.Key,
    pack: row.Pack,
    locale: row.Locale,
    value: row['Source Text'],
  }));
  return parseDictionaryUploadPayload(payload);
}

async function parseVietnameseFile(name: string) {
  const sheet = await readSheet(name);
  const rows = sheet.rows.map((row) => ({ Key: row.Key ?? '', 'Translated Text': row['Translated Text'] ?? '' }));
  return parseSimpleVietnameseRows(rows);
}

test('source dictionary CSV: keys, packs, locales, quoting and natural-key dedupe', async () => {
  assert.deepEqual(await parseSourceFile('source.csv'), expected['source.csv']);
});

test('simple Vietnamese TSV: tab delimiter, exact duplicates and key variants', async () => {
  assert.deepEqual(await parseVietnameseFile('vietnamese.tsv'), expected['vietnamese.tsv']);
});

test('simple Vietnamese CSV with a UTF-8 byte order mark', async () => {
  assert.deepEqual(await parseVietnameseFile('bom.csv'), expected['bom.csv']);
});

test('broken rows: missing key, missing or blank text, non-hex key', async () => {
  assert.deepEqual(await parseVietnameseFile('broken-row.csv'), expected['broken-row.csv']);
});

test('hex key spellings: prefix, case, decimal digits, 64-bit and short keys', async () => {
  assert.deepEqual(await parseVietnameseFile('hex-keys.csv'), expected['hex-keys.csv']);
});
