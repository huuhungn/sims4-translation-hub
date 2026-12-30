// Explicit approval characterization (W8-11a): the two routes where a person picks the text of a row. Both reach
// approveTranslationSuggestion and replace the text of any row, an approved or human_edited one included:
//   POST /api/workspace/suggestions/[id]/approve
//   POST /api/workspace/approved-consistency, through services/approved-consistency.service.ts
// Each case calls the route handler on seeded rows and records the answers and the rows it leaves in
// tests/fixtures/explicit-approve-routes.expected.json. W8-11b guards the automatic approve paths and keeps these.
// Regenerate the fixture (only when a reviewed behaviour change requires it):
//   UPDATE_EXPLICIT_APPROVE_FIXTURE=1 npm run test:db
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { asc } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { db } from '@/db';
import { auditLog, translationSuggestions, translations, translationVersions } from '@/db/schema';
import { TRANSLATION_STATUSES } from '@/types';
import { POST as applyConsistency } from '../../app/api/workspace/approved-consistency/route';
import { POST as approveSuggestion } from '../../app/api/workspace/suggestions/[id]/approve/route';
import { signedInHeaders } from '../_lib/signed-in';
import { registerTestDatabaseHooks } from './harness';
import { normalizeJobId, recordQueuedJobs } from './queue-recorder';
import { seedTranslations } from './seed';
import { SEED_EDITED_AT, SEED_EDITED_BY, seedTranslationStatuses } from './seed-translation-statuses';

registerTestDatabaseHooks();

// The live app runs with NODE_ENV=production; error bodies differ in any other mode.
(process.env as Record<string, string>).NODE_ENV = 'production';

const FIXTURE = 'tests/fixtures/explicit-approve-routes.expected.json';
const UPDATE = process.env.UPDATE_EXPLICIT_APPROVE_FIXTURE === '1';
const EDITOR = 'reviewer@test';

type Row = typeof translations.$inferSelect;
type Suggestion = typeof translationSuggestions.$inferInsert;
// The seeded rows by label, and the calls to make on them.
type Case = { rows: Record<string, Row>; run: () => Promise<unknown> };

async function request(path: string, body?: unknown): Promise<NextRequest> {
  return new NextRequest(`http://localhost${path}`, {
    method: 'POST',
    headers: { ...(await signedInHeaders()), 'content-type': 'application/json', 'x-editor-id': EDITOR },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const answer = async (response: Response) => ({ status: response.status, body: await response.json() });

const approve = async (id: number, body?: unknown) =>
  answer(await approveSuggestion(await request(`/api/workspace/suggestions/${id}/approve`, body), { params: Promise.resolve({ id: String(id) }) }));

const makeConsistent = async (key: string, vietnameseText: string) =>
  answer(await applyConsistency(await request('/api/workspace/approved-consistency', { key, vietnameseText })));

async function addSuggestion(row: Row, overrides: Partial<Suggestion> = {}) {
  const [suggestion] = await db
    .insert(translationSuggestions)
    .values({ translationId: row.id, suggestedText: `Gợi ý ${row.status}`, source: 'ai', ...overrides })
    .returning();
  return suggestion;
}

/** One English text with two approved variants, plus rows with that text that are not approved and one other text. */
async function consistencyRows(): Promise<Record<string, Row>> {
  const labels = {
    'approved, chosen text': { status: 'approved', vietnameseText: 'Bản chọn' },
    'approved, other text': { status: 'approved', vietnameseText: 'Bản khác' },
    'approved, other text, spaces around the source': { status: 'approved', vietnameseText: 'Bản khác', englishText: ' Shared label ' },
    'human_edited, other text': { status: 'human_edited', vietnameseText: 'Bản nháp' },
    'pending, other text': { status: 'pending', vietnameseText: 'Bản chờ' },
    'approved, other source text': { status: 'approved', vietnameseText: 'Bản khác', englishText: 'shared label' },
  } as const;
  const rows = await seedTranslations(Object.values(labels).map((values) => ({
    englishText: 'Shared label', lastEditedBy: SEED_EDITED_BY, lastEditedAt: SEED_EDITED_AT, ...values,
  })));
  return Object.fromEntries(Object.keys(labels).map((label, index) => [label, rows[index]]));
}

const CASES: Record<string, () => Promise<Case>> = {
  'POST /api/workspace/suggestions/[id]/approve per status': async () => {
    const seeded = await seedTranslationStatuses(TRANSLATION_STATUSES);
    const rows = Object.fromEntries(seeded.rows.map((row) => [row.status, row]));
    const suggestions: Array<Awaited<ReturnType<typeof addSuggestion>>> = [];
    for (const row of seeded.rows) suggestions.push(await addSuggestion(row));
    return {
      rows,
      run: async () => {
        const answers: Record<string, unknown> = {};
        for (const [index, row] of seeded.rows.entries()) answers[row.status] = await approve(suggestions[index].id);
        return answers;
      },
    };
  },
  'POST /api/workspace/suggestions/[id]/approve with a warning override reason': async () => {
    const { rows: [row] } = await seedTranslationStatuses(['approved']);
    const suggestion = await addSuggestion(row);
    return { rows: { approved: row }, run: () => approve(suggestion.id, { warningOverrideReason: 'Checked in the game.' }) };
  },
  'POST /api/workspace/suggestions/[id]/approve refusals': async () => {
    const { rows: [row] } = await seedTranslationStatuses(['approved']);
    const processing = await addSuggestion(row, { status: 'processing' });
    return {
      rows: { approved: row },
      run: async () => ({
        'missing suggestion': await approve(424242),
        'history id': await approve(-1),
        'suggestion not ready': await approve(processing.id),
      }),
    };
  },
  'POST /api/workspace/approved-consistency': async () => ({
    rows: await consistencyRows(),
    run: () => makeConsistent('Shared label', 'Bản chọn'),
  }),
  'POST /api/workspace/approved-consistency, text is no approved variant': async () => ({
    rows: await consistencyRows(),
    run: () => makeConsistent('Shared label', 'Bản nháp'),
  }),
};

const ISO_TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g;

// Stable form for the fixture: the seeded time stays, any other time becomes '<now>', timestamped job ids lose the
// timestamp, sequence-dependent seed values (project and file ids, instance ids, English texts) get names.
function normalize(value: unknown, names: Map<string, string>): unknown {
  if (value instanceof Date) value = value.toISOString();
  if (typeof value === 'string') {
    if (names.has(value)) return names.get(value);
    const text = value.replace(ISO_TIME, (time) => (time === SEED_EDITED_AT.toISOString() ? time : '<now>'));
    return text.startsWith('semantic-') ? normalizeJobId(text) : text;
  }
  if (Array.isArray(value)) return value.map((item) => normalize(item, names));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalize(item, names)]));
  }
  return value;
}

