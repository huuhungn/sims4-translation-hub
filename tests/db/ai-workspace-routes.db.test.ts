// W9-07a characterization (tests/fixtures/routes/ai-workspace-routes.expected.json), recorded before the wave moved the
// logic of these three routes into services: `GET /api/ai/context-preview` (services/ai-context-preview.service),
// `GET /api/ai/debug-bundle` (services/ai-debug-bundle.service) and `GET`/`POST /api/workspace/queue-status`
// (services/workspace/queue-status.service). Each case calls the handler directly and pins status, content type and body (key order
// included), plus the rows it can write: the AI placeholders queue-status marks as failed, the translations beside
// them, and the retrieval traces. A value that changes per run is replaced by a mark: a time other than a seeded one,
// a latency or age (`...Ms`), and a stack trace.
// Regenerate (only from unchanged route code) with:
//   UPDATE_AI_WORKSPACE_ROUTES_FIXTURE=1 npm run test:db
import './eval-replay-env'; // first: gives lib/env its schema defaults (the long-running threshold, the timeouts)
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { Worker, type Job } from 'bullmq';
import { asc } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { db } from '@/db';
import { ragRetrievalTraces, translations, translationSuggestions } from '@/db/schema';
import {
  getEvaluationQueue,
  getRedisConnection,
  getWorkspaceAiGenerationQueue,
  getWorkspaceBatchTranslateQueue,
} from '@/lib/queue';
import { GET as contextPreview } from '../../app/api/ai/context-preview/route';
import { GET as debugBundle } from '../../app/api/ai/debug-bundle/route';
import { GET as queueStatus, POST as queueStatusPost } from '../../app/api/workspace/queue-status/route';
import { registerTestDatabaseHooks } from './harness';
import { seedTranslations, spend } from './seed';
import { SEED_EDITED_AT } from './seed-translation-statuses';

registerTestDatabaseHooks();

// The live app runs with NODE_ENV=production; error bodies differ in any other mode.
(process.env as Record<string, string>).NODE_ENV = 'production';

const FIXTURE = 'tests/fixtures/routes/ai-workspace-routes.expected.json';
const UPDATE = process.env.UPDATE_AI_WORKSPACE_ROUTES_FIXTURE === '1';
const MISSING_ID = 424242;
const SEEDED_DAY = SEED_EDITED_AT.toISOString().slice(0, 10);

const at = (seconds: number) => new Date(SEED_EDITED_AT.getTime() + seconds * 1000);
const get = (path: string) => new NextRequest(`http://localhost${path}`);
const post = (body: string) => new NextRequest('http://localhost/api/workspace/queue-status', { method: 'POST', body });

function stable(value: unknown, key = ''): unknown {
  if (value instanceof Date) return stable(value.toISOString());
  if (Array.isArray(value)) return value.map((item) => stable(item));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, stable(item, name)]));
  }
  if (typeof value === 'number' && key.endsWith('Ms') && key !== 'longRunningWarningMs') return '<ms>';
  if (typeof value === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(value) && !value.startsWith(SEEDED_DAY)) return '<time>';
  return value;
}

type Suggestion = Partial<typeof translationSuggestions.$inferInsert>;

async function seedRows(count: number, overrides: (index: number) => Partial<typeof translations.$inferInsert> = () => ({})) {
  return seedTranslations(
    Array.from({ length: count }, (_, index) => ({
      instanceId: `0x${String(index + 1).padStart(16, '0')}`,
      englishText: `Route text ${index + 1}`,
      vietnameseText: `Bản dịch ${index + 1}`,
      createdAt: SEED_EDITED_AT,
      updatedAt: at(index),
      ...overrides(index),
    })),
  );
}

async function seedSuggestion(translationId: number, overrides: Suggestion) {
  spend(1);
  const [row] = await db
    .insert(translationSuggestions)
    .values({ translationId, suggestedText: '', source: 'ai', createdAt: SEED_EDITED_AT, updatedAt: SEED_EDITED_AT, ...overrides })
    .returning();
  return row;
}

type AnyQueue = { name: string; add(name: string, data: never, options: object): Promise<unknown> };
let jobSecond = 0;

const addJob = (queue: AnyQueue, jobId: string, data: object, options: object = {}) =>
  queue.add('job', data as never, { jobId, attempts: 1, timestamp: at((jobSecond += 1)).getTime(), ...options });

/** Adds a job, takes it as a worker does and ends it with `finish` (none leaves it active). */
async function takeJob(queue: AnyQueue, jobId: string, data: object, finish?: (job: Job, token: string) => Promise<unknown>) {
  await addJob(queue, jobId, data);
  const worker = new Worker(queue.name, null, { connection: getRedisConnection(), autorun: false });
  try {
    const job = (await worker.getNextJob('test-token', { block: false })) as Job;
    assert.equal(job.id, jobId);
    if (finish) await finish(job, 'test-token');
  } finally {
    await worker.close();
  }
  // The list is sorted by time: keep two finished jobs apart.
  await new Promise((resolve) => setTimeout(resolve, 5));
}

