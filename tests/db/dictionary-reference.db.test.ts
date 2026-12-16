// Dictionary-reference characterization (W3-08): the reindex run lifecycle, the vector-index reset scopes and the
// failure record/list/clear/retry paths of services/dictionary-reference-memory.service.ts run on seeded sources,
// embedding rows (full-dimension vectors in the real vector column) and recorded queue jobs. Every outcome is
// recorded from today's code in tests/fixtures/dictionary-reference/*.expected.json, so a later change is a review item.
// Regenerate the fixtures (only when a reviewed behaviour change requires it):
//   UPDATE_DICTIONARY_REFERENCE_FIXTURE=1 npm run test:db
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { after, afterEach, beforeEach, test } from 'node:test';
import { Worker } from 'bullmq';
import { asc, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  dictionaryReferenceEmbeddings,
  dictionaryReferenceIndexFailures,
  dictionaryReferenceIndexRuns,
  lot51StringSources,
} from '@/db/schema';
import { EMBEDDING_VECTOR_DIMENSIONS } from '@/lib/embedding-config';
import { getJobCancellationRequest } from '@/lib/job-cancellation';
import {
  DICTIONARY_REFERENCE_INDEX_QUEUE_NAME,
  getDictionaryReferenceIndexQueue,
  getDictionaryReferenceReindexRunCancellationJobId,
  getRedisConnection,
} from '@/lib/queue';
import {
  applyDictionaryReferenceIndexBatchResult,
  clearDictionaryReferenceIndexFailures,
  getDictionaryReferenceReindexQueueActivity,
  listDictionaryReferenceIndexFailures,
  markDictionaryReferenceIndexRunRunning,
  markDictionaryReferenceIndexRunStopped,
  reindexDictionaryReferenceBatch,
  requestDictionaryReferenceReindexRunStop,
  resetDictionaryReferenceVectorIndex,
  resumeDictionaryReferenceReindexRun,
  retryDictionaryReferenceIndexFailures,
  scheduleDictionaryReferenceReindexAll,
  updateDictionaryReferenceIndexRunProgress,
} from '@/services/dictionary-reference-memory.service';
import { registerTestDatabaseHooks } from './harness';
import { recordQueuedJobs } from './queue-recorder';

// The runner sets SKIP_ENV_VALIDATION, so lib/env.ts hands back raw process.env without the schema defaults; the
// service reads these at call time. The model name lands in hashes and rows, so it is fixed, not inherited.
process.env.OLLAMA_EMBED_MODEL = 'w3-08-embed';
process.env.DICTIONARY_REFERENCE_VECTOR_LOCALES = 'English';
process.env.DICTIONARY_REFERENCE_REINDEX_BATCH_SIZE ??= '25';
process.env.DICTIONARY_REFERENCE_EMBED_TIMEOUT_MS ??= '60000';
process.env.OLLAMA_TIMEOUT_MS ??= '60000';
process.env.OLLAMA_RAG_MAX_CONCURRENT ??= '1';
process.env.OLLAMA_RAG_QUEUE_TIMEOUT_MS ??= '600000';

registerTestDatabaseHooks();

const MODEL = 'w3-08-embed';
const OTHER_MODEL = 'w3-08-other-embed';
const AREAS = ['runs', 'reset', 'failures'] as const;
type Area = (typeof AREAS)[number];
const fixturePath = (area: Area) => `tests/fixtures/dictionary-reference/${area}.expected.json`;
// The read keeps its path literal: tests/text-assert-ratchet.test.ts counts a readFileSync without one as a source read.
const readFixture = (area: Area) => JSON.parse(readFileSync(`tests/fixtures/dictionary-reference/${area}.expected.json`, 'utf8'));
const UPDATE = process.env.UPDATE_DICTIONARY_REFERENCE_FIXTURE === '1';
const expected = Object.fromEntries(
  AREAS.map((area) => [area, UPDATE ? {} : readFixture(area)]),
) as Record<Area, Record<string, unknown>>;
const recorded: Record<Area, Record<string, unknown>> = { runs: {}, reset: {}, failures: {} };

after(() => {
  if (!UPDATE) return;
  // Merge into the file, so a filtered or interrupted run does not drop the cases it did not record.
  for (const area of AREAS) {
    const previous = existsSync(fixturePath(area)) ? readFixture(area) : {};
    writeFileSync(fixturePath(area), `${JSON.stringify({ ...previous, ...recorded[area] }, null, 2)}\n`);
  }
});

