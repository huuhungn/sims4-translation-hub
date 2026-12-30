// W9-07c characterization (tests/fixtures/routes/knowledge-prompts-routes.expected.json), merged before the wave moves
// the logic of these three routes into services: `GET /api/knowledge/wiki-runs`, `GET /api/knowledge/wiki-runs/[id]`
// and `GET`/`POST /api/prompts`. Each case calls the handler directly and pins status, content type and body (key order
// included), the requests sent to the Fandom wiki (answered by a stub, so no test leaves this PC) and the prompt rows,
// the only rows these routes write. A time other than a seeded one is replaced by a mark.
// Regenerate (only from unchanged route code) with:
//   UPDATE_KNOWLEDGE_PROMPTS_ROUTES_FIXTURE=1 npm run test:db
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { after, beforeEach, test } from 'node:test';
import { asc, eq } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { db } from '@/db';
import { gameKnowledgeBase, gameKnowledgeSourceObservations, promptTemplates, sourceImportRuns } from '@/db/schema';
import { EMBEDDING_VECTOR_DIMENSIONS } from '@/lib/embedding-config';
import { GET as listWikiRuns } from '../../app/api/knowledge/wiki-runs/route';
import { GET as getWikiRun } from '../../app/api/knowledge/wiki-runs/[id]/route';
import { GET as listPrompts, POST as savePrompt } from '../../app/api/prompts/route';
import { registerTestDatabaseHooks } from './harness';
import { spend } from './seed';
import { SEED_EDITED_AT } from './seed-translation-statuses';

registerTestDatabaseHooks();

// The live app runs with NODE_ENV=production; error bodies differ in any other mode.
(process.env as Record<string, string>).NODE_ENV = 'production';

const FIXTURE = 'tests/fixtures/routes/knowledge-prompts-routes.expected.json';
const UPDATE = process.env.UPDATE_KNOWLEDGE_PROMPTS_ROUTES_FIXTURE === '1';
const SEEDED_DAY = SEED_EDITED_AT.toISOString().slice(0, 10);

const at = (seconds: number) => new Date(SEED_EDITED_AT.getTime() + seconds * 1000);
const wikiTime = (seconds: number) => at(seconds).toISOString().replace('.000Z', 'Z');
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function stable(value: unknown, key = ''): unknown {
  if (value instanceof Date) return stable(value.toISOString());
  if (Array.isArray(value)) return value.map((item) => stable(item));
  if (value && typeof value === 'object') {
    const entries = Object.entries(value);
    // Both come from a GROUP BY without ORDER BY.
    if (key === 'byState' || key === 'byContextKind') entries.sort(([a], [b]) => (a < b ? -1 : 1));
    return Object.fromEntries(entries.map(([name, item]) => [name, stable(item, name)]));
  }
  if (typeof value === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value) && !value.startsWith(SEEDED_DAY)) return '<time>';
  return value;
}

// The stub for `fetch`: `wiki.main` answers the namespace 0 request, `wiki.all` the other one.
type Change = Record<string, unknown>;
type WikiAnswer = { status?: number; body: unknown };
const changes = (...recentchanges: unknown[]): WikiAnswer => ({ body: { query: { recentchanges } } });
const NO_CHANGES = { main: changes(), all: changes() };
let wiki: { main: WikiAnswer; all: WikiAnswer } = NO_CHANGES;
let requests: unknown[] = [];

globalThis.fetch = (async (input, init) => {
  const url = String(input);
  requests.push({ url, headers: init?.headers, cache: init?.cache, abortable: Boolean(init?.signal) });
  const { status = 200, body } = new URL(url).searchParams.has('rcnamespace') ? wiki.main : wiki.all;
  return new Response(JSON.stringify(body), { status });
}) as typeof fetch;

beforeEach(() => {
  wiki = NO_CHANGES;
  requests = [];
});

const change = (title: string, seconds: number, revid: number, ns = 0): Change => ({ title, timestamp: wikiTime(seconds), revid, ns });

type Run = Partial<typeof sourceImportRuns.$inferInsert>;
type Knowledge = Partial<typeof gameKnowledgeBase.$inferInsert>;
type Observation = Partial<typeof gameKnowledgeSourceObservations.$inferInsert>;