const complete = (job: Job, token: string) => job.moveToCompleted('done', token, false);
const fail = (message: string) => (job: Job, token: string) => job.moveToFailed(new Error(message), token, false);

/** One row per way an item gets its state; the last row is never tracked. Returns the tracked ids. */
async function seedQueue(): Promise<number[]> {
  jobSecond = 0;
  const [enriched, ready, failed, orphan, waiting, delayedA, delayedB, evalFailed, evalActive, regenerating, longRunning, live, untracked] =
    await seedRows(13, (index) => (index === 3 ? { status: 'approved' } : {}));
  const evaluation = getEvaluationQueue() as AnyQueue;
  const generation = getWorkspaceAiGenerationQueue() as AnyQueue;
  const batch = getWorkspaceBatchTranslateQueue() as AnyQueue;

  const done = await seedSuggestion(enriched.id, { suggestedText: 'Gợi ý một', completedAt: at(20) });
  await takeJob(generation, `workspace-ai-suggestion-${done.id}`, { translationId: enriched.id, suggestionId: done.id }, complete);
  await seedSuggestion(ready.id, { suggestedText: 'Gợi ý hai', completedAt: at(21), createdBy: 'seed-editor' });
  await seedSuggestion(failed.id, { status: 'failed', completedAt: at(22) });
  await seedSuggestion(orphan.id, { status: 'processing' });
  await takeJob(generation, 'workspace-ai-suggestion-9001', { translationId: regenerating.id }, complete);
  await seedSuggestion(regenerating.id, { status: 'processing', updatedAt: new Date() });

  await takeJob(evaluation, `eval-translation-${evalFailed.id}`, { translationId: evalFailed.id }, fail('Judge answered nothing.'));
  await takeJob(evaluation, `eval-translation-${untracked.id}`, { translationId: untracked.id }, fail('Never shown.'));
  await takeJob(batch, 'batch-translate-chunk-1', { translationIds: [untracked.id] }, complete);
  await takeJob(evaluation, `eval-translation-${evalActive.id}`, { translationId: evalActive.id });
  await takeJob(batch, 'batch-translate-chunk-2', { translationIds: [longRunning.id] }, async (job) => {
    await job.updateProgress({ stage: 'translating', completed: 1, total: 4 });
    await getRedisConnection().hset(`bull:${batch.name}:${job.id}`, 'processedOn', at(30).getTime());
  });
  await addJob(evaluation, `eval-translation-${waiting.id}`, { translationId: waiting.id });
  await addJob(batch, 'batch-translate-chunk-3', { translationIds: [delayedA.id, delayedB.id] }, { delay: 1e11 });
  const placeholder = await seedSuggestion(live.id, { status: 'processing' });
  await addJob(generation, `workspace-ai-suggestion-${placeholder.id}`, { translationId: live.id, suggestionId: placeholder.id });
  await seedSuggestion(untracked.id, { suggestedText: 'Không hiện', completedAt: at(23) });

  return [enriched, ready, failed, orphan, waiting, delayedA, delayedB, evalFailed, evalActive, regenerating, longRunning, live].map((row) => row.id);
}

/** Three rows share an instance id, in two packs and one scope key; the second has suggestions and two traces. */
async function seedBundle() {
  const rows = await seedRows(3, (index) => ({
    instanceId: '0x00000000000000AA',
    dlcTag: ['BASE_GAME', 'EP01', 'EP02'][index],
    sourceScopeKind: 'pack',
    sourceScopeKey: ['BASE_GAME', 'EP01', 'SCOPE_KEY'][index],
    candidates: index === 1 ? [' Ứng viên A ', '', 'Ứng viên B'] : [],
  }));
  await seedSuggestion(rows[1].id, { suggestedText: ' Gợi ý ', completedAt: at(20) });
  await seedSuggestion(rows[1].id, { suggestedText: 'Gợi ý', completedAt: at(21), createdAt: at(1) });
  spend(2);
  await db.insert(ragRetrievalTraces).values(
    [40, 50].map((second) => ({
      action: `seeded_${second}`,
      translationId: rows[1].id,
      retrievalVersion: 'seed',
      queryHash: `hash-${second}`,
      createdAt: at(second),
    })),
  );
  return rows;
}