const TIME_KEYS = new Set(['createdAt', 'updatedAt', 'startedAt', 'completedAt', 'firstSeenAt', 'lastSeenAt', 'requestedAt']);

/** JSON copy with every timestamp replaced by whether it is set, so the record does not depend on the clock. */
function scrub(value: unknown): unknown {
  const walk = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(walk);
    if (item && typeof item === 'object') {
      return Object.fromEntries(
        Object.entries(item).map(([key, inner]) => [key, TIME_KEYS.has(key) ? (inner === null ? null : '<set>') : walk(inner)]),
      );
    }
    return item;
  };
  return walk(JSON.parse(JSON.stringify(value ?? null)));
}

function pin(area: Area, name: string, value: unknown): void {
  recorded[area][name] = scrub(value);
  if (!UPDATE) assert.deepEqual(recorded[area][name], expected[area][name], `${area}: ${name}`);
}

async function outcome(call: () => Promise<unknown>): Promise<unknown> {
  try {
    return { result: await call() };
  } catch (error) {
    const { name, message, statusCode, code } = error as Error & { statusCode?: number; code?: string };
    return { error: { name, message, statusCode, code } };
  }
}

const jobSummary = (job: unknown) => {
  const { id, name, data } = job as { id?: string; name?: string; data?: unknown };
  return { id, name, data };
};

const src = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const VECTOR = Array.from({ length: EMBEDDING_VECTOR_DIMENSIONS }, (_, index) => (index % 7) / 10);

async function seedSources(rows: Array<{ n: number; value: string; pack?: string; lang?: string }>): Promise<void> {
  await db.insert(lot51StringSources).values(
    rows.map(({ n, value, pack = 'BaseGame', lang = 'English' }) => ({
      id: src(n),
      instanceId: `0x0000000${n}`,
      instanceIdShort: `0000000${n}`,
      value,
      pack,
      lang,
      contentHash: `content-${n}`,
      sourceHash: `source-${n}`,
    })),
  );
}

async function seedEmbedding(n: number, model: string, pack: string, locale: string): Promise<void> {
  await db.insert(dictionaryReferenceEmbeddings).values({
    sourceId: src(n),
    instanceId: `0x0000000${n}`,
    instanceIdShort: `0000000${n}`,
    pack,
    locale,
    text: `seeded text ${n}`,
    embedding: VECTOR,
    embeddingModel: model,
    sourceHash: `seeded-${n}-${model}`,
  });
}

async function seedFailure(n: number, model: string, runId: string, retryable: boolean, pack: string, locale: string) {
  await db.insert(dictionaryReferenceIndexFailures).values({
    runId,
    sourceId: src(n),
    sourceHash: `seeded-failure-${n}-${model}`,
    instanceId: `0x0000000${n}`,
    instanceIdShort: `0000000${n}`,
    pack,
    locale,
    embeddingModel: model,
    errorCode: retryable ? 'source_index_error' : 'embedding_non_finite',
    errorMessage: `seeded failure ${n}`,
    retryable,
  });
}

/** Table contents without serial ids (they shift when a statement is rewritten) and without the 4096 vector values. */
async function readTables() {
  const embeddings = await db
    .select({
      sourceId: dictionaryReferenceEmbeddings.sourceId,
      embeddingModel: dictionaryReferenceEmbeddings.embeddingModel,
      pack: dictionaryReferenceEmbeddings.pack,
      locale: dictionaryReferenceEmbeddings.locale,
      sourceHash: dictionaryReferenceEmbeddings.sourceHash,
      embeddingText: dictionaryReferenceEmbeddings.embeddingText,
      embeddingTextHash: dictionaryReferenceEmbeddings.embeddingTextHash,
      embeddingInputVersion: dictionaryReferenceEmbeddings.embeddingInputVersion,
      sanitizerWarnings: dictionaryReferenceEmbeddings.sanitizerWarnings,
      dims: sql<number>`vector_dims(${dictionaryReferenceEmbeddings.embedding})`,
    })
    .from(dictionaryReferenceEmbeddings)
    .orderBy(asc(dictionaryReferenceEmbeddings.sourceId), asc(dictionaryReferenceEmbeddings.embeddingModel));
  const failures = await db
    .select()
    .from(dictionaryReferenceIndexFailures)
    .orderBy(asc(dictionaryReferenceIndexFailures.sourceId), asc(dictionaryReferenceIndexFailures.embeddingModel));
  const runs = await db.select().from(dictionaryReferenceIndexRuns).orderBy(asc(dictionaryReferenceIndexRuns.runId));
  // pin's JSON copy drops undefined keys, so this removes the id from the record.
  const withoutId = <T extends { id: number }>(row: T) => ({ ...row, id: undefined });
  return { embeddings, failures: failures.map(withoutId), runs: runs.map(withoutId), jobs: await recordQueuedJobs() };
}

