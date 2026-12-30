// W3-10 route-level DB characterization of `DELETE /api/dictionary/strings`, the one scoped route handler that writes
// `translations` itself (W9-07b moves its logic to services/dictionary-strings.service). Both branches are pinned on seeded rows of every status: delete-all detaches
// every translation that has a `source_id` (approved and human_edited rows included) and deletes every Lot 51 source
// row; the scoped branch does that only for the matched source rows (pack and, when given, locale; normalized spellings
// accepted). Protected rows without a source must stay untouched by both branches. The response bytes and every changed
// translation column are recorded in tests/fixtures/routes/dictionary-strings.expected.json. Regenerate (only from
// unchanged route code) with:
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
import { seedTranslations } from './seed';
import { SEED_EDITED_AT, SEED_EDITED_BY, seedTranslationStatuses } from './seed-translation-statuses';

registerTestDatabaseHooks();

const FIXTURE = 'tests/fixtures/routes/dictionary-strings.expected.json';
const UPDATE = process.env.UPDATE_DICTIONARY_STRINGS_ROUTE_FIXTURE === '1';
const PROTECTED = ['approved', 'human_edited'];

type Seeded = Awaited<ReturnType<typeof seedRouteRows>>;

/**
 * One translation per status, each linked to its own English source row; a German source for the approved and pending
 * instance ids, each linked to its own translation; one approved and one human_edited translation without a source;
 * plus one unlinked source in another pack. Every translation is labelled for the fixture.
 */
async function seedRouteRows() {
  const { file, rows } = await seedTranslationStatuses();
  const extra = await seedTranslations(
    (['approved', 'pending', 'approved', 'human_edited'] as const).map((status) => ({
      projectId: file.projectId,
      fileId: file.id,
      dlcTag: 'BASE_GAME',
      sourceScopeKind: 'pack' as const,
      status,
      vietnameseText: `Bản dịch thêm ${status}`,
      lastEditedBy: SEED_EDITED_BY,
      lastEditedAt: SEED_EDITED_AT,
      updatedAt: SEED_EDITED_AT,
    })),
  );
  const byStatus = Object.fromEntries(rows.map((row) => [row.status, row]));
  const german = [byStatus.approved, byStatus.pending];
  const source = (instanceId: string, lang: string, pack: string, key: string) => ({
    instanceId,
    instanceIdShort: instanceId.slice(-8),
    value: `Source text ${key}`,
    pack,
    lang,
    contentHash: `content-hash-${key}`,
    sourceHash: `source-hash-${key}`,
  });
  const sources = await db
    .insert(lot51StringSources)
    .values([
      ...rows.map((row) => source(row.instanceId, 'English', 'BASE_GAME', row.status)),
      ...german.map((row) => source(row.instanceId, 'German', 'BASE_GAME', `german-${row.status}`)),
      source('0xffffffffffffffff', 'English', 'EP01', 'unlinked'),
    ])
    .returning();
  const labels = new Map<number, string>(rows.map((row) => [row.id, row.status]));
  const sourceNames = new Map<string, string>();
  const links: Array<[number, string, string]> = [
    ...rows.map((row): [number, string, string] => [row.id, row.status, row.status]),
    [extra[0].id, 'german-approved', 'german-approved'],
    [extra[1].id, 'german-pending', 'german-pending'],
  ];
  for (const [index, [translationId, label, key]] of links.entries()) {
    labels.set(translationId, label);
    sourceNames.set(sources[index].id, `<source-${label}>`);
    await db
      .update(translations)
      .set({ sourceId: sources[index].id, sourceContentHashAtLastEdit: `content-hash-${key}`, updatedAt: SEED_EDITED_AT })
      .where(eq(translations.id, translationId));
  }
  sourceNames.set(sources[sources.length - 1].id, '<source-unlinked>');
  labels.set(extra[2].id, 'no source, approved').set(extra[3].id, 'no source, human_edited');
  return { rows, labels, sourceNames, byStatus };
}

const CASES: Record<string, (seeded: Seeded) => unknown> = {
  'delete-all': () => ({ deleteAll: true }),
  // Matches the approved row's sources (no locale: English and German) and the pending row's English source only (locale
  // given, in non-canonical pack and locale spellings); the human_edited row's instance id is named with the wrong pack,
  // so its source stays.
  scoped: (seeded) => ({
    rows: [
      { instanceId: seeded.byStatus.approved.instanceId, dlcTag: 'BASE_GAME' },
      { instanceId: seeded.byStatus.pending.instanceId, dlcTag: 'base game', locale: 'en-US' },
      { instanceId: seeded.byStatus.human_edited.instanceId, dlcTag: 'EP01' },
    ],
  }),
  // Wrong pack, then right instance and pack but a locale the instance has no source in.
  'scoped without a match': (seeded) => ({
    deleteAll: false,
    rows: [
      { instanceId: seeded.byStatus.ai_translated.instanceId, dlcTag: 'EP01', locale: 'English' },
      { instanceId: seeded.byStatus.ai_translated.instanceId, dlcTag: 'BASE_GAME', locale: 'German' },
    ],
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
    const names = new Map<string, string>(seeded.sourceNames);
    for (const row of seeded.rows) names.set(row.instanceId, `<instance-${row.status}>`);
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
      changed[seeded.labels.get(row.id)!] = Object.fromEntries(columns.sort().map((key) => [key, now[key as keyof typeof now]]));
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
