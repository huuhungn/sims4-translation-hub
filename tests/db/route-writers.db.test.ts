// W3-10 route-level DB characterization (tests/fixtures/routes/route-writers.expected.json):
// the refusals that need a database: the 404 answers (and the registry refusal of the map route) of the scoped write
// handlers, which refuse only after a query; exact status, content type and body bytes, plus every sims_packs and
// sims_unmapped_dlcs row (an unrelated one of each is seeded first, so a stray update or delete shows). The DB-free
// answers are in tests/route-refusals.test.ts (W3-10a).
// The scoped handlers that write the protected tables themselves: `DELETE /api/dictionary/strings`
// (tests/db/dictionary-strings-route.db.test.ts) and `POST /api/workspace/migrate-imports` (W0-09b matrix,
// tests/db/approved-protection-approval.db.test.ts).
// Regenerate (only from unchanged route code) with:
//   UPDATE_ROUTE_WRITERS_FIXTURE=1 npm run test:db
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { asc } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { db } from '@/db';
import { simsPacks, simsUnmappedDlcs } from '@/db/schema';
import { DELETE as deletePack, PATCH as patchPack } from '../../app/api/packs/[id]/route';
import { POST as mapUnmappedDlc } from '../../app/api/packs/unmapped/[id]/map/route';
import { DELETE as deleteUnmappedDlc } from '../../app/api/packs/unmapped/[id]/route';
import { registerTestDatabaseHooks } from './harness';
import { SEED_EDITED_AT } from './seed-translation-statuses';

registerTestDatabaseHooks();

// The live app runs with NODE_ENV=production; error bodies differ in any other mode.
(process.env as Record<string, string>).NODE_ENV = 'production';

const FIXTURE = 'tests/fixtures/routes/route-writers.expected.json';
const UPDATE = process.env.UPDATE_ROUTE_WRITERS_FIXTURE === '1';
const MISSING_ID = '424242';

const params = (id: string) => ({ params: Promise.resolve({ id }) });

function request(method: string, path: string, body?: unknown): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
  });
}

const SEEDED_TIME = SEED_EDITED_AT.toISOString();

/** One pack and one unmapped DLC that no refusal case names. */
async function seedUnrelatedRows() {
  await db.insert(simsPacks).values({
    packCode: 'SP98',
    packType: 'stuff_pack',
    name: 'Unrelated test pack',
    slug: 'unrelated-test-pack',
    steamAppId: 9999002,
    createdAt: SEED_EDITED_AT,
    updatedAt: SEED_EDITED_AT,
  });
  await db
    .insert(simsUnmappedDlcs)
    .values({ steamAppId: 9999003, name: 'Unrelated unmapped DLC', lastSeenAt: SEED_EDITED_AT, createdAt: SEED_EDITED_AT, updatedAt: SEED_EDITED_AT });
}

async function seedUnmappedDlc() {
  const [row] = await db
    .insert(simsUnmappedDlcs)
    .values({ steamAppId: 9999001, name: 'Unmapped test DLC', lastSeenAt: SEED_EDITED_AT, createdAt: SEED_EDITED_AT, updatedAt: SEED_EDITED_AT })
    .returning();
  return row;
}

const CASES: Record<string, () => Promise<Response>> = {
  'PATCH /api/packs/[id] missing pack': () =>
    patchPack(request('PATCH', `/api/packs/${MISSING_ID}`, { name: 'Pack' }), params(MISSING_ID)),
  'DELETE /api/packs/[id] missing pack': () => deletePack(request('DELETE', `/api/packs/${MISSING_ID}`), params(MISSING_ID)),
  'POST /api/packs/unmapped/[id]/map missing DLC': () =>
    mapUnmappedDlc(request('POST', `/api/packs/unmapped/${MISSING_ID}/map`, { packCode: 'EP01' }), params(MISSING_ID)),
  'POST /api/packs/unmapped/[id]/map pack code not in the registry, no pack type': async () => {
    const dlc = await seedUnmappedDlc();
    return mapUnmappedDlc(
      request('POST', `/api/packs/unmapped/${dlc.id}/map`, { packCode: 'ZZ99' }),
      params(String(dlc.id)),
    );
  },
  'DELETE /api/packs/unmapped/[id] missing DLC': () =>
    deleteUnmappedDlc(request('DELETE', `/api/packs/unmapped/${MISSING_ID}`), params(MISSING_ID)),
};

/** Every sims_packs and sims_unmapped_dlcs row; a time is kept only when it is still the seeded one. */
async function packTables() {
  const keep = (row: Record<string, unknown>) =>
    Object.fromEntries(
      Object.entries(row).map(([key, value]) => [
        key,
        value instanceof Date ? (value.toISOString() === SEEDED_TIME ? SEEDED_TIME : '<changed>') : value,
      ]),
    );
  const [packs, unmapped] = await Promise.all([
    db.select().from(simsPacks).orderBy(asc(simsPacks.id)),
    db.select().from(simsUnmappedDlcs).orderBy(asc(simsUnmappedDlcs.id)),
  ]);
  return { simsPacks: packs.map(keep), simsUnmappedDlcs: unmapped.map(keep) };
}

assert.equal(FIXTURE, 'tests/fixtures/routes/route-writers.expected.json');
const expected: Record<string, unknown> = UPDATE
  ? {}
  : JSON.parse(readFileSync('tests/fixtures/routes/route-writers.expected.json', 'utf8')).cases;
const recorded: Record<string, unknown> = {};

after(() => {
  if (!UPDATE) return;
  const missing = Object.keys(CASES).filter((name) => !(name in recorded));
  if (missing.length) throw new Error(`fixture not written, cases not run: ${missing.join(', ')}`);
  const cases = Object.fromEntries(Object.keys(CASES).map((name) => [name, recorded[name]]));
  writeFileSync(FIXTURE, `${JSON.stringify({ wave: 'W3-10', cases }, null, 2)}\n`);
});

test('the DB refusal cases match the recorded fixture', { skip: UPDATE }, () => {
  assert.deepEqual(Object.keys(expected).sort(), Object.keys(CASES).sort());
});

for (const [name, run] of Object.entries(CASES)) {
  test(`${name}: status, bytes and row changes match the recorded fixture`, async () => {
    await seedUnrelatedRows();
    const result = await run();
    // A refusal: nothing written (the tables hold the unrelated rows and any row the case seeded first).
    const outcome = {
      status: result.status,
      contentType: result.headers.get('content-type'),
      body: await result.text(),
      packTables: await packTables(),
    };
    assert.ok(result.status >= 400, `${name} answered ${result.status}`);
    recorded[name] = outcome;
    if (!UPDATE) assert.deepEqual(outcome, expected[name]);
  });
}