// A worker with no processor, used only to move a queued job to `active` (or `failed`) the way a running worker would.
let worker: Worker | null = null;
const TOKEN = 'w3-08-token';
async function takeNextJob() {
  worker ??= new Worker(DICTIONARY_REFERENCE_INDEX_QUEUE_NAME, undefined, { connection: getRedisConnection(), autorun: false });
  const job = await worker.getNextJob(TOKEN);
  assert.ok(job, 'a queued job to take');
  return job;
}
afterEach(async () => {
  await worker?.close();
  worker = null;
});
// resetTestData empties the queues but not the stop requests (lib/job-cancellation.ts keys, with a TTL), so a request
// left by an earlier test or run would show up in the queue activity.
beforeEach(async () => {
  const keys = await getRedisConnection().keys('ops:job-cancel:*');
  if (keys.length > 0) await getRedisConnection().del(...keys);
});

const cancellation = async (jobId: string) =>
  getJobCancellationRequest(DICTIONARY_REFERENCE_INDEX_QUEUE_NAME, jobId);

const ENGLISH_SOURCES = [
  { n: 1, value: 'The Sim feels inspired after painting a masterpiece in the garden.' },
  { n: 2, value: 'Gardening skill unlocks new fertilizer recipes for rare plants.', pack: 'EP01' },
  { n: 3, value: 'Your Sim can now host a dinner party for close friends.' },
];
const FRENCH_SOURCE = { n: 4, value: 'Le Sim se sent inspiré.', lang: 'French' };

test('run lifecycle: create, running, progress, batch results, stop, resume, failed and stale stop requests', async () => {
  await seedSources([...ENGLISH_SOURCES, FRENCH_SOURCE]);
  const runId = 'w3-08-run';

  const created = await scheduleDictionaryReferenceReindexAll({ runId, limit: 2, mode: 'new' });
  pin('runs', 'create', { job: jobSummary(created.job), run: created.run, jobs: await recordQueuedJobs() });

  const duplicate = await scheduleDictionaryReferenceReindexAll({ runId: 'w3-08-second', limit: 5 });
  pin('runs', 'createWhileQueued', { job: jobSummary(duplicate.job), run: duplicate.run, tables: await readTables() });

  await markDictionaryReferenceIndexRunRunning({ runId, cursor: null, currentSourceId: src(1), limit: 2 });
  await updateDictionaryReferenceIndexRunProgress({ runId, cursor: null, currentSourceId: src(2) });
  pin('runs', 'runningProgress', (await readTables()).runs);

  const batch = { fetched: 2, indexed: 1, skipped: 1, removed: 0, failed: 0, failures: [], nextCursor: src(2), done: false };
  pin('runs', 'batchQueued', await applyDictionaryReferenceIndexBatchResult({ runId, cursor: null, result: batch }));

  pin('runs', 'stopQueued', {
    stop: await requestDictionaryReferenceReindexRunStop(runId),
    runCancellation: await cancellation(getDictionaryReferenceReindexRunCancellationJobId(runId)),
    jobs: await recordQueuedJobs(),
  });

  const resumed = await resumeDictionaryReferenceReindexRun({ runId, limit: 2 });
  pin('runs', 'resume', { job: jobSummary(resumed.job), run: resumed.run, jobs: await recordQueuedJobs() });

  const active = await takeNextJob();
  pin('runs', 'activityActive', await getDictionaryReferenceReindexQueueActivity());
  pin('runs', 'resetBlocked', await outcome(() => resetDictionaryReferenceVectorIndex({ scope: 'run', runId })));
  pin('runs', 'stopActive', {
    stop: await requestDictionaryReferenceReindexRunStop(runId),
    jobCancellation: await cancellation(String(active.id)),
  });

  await markDictionaryReferenceIndexRunStopped({ runId, status: 'stopped', reason: 'Batch aborted after stop request.' });
  pin('runs', 'activityStaleStop', await getDictionaryReferenceReindexQueueActivity());

  const done = { ...batch, fetched: 1, indexed: 1, skipped: 0, nextCursor: null, done: true };
  pin('runs', 'batchCompleted', await applyDictionaryReferenceIndexBatchResult({ runId, cursor: src(2), result: done }));
  await db.insert(dictionaryReferenceIndexRuns).values({ runId: 'w3-08-second', status: 'running', batchSize: 2 });
  const early = { ...batch, failed: 5, failures: [{ sourceId: src(3), message: 'fetch failed' }], stoppedEarly: true, stoppedReason: 'paused after 5 failures' };
  pin('runs', 'batchPaused', await applyDictionaryReferenceIndexBatchResult({ runId: 'w3-08-second', cursor: src(1), result: early }));
  await markDictionaryReferenceIndexRunStopped({ runId: 'w3-08-second', status: 'failed', reason: 'worker crashed' });
  pin('runs', 'markedFailed', (await readTables()).runs);

  pin('runs', 'refusals', {
    stopBlank: await outcome(() => requestDictionaryReferenceReindexRunStop('  ')),
    resumeBlank: await outcome(() => resumeDictionaryReferenceReindexRun({ runId: ' ' })),
  });
});

