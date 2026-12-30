// W9-07b-char: today's answers of the routes that W9-07b thins, recorded from unchanged route code
// (tests/fixtures/routes/dictionary-ingest-packs-routes.expected.json): exact status, content type and body bytes, plus
// the sims_packs and sims_unmapped_dlcs rows and the number of projects and files after the call. A time written by the
// call itself is replaced by a mark.
// Pinned elsewhere: `DELETE /api/dictionary/strings` (dictionary-strings-route.db.test.ts) and the refusals of the write
// handlers (route-writers.db.test.ts, tests/route-refusals.test.ts).
// Regenerate (only from unchanged route code) with:
//   UPDATE_DICTIONARY_INGEST_PACKS_FIXTURE=1 npm run test:db
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { asc, count } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { db } from '@/db';
import {
  lot51StringSources,
  projectFiles,
  projects,
  simsPacks,
  simsUnmappedDlcs,
  sourceImportRuns,
  translationSuggestions,
} from '@/db/schema';
import { resolveDefaultWorkspaceAssignment } from '@/services/translation.service';
import { GET as getDictionaryStats } from '../../app/api/dictionary/stats/route';
import { POST as ingestLookup } from '../../app/api/ingest/lookup/route';
import { GET as listImportRuns } from '../../app/api/ingest/runs/route';
import { PATCH as patchPack } from '../../app/api/packs/[id]/route';
import { GET as listPacks } from '../../app/api/packs/route';
import { POST as mapUnmappedDlc } from '../../app/api/packs/unmapped/[id]/map/route';
import { DELETE as deleteUnmappedDlc } from '../../app/api/packs/unmapped/[id]/route';
import { GET as listUnmappedDlcs } from '../../app/api/packs/unmapped/route';
import { registerTestDatabaseHooks } from './harness';
import { seedTranslations } from './seed';

registerTestDatabaseHooks();

// The live app runs with NODE_ENV=production; error bodies differ in any other mode.
(process.env as Record<string, string>).NODE_ENV = 'production';

const UPDATE = process.env.UPDATE_DICTIONARY_INGEST_PACKS_FIXTURE === '1';
const STARTED = Date.now() - 60_000;

const at = (minute: number) => new Date(Date.UTC(2026, 0, 2, 3, minute));
const params = (id: string | number) => ({ params: Promise.resolve({ id: String(id) }) });

