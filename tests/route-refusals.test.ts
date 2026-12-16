// W3-10 refusal characterization (no DB): the refusals of every write handler in an `app/api` route file that imports
// `@/db` or `drizzle-orm`, before W9-07a-c thins those routes. Most answer 400; invalid JSON and some invalid ids answer
// 500 today, and that is pinned too. Each case calls the handler directly and pins
// the exact status, content type and body bytes in tests/fixtures/routes/refusals.expected.json. Every case refuses
// before the first query, so the dead DATABASE_URL of `npm test` is never reached. The 404 answers need a database:
// tests/db/route-writers.db.test.ts (W3-10b). Regenerate the fixture (only from unchanged route code) with:
//   UPDATE_ROUTE_REFUSALS_FIXTURE=1 npm test
// Write handlers with no refusal path: `POST /api/debug/seed` and `POST /api/workspace/migrate-imports` (no input),
// `POST /api/workspace/queue-status` (an unreadable body means "no tracked ids").
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { NextRequest } from 'next/server';
import { DELETE as deleteDictionaryStrings } from '../app/api/dictionary/strings/route';
import { POST as ingestLookup } from '../app/api/ingest/lookup/route';
import { DELETE as deletePack, PATCH as patchPack } from '../app/api/packs/[id]/route';
import { POST as mapUnmappedDlc } from '../app/api/packs/unmapped/[id]/map/route';
import { DELETE as deleteUnmappedDlc } from '../app/api/packs/unmapped/[id]/route';
import { POST as savePrompt } from '../app/api/prompts/route';

// The live app runs with NODE_ENV=production; the 500 bodies differ (a stack trace) in any other mode.
(process.env as Record<string, string>).NODE_ENV = 'production';

const FIXTURE = 'tests/fixtures/routes/refusals.expected.json';
const UPDATE = process.env.UPDATE_ROUTE_REFUSALS_FIXTURE === '1';

type Params = { params: Promise<{ id: string }> };
const params = (id: string): Params => ({ params: Promise.resolve({ id }) });

function request(method: string, path: string, body?: string): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method,
    body,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
  });
}

const json = (value: unknown) => JSON.stringify(value);
const NOT_JSON = '{not json';