async function seedResetData(): Promise<void> {
  await seedSources([...ENGLISH_SOURCES, FRENCH_SOURCE]);
  await seedEmbedding(1, MODEL, 'BaseGame', 'English');
  await seedEmbedding(2, MODEL, 'EP01', 'English');
  await seedEmbedding(3, MODEL, 'BaseGame', 'English');
  await seedEmbedding(4, MODEL, 'BaseGame', 'French');
  await seedEmbedding(1, OTHER_MODEL, 'BaseGame', 'English');
  await seedEmbedding(2, OTHER_MODEL, 'EP01', 'English');
  await seedFailure(1, MODEL, 'run-a', true, 'BaseGame', 'English');
  await seedFailure(2, MODEL, 'run-b', false, 'EP01', 'English');
  await seedFailure(4, MODEL, 'run-a', true, 'BaseGame', 'French');
  await seedFailure(3, OTHER_MODEL, 'run-b', true, 'BaseGame', 'English');
  await db.insert(dictionaryReferenceIndexRuns).values([
    { runId: 'run-a', status: 'completed' },
    { runId: 'run-b', status: 'failed' },
  ]);
  // One finished reindex job (failed, as a stalled job) and one waiting sync job: neither blocks a reset.
  await scheduleDictionaryReferenceReindexAll({ runId: 'run-c', limit: 2 });
  const job = await takeNextJob();
  await job.moveToFailed(new Error('job stalled more than allowable limit'), TOKEN);
  await getDictionaryReferenceIndexQueue().add('dictionary-reference-index', { action: 'sync', sourceId: src(1) }, { jobId: 'w3-08-sync' });
}

const RESET_CASES: Record<string, Parameters<typeof resetDictionaryReferenceVectorIndex>[0]> = {
  selected: { scope: 'selected', sourceIds: [src(1), ` ${src(1)} `, ' '], model: MODEL },
  selectedEmpty: { scope: 'selected', sourceIds: [' '] },
  selectedDefaultModel: { scope: 'selected', sourceIds: [src(2)] },
  run: { scope: 'run', runId: ' run-a ' },
  runMissing: { scope: 'run' },
  pack: { scope: 'pack', pack: 'EP01', model: MODEL },
  packMissing: { scope: 'pack', model: MODEL },
  locale: { scope: 'locale', locale: 'French', model: MODEL },
  localeMissing: { scope: 'locale' },
  model: { scope: 'model', model: OTHER_MODEL },
  allWithoutConfirmation: { scope: 'all' },
  all: { scope: 'all', confirmation: 'RESET_DICTIONARY_VECTOR_INDEX' },
};