const CASES: Record<string, () => Promise<Response>> = {
  'GET context-preview non-numeric id': () => contextPreview(get('/api/ai/context-preview?translationId=abc')),
  'GET context-preview missing id': () => contextPreview(get(`/api/ai/context-preview?translationId=${MISSING_ID}`)),
  'GET context-preview without id, no translation': () => contextPreview(get('/api/ai/context-preview')),
  'GET context-preview by id': async () => {
    const rows = await seedBundle();
    return contextPreview(get(`/api/ai/context-preview?translationId=${rows[1].id}`));
  },
  'GET context-preview without id gives the last updated row': async () => {
    await seedBundle();
    return contextPreview(get('/api/ai/context-preview'));
  },
  'GET debug-bundle without parameters': () => debugBundle(get('/api/ai/debug-bundle')),
  'GET debug-bundle blank instanceId': () => debugBundle(get('/api/ai/debug-bundle?instanceId=%20')),
  'GET debug-bundle missing id': () => debugBundle(get(`/api/ai/debug-bundle?translationId=${MISSING_ID}`)),
  'GET debug-bundle missing instanceId': () => debugBundle(get('/api/ai/debug-bundle?instanceId=0xDEAD')),
  'GET debug-bundle instanceId of several rows': async () => {
    await seedBundle();
    return debugBundle(get('/api/ai/debug-bundle?instanceId=0x00000000000000AA'));
  },
  'GET debug-bundle instanceId and scope key': async () => {
    await seedBundle();
    return debugBundle(get('/api/ai/debug-bundle?instanceId=0x00000000000000AA&pack=SCOPE_KEY'));
  },
  'GET debug-bundle instanceId and pack, with options and traces': async () => {
    await seedBundle();
    return debugBundle(get('/api/ai/debug-bundle?instanceId=0x00000000000000AA&pack=EP01'));
  },
  'GET debug-bundle by id': async () => {
    const rows = await seedBundle();
    return debugBundle(get(`/api/ai/debug-bundle?translationId=${rows[0].id}`));
  },
  'GET queue-status nothing queued': () => queueStatus(get('/api/workspace/queue-status')),
  'GET queue-status without tracked ids': async () => {
    await seedQueue();
    return queueStatus(get('/api/workspace/queue-status'));
  },
  'GET queue-status with tracked ids': async () => {
    const ids = await seedQueue();
    return queueStatus(get(`/api/workspace/queue-status?translationIds=x,0,-1,${ids[0]},${ids.join(',')}`));
  },
  'POST queue-status with tracked ids': async () => {
    const ids = await seedQueue();
    return queueStatusPost(post(JSON.stringify({ translationIds: ids })));
  },
  'POST queue-status unreadable body means no tracked ids': async () => {
    await seedQueue();
    return queueStatusPost(post('{not json'));
  },
  'POST queue-status keeps the first 250 tracked ids': async () => {
    const [row] = await seedRows(1);
    await seedSuggestion(row.id, { suggestedText: 'Quá giới hạn', completedAt: at(20) });
    return queueStatusPost(post(JSON.stringify({ translationIds: [...Array.from({ length: 250 }, (_, i) => MISSING_ID + i), row.id] })));
  },
};

async function writableRows() {
  const [suggestions, rows, traces] = await Promise.all([
    db.select().from(translationSuggestions).orderBy(asc(translationSuggestions.id)),
    db
      .select({
        id: translations.id,
        status: translations.status,
        version: translations.version,
        vietnameseText: translations.vietnameseText,
        updatedAt: translations.updatedAt,
      })
      .from(translations)
      .orderBy(asc(translations.id)),
    db.select({ id: ragRetrievalTraces.id, action: ragRetrievalTraces.action }).from(ragRetrievalTraces).orderBy(asc(ragRetrievalTraces.id)),
  ]);
  return { suggestions, translations: rows, traces };
}

assert.equal(FIXTURE, 'tests/fixtures/routes/ai-workspace-routes.expected.json');
const expected: Record<string, unknown> = UPDATE
  ? {}
  : JSON.parse(readFileSync('tests/fixtures/routes/ai-workspace-routes.expected.json', 'utf8')).cases;
const recorded: Record<string, unknown> = {};

after(() => {
  if (!UPDATE) return;
  const missing = Object.keys(CASES).filter((name) => !(name in recorded));
  if (missing.length) throw new Error(`fixture not written, cases not run: ${missing.join(', ')}`);
  writeFileSync(FIXTURE, `${JSON.stringify({ wave: 'W9-07a', cases: recorded }, null, 2)}\n`);
});

test('the ai and workspace route cases match the recorded fixture', { skip: UPDATE }, () => {
  assert.deepEqual(Object.keys(expected).sort(), Object.keys(CASES).sort());
});

for (const [name, run] of Object.entries(CASES)) {
  test(`${name}: status, body and written rows match the recorded fixture`, async () => {
    const response = await run();
    const outcome = stable({
      status: response.status,
      contentType: response.headers.get('content-type'),
      body: JSON.parse(await response.text()),
      rows: await writableRows(),
    });
    recorded[name] = outcome;
    if (UPDATE) return;
    assert.deepEqual(outcome, expected[name]);
    assert.equal(JSON.stringify(outcome), JSON.stringify(expected[name]), 'same values, other key order');
  });
}
