// W9-07d-char: today's answers of the three dictionary upload routes, recorded from unchanged route code
// (tests/fixtures/routes/ingest-routes.expected.json): exact status, content type and body bytes, plus the source,
// import run, translation, version and suggestion rows and the queued jobs after the call. What the ingest itself does
// to each status is pinned in dictionary-ingest.db.test.ts and dictionary-ingest-protection.db.test.ts.
// Regenerate (only from unchanged route code) with:
//   UPDATE_INGEST_ROUTES_FIXTURE=1 npm run test:db
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { asc } from 'drizzle-orm';
import { db } from '@/db';
import { lot51StringSources, sourceImportRuns, translations, translationSuggestions, translationVersions } from '@/db/schema';
import { POST as ingestSource } from '../../app/api/ingest/source/route';
import { POST as ingestTranslation } from '../../app/api/ingest/translation/route';
import { POST as ingestVietnameseSimple } from '../../app/api/ingest/vietnamese-simple/route';
import { registerTestDatabaseHooks } from './harness';
import { recordQueuedJobs } from './queue-recorder';
import { englishText, seedIngestRows } from './seed-dictionary-ingest';

registerTestDatabaseHooks();
// Same raw-env defaults as dictionary-ingest.db.test.ts (the runner sets SKIP_ENV_VALIDATION).
process.env.DICTIONARY_REFERENCE_VECTOR_LOCALES ??= 'English';
process.env.DICTIONARY_REFERENCE_AUTO_INDEX_ON_UPLOAD ??= '0';
// The live app runs with NODE_ENV=production; error bodies differ in any other mode.
(process.env as Record<string, string>).NODE_ENV = 'production';

const FIXTURE = 'tests/fixtures/routes/ingest-routes.expected.json';
const UPDATE = process.env.UPDATE_INGEST_ROUTES_FIXTURE === '1';
const STARTED = Date.now() - 60_000;
const RUN_ID = '00000000-0000-4000-8000-00000000d001';
// The ids seedIngestRows gives to its first three rows, and one key that no row has.
const [APPROVED, HUMAN_EDITED, PENDING] = ['0x000000000000A050', '0x000000000000A051', '0x000000000000A052'];
const NEW_KEY = '0x000000000000A0F1';

type Handler = (request: Request) => Promise<Response>;
type Row = Record<string, unknown>;