for (const [name, input] of Object.entries(RESET_CASES)) {
  test(`resetDictionaryReferenceVectorIndex ${name}`, async () => {
    await seedResetData();
    pin('reset', name, { outcome: await outcome(() => resetDictionaryReferenceVectorIndex(input)), after: await readTables() });
  });
}

// Ollama stand-in: /api/tags lists the model; /api/embed and /api/embeddings answer per source text.
function stubOllama(): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const href = String(url instanceof Request ? url.url : url);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (href.endsWith('/api/tags')) return json({ models: [{ name: MODEL, digest: 'w3-08' }] });
    const body = JSON.parse(String(init?.body ?? '{}')) as { input?: string; prompt?: string };
    const text = body.input ?? body.prompt ?? '';
    if (/stargaz|logic|curious|night/i.test(text)) return json(href.endsWith('/api/embed') ? { embeddings: [['NaN']] } : { embedding: ['NaN'] });
    if (/telescope/i.test(text)) return new Response('model runner unavailable', { status: 503 });
    return json(href.endsWith('/api/embed') ? { embeddings: [VECTOR] } : { embedding: VECTOR });
  }) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

test('failures: indexer records, quarantines, lists, clears and retries', async () => {
  await seedSources([
    ...ENGLISH_SOURCES,
    FRENCH_SOURCE,
    { n: 5, value: 'Stargazing at night raises the logic skill of curious Sims.' },
    { n: 6, value: 'A broken telescope needs repair before the next meteor shower.', pack: 'EP01' },
  ]);
  const restore = stubOllama();
  try {
    const runId = 'w3-08-fail';
    pin('failures', 'firstBatch', {
      result: await reindexDictionaryReferenceBatch({ runId, limit: 10, mode: 'new' }),
      tables: await readTables(),
    });
    pin('failures', 'secondBatch', {
      result: await reindexDictionaryReferenceBatch({ runId: 'w3-08-fail-2', limit: 10, mode: 'stale' }),
      tables: await readTables(),
    });

    // The NaN row above is not a quarantine (its message names no raw_preserve attempt); a non-retryable row with any
    // other code for the same source hash is, so the next run skips the source without embedding it.
    await db
      .update(dictionaryReferenceIndexFailures)
      .set({ errorCode: 'source_index_error' })
      .where(sql`${dictionaryReferenceIndexFailures.sourceId} = ${src(5)}`);
    pin('failures', 'quarantinedBatch', {
      result: await reindexDictionaryReferenceBatch({ runId: 'w3-08-fail-3', limit: 10, mode: 'stale' }),
      tables: await readTables(),
    });

    pin('failures', 'list', {
      all: await listDictionaryReferenceIndexFailures(),
      quarantined: await listDictionaryReferenceIndexFailures({ retryable: false }),
      byCode: await listDictionaryReferenceIndexFailures({ errorCode: 'embedding_provider_unavailable', limit: 1 }),
      byPack: await listDictionaryReferenceIndexFailures({ pack: 'EP01', locale: 'English' }),
      localeMiss: await listDictionaryReferenceIndexFailures({ locale: 'French' }),
      none: await listDictionaryReferenceIndexFailures({ sourceIds: [src(1)] }),
    });

    pin('failures', 'clear', {
      unscoped: await outcome(() => clearDictionaryReferenceIndexFailures()),
      bySource: await outcome(() => clearDictionaryReferenceIndexFailures({ sourceIds: [src(5)] })),
      after: await readTables(),
    });

    // Retry picks sources by the filter, then clears every failure row of those sources (any model or run) and
    // requeues them, quarantined rows included.
    await seedFailure(6, OTHER_MODEL, 'w3-08-other', true, 'EP01', 'English');
    await seedFailure(5, MODEL, 'w3-08-quarantine', false, 'BaseGame', 'English');
    pin('failures', 'retry', {
      unscoped: await outcome(() => retryDictionaryReferenceIndexFailures({})),
      noMatch: await outcome(() => retryDictionaryReferenceIndexFailures({ runId: 'no-such-run' })),
      byRun: await outcome(() => retryDictionaryReferenceIndexFailures({ runId: 'w3-08-fail-3' })),
      afterByRun: await readTables(),
      quarantined: await outcome(() => retryDictionaryReferenceIndexFailures({ retryable: false })),
      after: await readTables(),
    });
  } finally {
    restore();
  }
});