const CASES: Record<string, () => Promise<Response>> = {
  'DELETE /api/dictionary/strings empty body': () =>
    deleteDictionaryStrings(request('DELETE', '/api/dictionary/strings', json({}))),
  'DELETE /api/dictionary/strings empty rows': () =>
    deleteDictionaryStrings(request('DELETE', '/api/dictionary/strings', json({ rows: [] }))),
  'DELETE /api/dictionary/strings deleteAll false without rows': () =>
    deleteDictionaryStrings(request('DELETE', '/api/dictionary/strings', json({ deleteAll: false }))),
  'DELETE /api/dictionary/strings blank instanceId': () =>
    deleteDictionaryStrings(
      request('DELETE', '/api/dictionary/strings', json({ rows: [{ instanceId: ' ', dlcTag: 'BASE_GAME' }] })),
    ),
  'DELETE /api/dictionary/strings invalid JSON': () =>
    deleteDictionaryStrings(request('DELETE', '/api/dictionary/strings', NOT_JSON)),

  'POST /api/ingest/lookup empty body': () => ingestLookup(request('POST', '/api/ingest/lookup', json({}))),
  'POST /api/ingest/lookup empty items': () => ingestLookup(request('POST', '/api/ingest/lookup', json({ items: [] }))),
  'POST /api/ingest/lookup blank instanceId': () =>
    ingestLookup(request('POST', '/api/ingest/lookup', json({ items: [{ instanceId: '  ' }] }))),
  'POST /api/ingest/lookup invalid JSON': () => ingestLookup(request('POST', '/api/ingest/lookup', NOT_JSON)),

  'PATCH /api/packs/[id] non-numeric id': () =>
    patchPack(request('PATCH', '/api/packs/abc', json({ name: 'Pack' })), params('abc')),
  'PATCH /api/packs/[id] zero id': () => patchPack(request('PATCH', '/api/packs/0', json({ name: 'Pack' })), params('0')),
  'PATCH /api/packs/[id] unknown pack type': () =>
    patchPack(request('PATCH', '/api/packs/1', json({ packType: 'not_a_pack_type' })), params('1')),
  'PATCH /api/packs/[id] blank name': () => patchPack(request('PATCH', '/api/packs/1', json({ name: ' ' })), params('1')),
  'PATCH /api/packs/[id] invalid JSON': () => patchPack(request('PATCH', '/api/packs/1', NOT_JSON), params('1')),

  'DELETE /api/packs/[id] non-numeric id': () => deletePack(request('DELETE', '/api/packs/abc'), params('abc')),
  'DELETE /api/packs/[id] negative id': () => deletePack(request('DELETE', '/api/packs/-1'), params('-1')),

  'POST /api/packs/unmapped/[id]/map non-numeric id': () =>
    mapUnmappedDlc(request('POST', '/api/packs/unmapped/abc/map', json({ packCode: 'EP01' })), params('abc')),
  'POST /api/packs/unmapped/[id]/map missing packCode': () =>
    mapUnmappedDlc(request('POST', '/api/packs/unmapped/1/map', json({})), params('1')),
  'POST /api/packs/unmapped/[id]/map unknown pack type': () =>
    mapUnmappedDlc(
      request('POST', '/api/packs/unmapped/1/map', json({ packCode: 'EP01', packType: 'not_a_pack_type' })),
      params('1'),
    ),
  'POST /api/packs/unmapped/[id]/map invalid JSON': () =>
    mapUnmappedDlc(request('POST', '/api/packs/unmapped/1/map', NOT_JSON), params('1')),

  'DELETE /api/packs/unmapped/[id] non-numeric id': () =>
    deleteUnmappedDlc(request('DELETE', '/api/packs/unmapped/abc'), params('abc')),

  'POST /api/prompts empty body': () => savePrompt(request('POST', '/api/prompts', json({}))),
  'POST /api/prompts short prompts': () =>
    savePrompt(
      request('POST', '/api/prompts', json({ modelName: 'model', evaluationPrompt: 'short', fallbackPrompt: 'short' })),
    ),
  'POST /api/prompts invalid JSON': () => savePrompt(request('POST', '/api/prompts', NOT_JSON)),
};

async function capture(response: Response) {
  return {
    status: response.status,
    contentType: response.headers.get('content-type'),
    body: await response.text(),
  };
}

assert.equal(FIXTURE, 'tests/fixtures/routes/refusals.expected.json');
const expected: Record<string, unknown> = UPDATE
  ? {}
  : JSON.parse(readFileSync('tests/fixtures/routes/refusals.expected.json', 'utf8')).cases;
const recorded: Record<string, unknown> = {};

after(() => {
  if (!UPDATE) return;
  const missing = Object.keys(CASES).filter((name) => !(name in recorded));
  if (missing.length) throw new Error(`fixture not written, cases not run: ${missing.join(', ')}`);
  const cases = Object.fromEntries(Object.keys(CASES).map((name) => [name, recorded[name]]));
  writeFileSync(FIXTURE, `${JSON.stringify({ wave: 'W3-10', cases }, null, 2)}\n`);
});

test('the refusal cases match the recorded fixture', { skip: UPDATE }, () => {
  assert.deepEqual(Object.keys(expected).sort(), Object.keys(CASES).sort());
});

for (const [name, run] of Object.entries(CASES)) {
  test(`${name}: refused with the recorded status and bytes`, async () => {
    const outcome = await capture(await run());
    recorded[name] = outcome;
    assert.ok(outcome.status >= 400, `${name} answered ${outcome.status}`);
    if (!UPDATE) assert.deepEqual(outcome, expected[name]);
  });
}