/** Run `n` gets id `uuid(n)` and is created `n` minutes after the seeded time. */
async function seedRuns(runs: Run[]) {
  spend(runs.length);
  await db.insert(sourceImportRuns).values(
    runs.map((run, index) => ({
      id: uuid(index + 1),
      sourceKind: 'knowledge',
      scopeKey: 'knowledge:wiki',
      processedCount: (index + 1) * 10,
      createdAt: at((index + 1) * 60),
      updatedAt: at((index + 1) * 60 + 1),
      ...run,
    })),
  );
}

async function seedKnowledge(rows: Knowledge[]) {
  spend(rows.length);
  await db.insert(gameKnowledgeBase).values(
    rows.map((row, index) => ({
      sourceType: 'wiki',
      sourceKey: `wiki:Page ${index + 1}`,
      title: `Page ${index + 1}`,
      summary: `Summary ${index + 1}`,
      createdAt: SEED_EDITED_AT,
      updatedAt: at(index),
      ...row,
    })),
  );
}

async function seedObservations(rows: Observation[]) {
  spend(rows.length);
  await db.insert(gameKnowledgeSourceObservations).values(
    rows.map((row, index) => ({
      sourceKey: `wiki:Page ${index + 1}`,
      sourceLabel: 'sims_fandom_api',
      sourceMode: 'api_full',
      title: `Page ${index + 1}`,
      summary: `Observed ${index + 1}`,
      observedAt: SEED_EDITED_AT,
      updatedAt: at(index),
      ...row,
    })),
  );
}

const delta = (since: string, more: object = {}) => ({
  sourceLabel: 'sims_fandom_api', apiMode: 'delta', coverageStatus: 'delta', namespaceScope: 'main', since, pageCount: 2, chunkCount: 5, ...more,
});

/** One run per badge and bucket, two deltas in one group, five delta groups, and three runs the route filters out. */
const seedAllRuns = () =>
  seedRuns([
    { summary: { sourceLabel: 'local_xml_dump', dumpTimestamp: '2026-01-01T00:00:00Z', pageCount: 7 } },
    { summary: { sourceLabel: 'sims_fandom_api', apiMode: 'full', maxRevisionId: 90 } },
    { summary: { sourceLabel: 'sims_fandom_api', apiMode: 'full', coverageStatus: 'complete', supersededBy: uuid(2) } },
    { summary: delta('a', { maxRevisionId: 100, maxRevisionTimestamp: wikiTime(1) }) },
    { summary: delta('a', { maxRevisionId: 101, maxRevisionTimestamp: wikiTime(2) }), receivedCount: 4, insertedCount: 3, changedCount: 2, unchangedCount: 1 },
    { summary: delta('b'), pendingVectorRefresh: true },
    { summary: { sourceLabel: 'sims_fandom_api_fanon', apiMode: 'delta', coverageStatus: 'delta', dumpTimestamp: '2026-01-01T12:00:00Z' } },
    { summary: { sourceLabel: 'sims_fandom_api', apiMode: 'delta' } },
    { summary: { sourceLabel: 'other', coverageStatus: 'limited' }, mode: 'merge_mark_missing', missingCount: 6 },
    { summary: [] as never },
    { sourceKind: 'strings' },
    { scopeKey: 'knowledge:tuning' },
  ]);

/** Four source labels with 4, 3, 2 and 1 active rows, so the orders by row count have no ties. */
async function seedKnowledgeMix() {
  const api = { canonicalSourceLabel: 'sims_fandom_api', sourceConfidence: 'api_current', wikiRevisionId: 50, wikiRevisionTimestamp: at(0) };
  await seedKnowledge([
    { ...api, embedding: new Array(EMBEDDING_VECTOR_DIMENSIONS).fill(0.5) },
    { ...api, wikiRevisionTimestamp: at(-600) },
    { ...api, wikiRevisionId: 60, wikiRevisionTimestamp: at(7200), title: 'Page 1', knowledgeLifecycle: 'missing' },
    api,
    api,
    { sourceConfidence: 'dump_fallback', lastImportRunId: uuid(1) },
    { sourceConfidence: 'dump_fallback', lastImportRunId: uuid(1) },
    { sourceConfidence: 'dump_fallback', lastImportRunId: uuid(1) },
    { canonicalSourceLabel: 'sims_fandom_api_fanon', sourceConfidence: 'fanon_reference', wikiRevisionTimestamp: at(9999) },
    { canonicalSourceLabel: 'sims_fandom_api_fanon', sourceConfidence: 'fanon_reference' },
    {},
    { sourceType: 'tuning', title: 'buff_Test', sourceKey: 'buff_Test' },
  ]);
}