function request(method: string, path: string, body?: unknown): NextRequest {
  return new NextRequest(`http://localhost${path}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
  });
}

const maskNewTimes = (text: string) =>
  text.replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z/g, (time) => (Date.parse(time) >= STARTED ? '<now>' : time));

async function seedPacks() {
  const times = { createdAt: at(0), updatedAt: at(0) };
  await db.insert(simsPacks).values([
    { packCode: 'EP01', packType: 'expansion', name: 'Synced name', slug: 'synced-slug', steamAppId: 9990001, releaseDate: '2015-03-31', headerImage: 'synced.jpg', syncSource: 'steam', ...times },
    { packCode: 'GP01', packType: 'game_pack', name: 'Manual name', slug: 'manual-slug', steamAppId: 9990002, releaseDate: '2015-01-13', syncSource: 'manual', ...times },
    { packCode: 'SP01', packType: 'stuff_pack', name: 'Inactive pack', slug: 'inactive-pack', isActive: false, syncSource: 'steam', ...times },
  ]);
}

async function seedUnmappedDlcs() {
  const row = (n: number, releaseDate: string | null, seenMinute: number) => ({
    steamAppId: 9999000 + n,
    name: `Unmapped DLC ${n}`,
    releaseDate,
    headerImage: `unmapped-${n}.jpg`,
    lastSeenAt: at(seenMinute),
    createdAt: at(0),
    updatedAt: at(0),
  });
  // Listed newest release first, no date before that, and the last seen first on one date.
  return db
    .insert(simsUnmappedDlcs)
    .values([row(1, '2024-01-01', 1), row(2, '2025-01-01', 2), row(3, '2024-01-01', 3), row(4, null, 4)])
    .returning();
}

const mapFirstDlc = (body: unknown, idSuffix = '') => async () => {
  await seedPacks();
  const [dlc] = await seedUnmappedDlcs();
  return mapUnmappedDlc(request('POST', '/api/packs/unmapped/1/map', body), params(`${dlc.id}${idSuffix}`));
};

const packsList = (query: string) => async () => {
  await seedPacks();
  return listPacks(request('GET', `/api/packs${query}`));
};

const importRuns = (query: string, runs = 4) => async () => {
  await db.insert(sourceImportRuns).values(
    Array.from({ length: runs }, (_, n) => ({
      id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
      sourceKind: ['lot51', 'community', 'package'][n % 3],
      scopeKey: `scope-${n}`,
      pack: 'BASE_GAME',
      receivedCount: n,
      summary: { n },
      createdAt: at(n),
      updatedAt: at(n),
    })),
  );
  return listImportRuns(request('GET', `/api/ingest/runs${query}`));
};

/** Two translations of the default workspace, the first with two candidates; looked up as `items` of those two ids. */
const lookup = (items: (a: string, b: string) => unknown[]) => async () => {
  const { projectId, fileId } = await resolveDefaultWorkspaceAssignment();
  const [a, b] = await seedTranslations(
    ['BASE_GAME', 'EP01'].map((dlcTag) => ({ projectId, fileId, dlcTag, sourceScopeKind: 'pack' as const, sourceScopeKey: dlcTag })),
  );
  await db.insert(translationSuggestions).values(
    ['Một', 'Hai'].map((suggestedText) => ({ translationId: a.id, suggestedText, source: 'ai' as const, createdBy: 'seed' })),
  );
  return ingestLookup(request('POST', '/api/ingest/lookup', { items: items(a.instanceId, b.instanceId) }));
};

const CASES: Record<string, () => Promise<Response>> = {
  'GET /api/dictionary/stats empty': () => getDictionaryStats(),
  'GET /api/dictionary/stats two rows': async () => {
    await db.insert(lot51StringSources).values(
      ['a', 'b'].map((key) => ({
        instanceId: `0x000000000000000${key}`,
        instanceIdShort: `0000000${key}`,
        value: key,
        pack: 'BASE_GAME',
        lang: 'English',
        contentHash: key,
        sourceHash: key,
      })),
    );
    return getDictionaryStats();
  },

  'POST /api/ingest/lookup creates the default workspace': () =>
    ingestLookup(request('POST', '/api/ingest/lookup', { items: [{ instanceId: '0x1' }] })),
  // The count comes from the driver as a string, which the route turns into 0.
  'POST /api/ingest/lookup default pack, spaces and a repeated item': lookup((a) => [{ instanceId: ` ${a} ` }, { instanceId: a }]),
  'POST /api/ingest/lookup pack name': lookup((_a, b) => [{ instanceId: b, dlcTag: ' ep01 ' }]),
  // Ids and packs are matched as two lists, so a pair that nobody asked for is answered.
  'POST /api/ingest/lookup crossed pairs': lookup((a) => [{ instanceId: a, dlcTag: 'EP01' }, { instanceId: '0xdead' }]),
  'POST /api/ingest/lookup no match': lookup((a) => [{ instanceId: a, dlcTag: 'EP01' }]),

  'GET /api/ingest/runs default limit': importRuns('', 21),
  'GET /api/ingest/runs limit': importRuns('?limit=2'),
  'GET /api/ingest/runs source kinds': importRuns('?sourceKind=lot51,%20community&sourceKind=lot51&sourceKind='),
  'GET /api/ingest/runs unknown source kind': importRuns('?sourceKind=nothing'),
  'GET /api/ingest/runs zero limit': importRuns('?limit=0'),
  'GET /api/ingest/runs non-numeric limit': importRuns('?limit=abc'),

  'GET /api/packs': packsList(''),
  'GET /api/packs search': packsList('?q=ep0'),
  'GET /api/packs type and sort': packsList('?packType=game_pack&sort=name&direction=asc'),
  'GET /api/packs all types by type': packsList('?packType=all&sort=packType'),
  'GET /api/packs unknown type': packsList('?packType=not_a_pack_type'),
  'GET /api/packs unknown sort': packsList('?sort=id'),
  'PATCH /api/packs/[id] pack type': async () => {
    await seedPacks();
    return patchPack(request('PATCH', '/api/packs/1', { packType: 'kit' }), params(1));
  },

  'GET /api/packs/unmapped': async () => {
    await seedUnmappedDlcs();
    return listUnmappedDlcs();
  },
  'DELETE /api/packs/unmapped/[id]': async () => {
    const [dlc] = await seedUnmappedDlcs();
    return deleteUnmappedDlc(request('DELETE', '/api/packs/unmapped/1'), params(dlc.id));
  },
  'DELETE /api/packs/unmapped/[id] digits then letters': async () => {
    const [dlc] = await seedUnmappedDlcs();
    return deleteUnmappedDlc(request('DELETE', '/api/packs/unmapped/1abc'), params(`${dlc.id}abc`));
  },

  'POST /api/packs/unmapped/[id]/map new registry pack': mapFirstDlc({ packCode: 'EP02' }),
  'POST /api/packs/unmapped/[id]/map new registry pack, own values': mapFirstDlc({
    packCode: ' EP02 ',
    name: 'Own name',
    releaseDate: '2020-02-02',
    packType: 'kit',
  }),
  'POST /api/packs/unmapped/[id]/map code outside the registry': mapFirstDlc({ packCode: 'ZZ99', packType: 'unknown' }),
  'POST /api/packs/unmapped/[id]/map over a synced pack': mapFirstDlc({ packCode: 'EP01' }),
  'POST /api/packs/unmapped/[id]/map over a manual pack': mapFirstDlc({ packCode: 'GP01', name: 'Own name' }),
  'POST /api/packs/unmapped/[id]/map digits then letters': mapFirstDlc({ packCode: 'EP02' }, 'abc'),
};

async function tables() {
  const [packs, unmapped, [projectCount], [fileCount]] = await Promise.all([
    db.select().from(simsPacks).orderBy(asc(simsPacks.id)),
    db.select().from(simsUnmappedDlcs).orderBy(asc(simsUnmappedDlcs.id)),
    db.select({ n: count() }).from(projects),
    db.select({ n: count() }).from(projectFiles),
  ]);
  return JSON.parse(
    maskNewTimes(JSON.stringify({ simsPacks: packs, simsUnmappedDlcs: unmapped, projects: projectCount.n, projectFiles: fileCount.n })),
  );
}

const FIXTURE = 'tests/fixtures/routes/dictionary-ingest-packs-routes.expected.json';
assert.equal(FIXTURE, 'tests/fixtures/routes/dictionary-ingest-packs-routes.expected.json');
const expected: Record<string, unknown> = UPDATE
  ? {}
  : JSON.parse(readFileSync('tests/fixtures/routes/dictionary-ingest-packs-routes.expected.json', 'utf8')).cases;
const recorded: Record<string, unknown> = {};

after(() => {
  if (!UPDATE) return;
  const missing = Object.keys(CASES).filter((name) => !(name in recorded));
  if (missing.length) throw new Error(`fixture not written, cases not run: ${missing.join(', ')}`);
  writeFileSync(FIXTURE, `${JSON.stringify({ wave: 'W9-07b-char', cases: recorded }, null, 2)}\n`);
});

test('the route cases match the recorded fixture', { skip: UPDATE }, () => {
  assert.deepEqual(Object.keys(expected).sort(), Object.keys(CASES).sort());
});

for (const [name, run] of Object.entries(CASES)) {
  test(`${name}: status, bytes and rows match the recorded fixture`, async () => {
    const response = await run();
    const outcome = {
      status: response.status,
      contentType: response.headers.get('content-type'),
      body: maskNewTimes(await response.text()),
      tables: await tables(),
    };
    recorded[name] = outcome;
    if (!UPDATE) assert.deepEqual(outcome, expected[name]);
  });
}
