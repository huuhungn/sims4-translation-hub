// W3-10 route-level DB characterization (tests/fixtures/routes/route-writers.expected.json):
// - the refusals that need a database: the 404 answers (and the registry refusal of the map route) of the scoped write
//   handlers, which refuse only after a query; exact status, content type and body bytes. The DB-free answers are in
//   tests/route-refusals.test.ts (W3-10a).
// - `POST /api/debug/seed`, a scoped handler that writes `translations` itself: it re-points every row without a
//   project or file to the oldest project's first file, protected rows included (W8-07 deletes the route).
// The other scoped handlers that write the protected tables themselves: `DELETE /api/dictionary/strings`
// (tests/db/dictionary-strings-route.db.test.ts) and `POST /api/workspace/migrate-imports` (W0-09b matrix,
// tests/db/approved-protection-approval.db.test.ts).
// Regenerate (only from unchanged route code) with:
//   UPDATE_ROUTE_WRITERS_FIXTURE=1 npm run test:db
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { asc, count } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { db } from '@/db';
import { projectFiles, projects, simsPacks, simsUnmappedDlcs, translations } from '@/db/schema';
import { POST as seedDebugWorkspace } from '../../app/api/debug/seed/route';
import { DELETE as deletePack, PATCH as patchPack } from '../../app/api/packs/[id]/route';
import { POST as mapUnmappedDlc } from '../../app/api/packs/unmapped/[id]/map/route';
import { DELETE as deleteUnmappedDlc } from '../../app/api/packs/unmapped/[id]/route';
import { registerTestDatabaseHooks } from './harness';
import { seedTranslations } from './seed';
import { PROTECTED_STATUSES, SEED_EDITED_AT, SEED_EDITED_BY, SEEDED_STATUSES, seedTranslationStatuses } from './seed-translation-statuses';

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

async function seedUnmappedDlc() {
  const [row] = await db
    .insert(simsUnmappedDlcs)
    .values({ steamAppId: 9999001, name: 'Unmapped test DLC' })
    .returning();
  return row;
}

const CASES: Record<string, () => Promise<Response | Record<string, unknown>>> = {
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
  'POST /api/debug/seed on an empty database': () => debugSeedOutcome(false),
  'POST /api/debug/seed with a project and rows without one': () => debugSeedOutcome(true),
};

/** Seeds (optionally) a project with one row per status plus one orphan row per status, then calls the seed route. */
async function debugSeedOutcome(withRows: boolean) {
  const names = new Map<string, string>();
  if (withRows) {
    const { project, file } = await seedTranslationStatuses();
    names.set(project.id, '<project>').set(project.key, '<project-key>').set(project.name, '<project-name>');
    names.set(file.id, '<file>').set(file.slug, '<file-slug>').set(file.title, '<file-title>');
    await seedTranslations(
      SEEDED_STATUSES.map((status) => ({
        dlcTag: 'BASE_GAME',
        sourceScopeKind: 'pack' as const,
        status,
        vietnameseText: `Orphan ${status}`,
        lastEditedBy: SEED_EDITED_BY,
        lastEditedAt: SEED_EDITED_AT,
        updatedAt: SEED_EDITED_AT,
      })),
    );
  }
  const before = await db.select().from(translations).orderBy(asc(translations.id));
  const response = await seedDebugWorkspace();
  const body = await response.text();
  const [created] = await db.select().from(projects).orderBy(asc(projects.createdAt)).limit(1);
  const [createdFile] = await db.select().from(projectFiles).orderBy(asc(projectFiles.createdAt)).limit(1);
  names.set(created.id, names.get(created.id) ?? '<created-project>');
  names.set(createdFile.id, names.get(createdFile.id) ?? '<created-file>');
  const afterRows = new Map((await db.select().from(translations)).map((row) => [row.id, row]));
  const changedTranslationColumns = before.map((row) => {
    const now = afterRows.get(row.id)!;
    if (PROTECTED_STATUSES.includes(row.status)) {
      assert.equal(now.status, row.status, `${row.status} row changed status`);
      assert.equal(now.vietnameseText, row.vietnameseText, `${row.status} row changed vietnamese_text`);
    }
    const columns = Object.keys(now)
      .filter((key) => JSON.stringify(row[key as keyof typeof row]) !== JSON.stringify(now[key as keyof typeof now]))
      .sort();
    const values = Object.fromEntries(columns.map((key) => {
      const value = now[key as keyof typeof now];
      return [key, value instanceof Date ? '<now>' : names.get(String(value)) ?? value];
    }));
    return { status: row.status, orphan: row.projectId === null, changed: values };
  });
  const ids = /"id":"([0-9a-f-]{36})"/g;
  return {
    status: response.status,
    contentType: response.headers.get('content-type'),
    body: body.replace(ids, (match, id: string) => `"id":"${names.get(id) ?? id}"`)
      .replace(/"(key|name|slug|title)":"([^"]*)"/g, (match, key: string, value: string) => `"${key}":"${names.get(value) ?? value}"`),
    changedTranslationColumns,
  };
}

async function tableCounts() {
  const [[packs], [unmapped]] = await Promise.all([
    db.select({ total: count() }).from(simsPacks),
    db.select({ total: count() }).from(simsUnmappedDlcs),
  ]);
  return { simsPacks: packs.total, simsUnmappedDlcs: unmapped.total };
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
    const result = await run();
    let outcome: Record<string, unknown>;
    if (result instanceof Response) {
      // A refusal: nothing written (the counts include rows the case seeded first).
      outcome = {
        status: result.status,
        contentType: result.headers.get('content-type'),
        body: await result.text(),
        tableCounts: await tableCounts(),
      };
      assert.ok(result.status >= 400, `${name} answered ${result.status}`);
    } else {
      outcome = result;
    }
    recorded[name] = outcome;
    if (!UPDATE) assert.deepEqual(outcome, expected[name]);
  });
}