const list = (query = '') => listWikiRuns(new NextRequest(`http://localhost/api/knowledge/wiki-runs${query}`));
const detail = (id: string, query = '') =>
  getWikiRun(new NextRequest(`http://localhost/api/knowledge/wiki-runs/${id}${query}`), { params: Promise.resolve({ id }) });
const save = (body: object) =>
  savePrompt(new Request('http://localhost/api/prompts', { method: 'POST', body: JSON.stringify(body) }));

/** The list with knowledge rows whose latest revision is the seeded time, and `main` as the recent wiki changes. */
async function listBehind(...main: Change[]) {
  await seedRuns([{ summary: { sourceLabel: 'local_xml_dump' } }]);
  await seedKnowledgeMix();
  // The archived row counts for the latest revision too: take it out, so the seeded time is the latest.
  await db.update(gameKnowledgeBase).set({ wikiRevisionTimestamp: at(-1) }).where(eq(gameKnowledgeBase.knowledgeLifecycle, 'missing'));
  wiki = { main: changes(...main), all: changes() };
  return list();
}

/** One run with its counters only in the knowledge rows, and rows of another run beside it. */
async function seedRunRows() {
  await seedRuns([{ summary: { sourceLabel: 'sims_fandom_api' } }, {}]);
  const revision = { wikiRevisionId: 70, wikiRevisionTimestamp: at(5) };
  await seedKnowledge([
    { lastImportRunId: uuid(1), lastImportState: 'inserted', contextKind: 'trait', summary: 'x'.repeat(300), ...revision },
    { lastImportRunId: uuid(1), lastImportState: 'inserted', sourceUrl: 'https://sims.fandom.com/wiki/Page_2', chunkIndex: 1, totalChunks: 2 },
    { lastImportRunId: uuid(1), lastImportState: 'changed', canonicalSourceLabel: 'sims_fandom_api', canonicalSourceMode: 'api_full', sourceConfidence: 'api_current' },
    { lastImportRunId: uuid(1), sourceType: 'tuning', title: 'Page tuning' },
    { lastImportRunId: uuid(2), ...revision, wikiRevisionId: 99 },
    { title: 'Unrelated', sourceKey: 'wiki:Unrelated', sourceUrl: 'https://sims.fandom.com/wiki/page_9' },
    { title: 'Other', sourceKey: 'wiki:Other' },
  ]);
  await seedObservations([
    { summary: 'y'.repeat(300), wikiRevisionId: 70, wikiRevisionTimestamp: at(5), contextKind: 'trait' },
    { sourceLabel: 'local_xml_dump', sourceMode: 'dump', coverageState: 'absent_in_complete_source' },
    { title: 'Unrelated', sourceKey: 'wiki:Unrelated', sourceUrl: 'https://sims.fandom.com/wiki/page_9' },
    { title: 'Other', sourceKey: 'wiki:Other' },
  ]);
}

async function seedPrompts() {
  spend(2);
  await db.insert(promptTemplates).values(
    ['model-b', 'model-a'].map((modelName, index) => ({
      id: uuid(index + 1),
      modelName,
      evaluationPrompt: `Evaluate as ${modelName}`,
      fallbackPrompt: `Translate as ${modelName}`,
      createdAt: SEED_EDITED_AT,
      updatedAt: at(1),
    })),
  );
}