const readRows = () => db.select().from(translations).orderBy(asc(translations.id));

// The read keeps a path literal for the text-assert ratchet; this keeps it on the same file as the write.
assert.equal(FIXTURE, 'tests/fixtures/explicit-approve-routes.expected.json');
const expected: Record<string, unknown> = UPDATE
  ? {}
  : JSON.parse(readFileSync('tests/fixtures/explicit-approve-routes.expected.json', 'utf8')).cases;
const recorded: Record<string, unknown> = {};

after(() => {
  if (!UPDATE) return;
  const missing = Object.keys(CASES).filter((name) => !(name in recorded));
  if (missing.length) throw new Error(`fixture not written, cases not run: ${missing.join(', ')}`);
  writeFileSync(FIXTURE, `${JSON.stringify({ wave: 'W8-11a', cases: recorded }, null, 2)}\n`);
});

test('the fixture covers exactly these cases', { skip: UPDATE }, () => {
  assert.deepEqual(Object.keys(expected).sort(), Object.keys(CASES).sort());
});

for (const [name, seed] of Object.entries(CASES)) {
  test(`${name}: answers and rows match the fixture`, async () => {
    const { rows, run } = await seed();
    const names = new Map<string, string>();
    for (const [label, row] of Object.entries(rows)) {
      names.set(row.instanceId, `<instance ${label}>`);
      if (row.englishText.startsWith('English text ')) names.set(row.englishText, `<english ${label}>`);
      if (row.projectId) names.set(row.projectId, '<project>');
      if (row.fileId) names.set(row.fileId, '<file>');
    }
    const before = await readRows();
    const answers = await run();
    const now = new Map((await readRows()).map((row) => [row.id, row]));
    const label = new Map(Object.entries(rows).map(([key, row]) => [row.id, key]));

    recorded[name] = normalize({
      answers,
      // Per row: the columns the calls changed, with their new values.
      translations: Object.fromEntries(before.map((row) => {
        const after = now.get(row.id)!;
        const changed = (Object.keys(after) as Array<keyof Row>).filter((key) => JSON.stringify(row[key]) !== JSON.stringify(after[key]));
        return [label.get(row.id), Object.fromEntries(changed.sort().map((key) => [key, after[key]]))];
      })),
      translationVersions: await db.select().from(translationVersions).orderBy(asc(translationVersions.id)),
      translationSuggestions: await db.select().from(translationSuggestions).orderBy(asc(translationSuggestions.id)),
      auditLog: await db.select().from(auditLog).orderBy(asc(auditLog.id)),
      queuedJobs: await recordQueuedJobs(),
    }, names);
    if (!UPDATE) assert.deepEqual(recorded[name], expected[name]);
  });
}