const send = (handler: Handler, path: string) => (body: unknown) => async () => {
  await seedIngestRows((['approved', 'human_edited', 'pending'] as const).map((status) => ({ pack: 'BASE_GAME', status })));
  return handler(
    new Request(`http://localhost/api/ingest/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );
};
const source = send(ingestSource, 'source');
const translation = send(ingestTranslation, 'translation');
const simple = send(ingestVietnameseSimple, 'vietnamese-simple');

const row = (key: string, text: string, locale = 'English', pack = 'BASE_GAME'): Row => ({ Key: key, Pack: pack, Locale: locale, 'Source Text': text });
const simpleRow = (key: string, text: string): Row => ({ Key: key, 'Translated Text': text });
const NOT_JSON = '{ not json';
const tooMany = <T>(item: T) => Array.from({ length: 1_501 }, () => item);
const sourceRows = [
  row(APPROVED, `Changed ${englishText('approved')}`),
  row(` ${PENDING} `, englishText('pending')),
  row(NEW_KEY, 'New English source'),
];
const fullSnapshot = { fullSnapshot: true, shape: 'single', fileNames: ['strings.csv'] };

const CASES: Record<string, () => Promise<Response>> = {
  'source merge': source({ rows: sourceRows }),
  'source chunk of a run': source({ rows: sourceRows, importRunId: RUN_ID, chunkIndex: 1, totalChunks: 2 }),
  'source full snapshot': source({
    rows: sourceRows, importRunId: RUN_ID, chunkIndex: 1, totalChunks: 1, mode: 'merge_mark_missing', snapshot: fullSnapshot,
  }),
  'source full snapshot without its metadata': source({ rows: sourceRows, mode: 'merge_mark_missing' }),
  'source drops rows without a key or text': source({ rows: [row('', 'No key'), row(NEW_KEY, '  '), { Pack: 'BASE_GAME' }, sourceRows[2]] }),
  'source only rows without a key or text': source({ rows: [row(' ', 'No key'), row(NEW_KEY, '')] }),
  'source row without a pack': source({ rows: [row(NEW_KEY, 'New English source', 'English', ' ')] }),
  'source too many rows': source({ rows: tooMany(sourceRows[2]) }),
  'source no rows field': source({}),
  'source invalid JSON': source(NOT_JSON),

  'translation upload': translation({
    rows: [
      row(APPROVED, 'Bản nhập đã duyệt', 'Vietnamese'),
      row(HUMAN_EDITED, 'Bản nhập đã sửa', 'Vietnamese'),
      row(PENDING, 'Bản nhập đang chờ', 'Vietnamese'),
      row(NEW_KEY, 'Skipped English row'),
    ],
    chunkIndex: 1,
    totalChunks: 3,
  }),
  'translation only English rows': translation({ rows: [sourceRows[2]] }),
  // Unlike the other two routes, this one refuses a row without text.
  'translation row without text': translation({ rows: [row(PENDING, 'Bản nhập', 'Vietnamese'), row(NEW_KEY, ' ', 'Vietnamese')] }),
  'translation empty rows': translation({ rows: [] }),
  'translation too many rows': translation({ rows: tooMany(row(PENDING, 'Bản nhập', 'Vietnamese')) }),
  'translation invalid JSON': translation(NOT_JSON),

  'simple upload': simple({
    rows: [
      simpleRow(APPROVED, 'Bản nhập đã duyệt'),
      simpleRow(HUMAN_EDITED, 'Bản nhập đã sửa'),
      simpleRow(PENDING, 'Bản nhập đang chờ'),
      simpleRow(NEW_KEY, 'Không có nguồn'),
    ],
    importRunId: RUN_ID,
    chunkIndex: 2,
    totalChunks: 2,
  }),
  'simple upload full snapshot': simple({ rows: [simpleRow(PENDING, 'Bản nhập đang chờ')], importRunId: RUN_ID, mode: 'full_snapshot' }),
  'simple drops rows without a key or text': simple({ rows: [null, 'text', simpleRow('', 'x'), simpleRow(NEW_KEY, ' '), simpleRow(PENDING, 'Bản nhập')] }),
  'simple only rows without a key or text': simple({ rows: [null, simpleRow(PENDING, '')] }),
  'simple unknown mode': simple({ rows: [simpleRow(PENDING, 'Bản nhập')], mode: 'merge' }),
  'simple too many rows': simple({ rows: tooMany(simpleRow(PENDING, 'Bản nhập')) }),
  'simple no rows field': simple({}),
  'simple invalid JSON': simple(NOT_JSON),
};

// A time written by the call becomes a mark, and a random id a number in order of appearance, the same in body and rows.
function mask(text: string, ids: Map<string, string>): string {
  return text
    .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g, (time) => (Date.parse(time) >= STARTED ? '<now>' : time))
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => {
      if (id === RUN_ID) return id;
      if (!ids.has(id)) ids.set(id, `<id-${ids.size + 1}>`);
      return ids.get(id)!;
    });
}

async function written() {
  const sources = await db.select().from(lot51StringSources).orderBy(asc(lot51StringSources.instanceId), asc(lot51StringSources.lang));
  const rows = await db.select().from(translations).orderBy(asc(translations.id));
  return {
    sources: sources.map(({ id, instanceId, pack, lang, value, sourceLifecycle, lastImportRunId, lastImportState }) => ({
      id, instanceId, pack, lang, value, sourceLifecycle, lastImportRunId, lastImportState,
    })),
    translations: rows.map(({ id, sourceId, instanceId, dlcTag, englishText: english, vietnameseText, status, version, lastEditedBy }) => ({
      id, sourceId, instanceId, dlcTag, englishText: english, vietnameseText, status, version, lastEditedBy,
    })),
    sourceImportRuns: await db.select().from(sourceImportRuns).orderBy(asc(sourceImportRuns.createdAt)),
    translationVersions: await db.select().from(translationVersions).orderBy(asc(translationVersions.id)),
    translationSuggestions: await db.select().from(translationSuggestions).orderBy(asc(translationSuggestions.id)),
    queuedJobs: await recordQueuedJobs(),
  };
}

assert.equal(FIXTURE, 'tests/fixtures/routes/ingest-routes.expected.json');
const expected: Record<string, unknown> = UPDATE
  ? {}
  : JSON.parse(readFileSync('tests/fixtures/routes/ingest-routes.expected.json', 'utf8')).cases;
const recorded: Record<string, unknown> = {};

after(() => {
  if (!UPDATE) return;
  const missing = Object.keys(CASES).filter((name) => !(name in recorded));
  if (missing.length) throw new Error(`fixture not written, cases not run: ${missing.join(', ')}`);
  writeFileSync(FIXTURE, `${JSON.stringify({ wave: 'W9-07d-char', cases: recorded }, null, 2)}\n`);
});

test('the route cases match the recorded fixture', { skip: UPDATE }, () => {
  assert.deepEqual(Object.keys(expected).sort(), Object.keys(CASES).sort());
});

for (const [name, run] of Object.entries(CASES)) {
  test(`${name}: status, bytes and rows match the recorded fixture`, async () => {
    const response = await run();
    const ids = new Map<string, string>();
    const outcome = {
      status: response.status,
      contentType: response.headers.get('content-type'),
      body: mask(await response.text(), ids),
      written: JSON.parse(mask(JSON.stringify(await written()), ids)),
    };
    recorded[name] = outcome;
    if (!UPDATE) assert.deepEqual(outcome, expected[name]);
  });
}