const CASES: Record<string, () => Promise<Response>> = {
  'GET wiki-runs limit out of range': () => list('?limit=0'),
  'GET wiki-runs non-numeric limit': () => list('?limit=abc'),
  'GET wiki-runs empty database': () => list(),
  'GET wiki-runs default groups': async () => {
    await seedAllRuns();
    await seedKnowledgeMix();
    await seedObservations([{}, {}, {}, { coverageState: 'incomplete_source' }, { coverageState: 'incomplete_source' }, { sourceLabel: 'local_xml_dump' }]);
    return list();
  },
  'GET wiki-runs limit cuts the groups': async () => {
    await seedAllRuns();
    return list('?limit=2');
  },
  'GET wiki-runs with superseded runs': async () => {
    await seedAllRuns();
    return list('?includeSuperseded=yes');
  },
  'GET wiki-runs with superseded runs and a limit': async () => {
    await seedAllRuns();
    return list('?includeSuperseded=1&limit=8');
  },
  'GET wiki-runs unknown includeSuperseded value means no': async () => {
    await seedAllRuns();
    return list('?includeSuperseded=0');
  },
  'GET wiki-runs freshness up to date': () => listBehind(change('Page 1', 0, 50), change('Page 2', 300, 50)),
  'GET wiki-runs freshness five minutes behind': () => listBehind(change('Page 1', 300, 50)),
  'GET wiki-runs freshness behind': () => listBehind(change('Page 1', 301, 50)),
  'GET wiki-runs freshness needs a delta, with stale and other-namespace pages': async () => {
    await seedAllRuns();
    await seedKnowledge([
      { title: 'Fresh', sourceKey: 'wiki:Fresh', wikiRevisionId: 50, wikiRevisionTimestamp: at(0) },
      { title: 'Old revision', sourceKey: 'wiki:Old revision', wikiRevisionId: 49, wikiRevisionTimestamp: at(0) },
      { title: 'Old time', sourceKey: 'wiki:Old time', wikiRevisionId: 50, wikiRevisionTimestamp: at(-1) },
      { title: 'No revision', sourceKey: 'wiki:No revision' },
      { title: 'Gone', sourceKey: 'wiki:Gone', knowledgeLifecycle: 'missing', wikiRevisionId: 50, wikiRevisionTimestamp: at(0) },
    ]);
    wiki = {
      main: changes(
        change('New page/Sub & more', 3601, 51),
        change('Fresh', 0, 50),
        change('Old revision', 0, 50),
        change('Old time', 0, 50),
        { title: 'No revision', timestamp: wikiTime(0) },
        change('Gone', 0, 50),
        change('Sixth', 0, 50),
        { title: 'No time' },
        'not an object',
      ),
      all: changes(...[0, 1, 2, 4, 6, 10, 14, 112].map((ns) => change(`Namespace ${ns}`, 10, 1, ns)), { title: 'No namespace', timestamp: wikiTime(1) }),
    };
    return list();
  },
  'GET wiki-runs freshness when the wiki answers 503': async () => {
    await seedKnowledgeRow();
    wiki = { main: { status: 503, body: {} }, all: changes() };
    return list();
  },
  'GET wiki-runs freshness when the wiki answers no object': async () => {
    await seedKnowledgeRow();
    wiki = { main: { body: null }, all: { body: { query: [] } } };
    return list();
  },
  'GET wiki-run invalid id': () => detail('abc'),
  'GET wiki-run missing id': () => detail(uuid(404)),
  'GET wiki-run id of another scope': async () => {
    await seedRuns([{ scopeKey: 'knowledge:tuning' }]);
    return detail(uuid(1));
  },
  'GET wiki-run without rows or summary': async () => {
    await seedRuns([{}]);
    return detail(uuid(1));
  },
  'GET wiki-run counters and samples from the rows': async () => {
    await seedRunRows();
    return detail(uuid(1), '?title=%20');
  },
  'GET wiki-run counters and samples from the summary': async () => {
    await seedRunRows();
    await db.update(sourceImportRuns).set({
      summary: {
        stateCounts: { inserted: 12 },
        contextKindCounts: { trait: 9, unknown: 3 },
        maxRevisionId: 71,
        maxRevisionTimestamp: wikiTime(9),
        sampleImportedPages: [
          {
            title: 'Sample', sourceKey: 'wiki:Sample', sourceUrl: 'https://sims.fandom.com/wiki/Sample', canonicalSourceLabel: 'sims_fandom_api',
            canonicalSourceMode: 'api_full', sourceConfidence: 'api_current', revisionId: 5, revisionTimestamp: wikiTime(3), contextKind: 'trait',
            chunkIndex: 1, totalChunks: 3, lifecycleState: 'inserted', summaryPreview: 'Preview',
          },
          { title: 'Older keys', wikiRevisionId: 6, wikiRevisionTimestamp: wikiTime(4), knowledgeLifecycle: 'missing', lastImportState: 'changed', summary: 'Summary' },
          'not an object',
        ],
      },
    }).where(eq(sourceImportRuns.id, uuid(1)));
    return detail(uuid(1));
  },
  'GET wiki-run context counts only in the summary': async () => {
    await seedRunRows();
    await db.update(sourceImportRuns).set({ summary: { contextKindCounts: { trait: 9 } } }).where(eq(sourceImportRuns.id, uuid(1)));
    return detail(uuid(1));
  },
  'GET wiki-run title lookup': async () => {
    await seedRunRows();
    return detail(uuid(1), '?title=%20PAGE%20');
  },
  'GET wiki-run title lookup without a match': async () => {
    await seedRunRows();
    return detail(uuid(1), '?title=nothing');
  },
  'GET prompts empty': () => listPrompts(),
  'GET prompts': async () => {
    await seedPrompts();
    return listPrompts();
  },
  'POST prompts new model': async () => {
    await seedPrompts();
    return save({ modelName: 'model-c', evaluationPrompt: 'Evaluate it now', fallbackPrompt: 'Translate it now', extra: 1 });
  },
  'POST prompts existing model': async () => {
    await seedPrompts();
    return save({ modelName: 'model-a', evaluationPrompt: 'Evaluate it now', fallbackPrompt: 'Translate it now' });
  },
  'POST prompts model name the column refuses': async () => {
    await seedPrompts();
    return save({ modelName: 'm'.repeat(256), evaluationPrompt: 'Evaluate it now', fallbackPrompt: 'Translate it now' });
  },
};

