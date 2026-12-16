// W3-10 route-level DB characterization of `DELETE /api/dictionary/strings`, the one scoped route handler that writes
// `translations` itself (W9-07b thins it). Both branches are pinned on seeded rows of every status: delete-all detaches
// every translation that has a `source_id` (approved and human_edited rows included) and deletes every Lot 51 source
// row; the scoped branch does that only for the matched source rows. The response bytes and every changed translation
// column are recorded in tests/fixtures/routes/dictionary-strings.expected.json. Regenerate (only from unchanged route
// code) with:
//   UPDATE_DICTIONARY_STRINGS_ROUTE_FIXTURE=1 npm run test:db
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { asc, eq } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { db } from '@/db';
import { lot51StringSources, translations } from '@/db/schema';
import { DELETE } from '../../app/api/dictionary/strings/route';
import { registerTestDatabaseHooks } from './harness';
import { SEED_EDITED_AT, seedTranslationStatuses } from './seed-translation-statuses';

registerTestDatabaseHooks();

const FIXTURE = 'tests/fixtures/routes/dictionary-strings.expected.json';
const UPDATE = process.env.UPDATE_DICTIONARY_STRINGS_ROUTE_FIXTURE === '1';
const PROTECTED = ['approved', 'human_edited'];

type Seeded = Awaited<ReturnType<typeof seedRouteRows>>;

/** One translation per status, each linked to its own English source row, plus one unlinked source in another pack. */
async function seedRouteRows() {
  const { rows } = await seedTranslationStatuses();
  const sources = await db
    .insert(lot51StringSources)
    .values([
      ...rows.map((row, index) => ({
        instanceId: row.instanceId,
        instanceIdShort: row.instanceId.slice(-8),
        value: `Source text ${index + 1}`,
        pack: 'BASE_GAME',
        lang: 'English',
        contentHash: `content-hash-${index + 1}`,
        sourceHash: `source-hash-${index + 1}`,
      })),
      {
        instanceId: '0xffffffffffffffff',
        instanceIdShort: 'ffffffff',
        value: 'Unlinked source text',
        pack: 'EP01',
        lang: 'English',
        contentHash: 'content-hash-unlinked',
        sourceHash: 'source-hash-unlinked',
      },
    ])
    .returning();
  for (const [index, row] of rows.entries()) {
    await db
      .update(translations)
      .set({ sourceId: sources[index].id, sourceContentHashAtLastEdit: `content-hash-${index + 1}`, updatedAt: SEED_EDITED_AT })
      .where(eq(translations.id, row.id));
  }
  const byStatus = Object.fromEntries(rows.map((row) => [row.status, row]));
  return { rows, sources, byStatus };
}

const CASES: Record<string, (seeded: Seeded) => unknown> = {
  'delete-all': () => ({ deleteAll: true }),
  // Matches the approved row's source (no locale: every language) and the pending row's source (locale given); the
  // human_edited row's instance id is named with the wrong pack, so its source stays.
  scoped: (seeded) => ({
    rows: [
      { instanceId: seeded.byStatus.approved.instanceId, dlcTag: 'BASE_GAME' },
      { instanceId: seeded.byStatus.pending.instanceId, dlcTag: 'BASE_GAME', locale: 'English' },
      { instanceId: seeded.byStatus.human_edited.instanceId, dlcTag: 'EP01' },
    ],
  }),
  'scoped without a match': (seeded) => ({
    deleteAll: false,
    rows: [{ instanceId: seeded.byStatus.ai_translated.instanceId, dlcTag: 'EP01', locale: 'English' }],
  }),
};

const SEEDED_TIME = SEED_EDITED_AT.toISOString();

function normalize(value: unknown, names: Map<string, string>): unknown {
  if (value instanceof Date) return value.toISOString() === SEEDED_TIME ? SEEDED_TIME : '<now>';
  if (typeof value === 'string') return names.get(value) ?? value;
  if (Array.isArray(value)) return value.map((item) => normalize(item, names));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalize(item, names)]));
  }
  return value;
}

assert.equal(FIXTURE, 'tests/fixtures/routes/dictionary-strings.expected.json');
const expected: Record<string, unknown> = UPDATE
  ? {}
  : JSON.parse(readFileSync('tests/fixtures/routes/dictionary-strings.expected.json', 'utf8')).cases;
const recorded: Record<string, unknown> = {};

after(() => {
  if (!UPDATE) return;
  const missing = Object.keys(CASES).filter((name) => !(name in recorded));
  if (missing.length) throw new Error(`fixture not written, cases not run: ${missing.join(', ')}`);
  const cases = Object.fromEntries(Object.keys(CASES).map((name) => [name, recorded[name]]));
  writeFileSync(FIXTURE, `${JSON.stringify({ wave: 'W3-10', cases }, null, 2)}\n`);
});

test('the dictionary-strings cases match the recorded fixture', { skip: UPDATE }, () => {
  assert.deepEqual(Object.keys(expected).sort(), Object.keys(CASES).sort());
});

for (const [name, body] of Object.entries(CASES)) {
  test(`DELETE /api/dictionary/strings ${name}: response and row changes match the fixture`, async () => {
    const seeded = await seedRouteRows();
    const names = new Map<string, string>();
    for (const row of seeded.rows) names.set(row.instanceId, `<instance-${row.status}>`);
    for (const [index, source] of seeded.sources.entries()) {
      names.set(source.id, index < seeded.rows.length ? `<source-${seeded.rows[index].status}>` : '<source-unlinked>');
    }
    const before = await db.select().from(translations).orderBy(asc(translations.id));

    const response = await DELETE(
      new NextRequest('http://localhost/api/dictionary/strings', {
        method: 'DELETE',
        body: JSON.stringify(body(seeded)),
        headers: { 'content-type': 'application/json' },
      }),
    );

    const afterRows = new Map((await db.select().from(translations)).map((row) => [row.id, row]));
    const changed: Record<string, Record<string, unknown>> = {};
    for (const row of before) {
      const now = afterRows.get(row.id)!;
      const columns = Object.keys(now).filter(
        (key) => JSON.stringify(row[key as keyof typeof row]) !== JSON.stringify(now[key as keyof typeof now]),
      );
      changed[row.status] = Object.fromEntries(columns.sort().map((key) => [key, now[key as keyof typeof now]]));
      if (PROTECTED.includes(row.status)) {
        assert.equal(now.status, row.status, `${row.status} row changed status`);
        assert.equal(now.vietnameseText, row.vietnameseText, `${row.status} row changed vietnamese_text`);
      }
    }
    const remainingSources = await db.select({ id: lot51StringSources.id }).from(lot51StringSources);

    const outcome = normalize(
      {
        status: response.status,
        contentType: response.headers.get('content-type'),
        body: await response.text(),
        changedTranslationColumns: changed,
        // Sorted by name: source ids are random uuids.
        remainingSources: remainingSources.map((source) => names.get(source.id) ?? source.id).sort(),
      },
      names,
    );
    recorded[name] = outcome;
    if (!UPDATE) assert.deepEqual(outcome, expected[name]);
  });
}