const seedKnowledgeRow = () => seedKnowledge([{ wikiRevisionId: 50, wikiRevisionTimestamp: at(0) }]);

const promptRows = () =>
  db
    .select({
      modelName: promptTemplates.modelName,
      evaluationPrompt: promptTemplates.evaluationPrompt,
      fallbackPrompt: promptTemplates.fallbackPrompt,
      createdAt: promptTemplates.createdAt,
      updatedAt: promptTemplates.updatedAt,
    })
    .from(promptTemplates)
    .orderBy(asc(promptTemplates.modelName));

assert.equal(FIXTURE, 'tests/fixtures/routes/knowledge-prompts-routes.expected.json');
const expected: Record<string, unknown> = UPDATE
  ? {}
  : JSON.parse(readFileSync('tests/fixtures/routes/knowledge-prompts-routes.expected.json', 'utf8')).cases;
const recorded: Record<string, unknown> = {};

after(() => {
  if (!UPDATE) return;
  const missing = Object.keys(CASES).filter((name) => !(name in recorded));
  if (missing.length) throw new Error(`fixture not written, cases not run: ${missing.join(', ')}`);
  writeFileSync(FIXTURE, `${JSON.stringify({ wave: 'W9-07c', cases: recorded }, null, 2)}\n`);
});

test('the knowledge and prompts route cases match the recorded fixture', { skip: UPDATE }, () => {
  assert.deepEqual(Object.keys(expected).sort(), Object.keys(CASES).sort());
});

for (const [name, run] of Object.entries(CASES)) {
  test(`${name}: status, body, wiki requests and prompt rows match the recorded fixture`, async () => {
    const response = await run();
    const outcome = stable({
      status: response.status,
      contentType: response.headers.get('content-type'),
      body: JSON.parse(await response.text()),
      requests,
      prompts: await promptRows(),
    });
    recorded[name] = outcome;
    if (UPDATE) return;
    assert.deepEqual(outcome, expected[name]);
    assert.equal(JSON.stringify(outcome), JSON.stringify(expected[name]), 'same values, other key order');
  });
}
