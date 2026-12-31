// Evaluation worker characterization (W7-04a): `processSingleEvaluation` and the job handler of
// workers/evaluation.worker.ts write translations, translation_versions and translation_suggestions only through the
// evaluation and approval writers, so the direct-writer scan cannot see them. Each case runs one job through the real
// BullMQ worker on the TEST Redis, with `/api/chat` replayed by a fetch stub, and records the job outcome, the progress
// steps, the rows and the queued jobs in tests/fixtures/evaluation-worker.expected.json. W7-04b moves
// `processSingleEvaluation` to services/evaluation/run-row.ts; this test and its fixture stay unchanged there.
// Regenerate the fixture (only when a reviewed behaviour change requires it):
//   UPDATE_EVALUATION_WORKER_FIXTURE=1 npm run test:db
import { REPLAY_MODEL } from './eval-replay-env';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { after, test } from 'node:test';
import type { Job } from 'bullmq';
import { asc } from 'drizzle-orm';
import { db } from '@/db';
import { auditLog, translationSuggestions, translations, translationVersions } from '@/db/schema';
import { EMBEDDING_VECTOR_DIMENSIONS } from '@/lib/embedding-config';
import { requestJobCancellation } from '@/lib/job-cancellation';
import { EVALUATION_QUEUE_NAME, getEvaluationQueue, type EvaluationJobData } from '@/lib/queue';
import { evaluationWorker } from '@/workers/evaluation.worker';
import { registerTestDatabaseHooks } from './harness';
import { recordQueuedJobs } from './queue-recorder';
import { seedTranslationStatuses } from './seed-translation-statuses';

const UPDATE = process.env.UPDATE_EVALUATION_WORKER_FIXTURE === '1';

after(() => evaluationWorker.close()); // before the harness closes the shared Redis connection
registerTestDatabaseHooks();

type Row = typeof translations.$inferSelect;
type Reply = string | Error;

// The RAG source budgets (services/rag-retrieval.service.ts, the evaluation budget profiles). On a loaded PC a source can
// pass its budget, and the timeout then shows up in the recorded warnings; under replay no budget may run out.
const RAG_SOURCE_BUDGETS_MS = new Set([6_000, 8_000, 10_000, 18_000, 24_000]);

// Chat replies in call order; embeddings answer one constant vector (saving the translation context needs one); every
// other service URL stays dead.
async function withReplayedChat(replies: Reply[], run: () => Promise<void>): Promise<void> {
  const queue = [...replies];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname === '/api/tags') return Response.json({ models: [{ name: REPLAY_MODEL }] });
    if (url.pathname === '/api/embed') {
      const texts = [(JSON.parse(String(init?.body)) as { input: string | string[] }).input].flat();
      return Response.json({ embeddings: texts.map(() => Array.from({ length: EMBEDDING_VECTOR_DIMENSIONS }, () => 0.5)) });
    }
    if (url.pathname !== '/api/chat') throw new Error('replay: service is down');
    const reply = queue.shift() ?? new Error('replay: no recorded reply left');
    if (reply instanceof Error) throw reply;
    return Response.json({ message: { content: reply } });
  }) as typeof fetch;
  const originalSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = ((callback: () => void, ms?: number, ...args: []) =>
    originalSetTimeout(callback, RAG_SOURCE_BUDGETS_MS.has(ms ?? 0) ? 600_000 : ms, ...args)) as typeof setTimeout;
  try {
    await run();
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.setTimeout = originalSetTimeout;
  }
  assert.equal(queue.length, 0, 'every recorded reply is consumed');
}

const rubric = (value: number) => ({
  meaningAccuracy: value, vietnameseNaturalness: value, terminologyConsistency: value,
  simsTone: value, formatIntegrity: value, contextFit: value,
});
const scoredOptions = (...scores: number[]) =>
  scores.map((score, i) => ({ optionKey: `opt_${i + 1}`, score, rubric: rubric(score), reasoning: `Replayed option score ${score}` }));
const optionScores = (...scores: number[]) => JSON.stringify({ optionScores: scoredOptions(...scores) });
const CRITICAL = [{ category: 'accuracy', severity: 'critical', span: 'Gợi ý' }];
const candidateScores = (...scores: number[]) => JSON.stringify({
  winningCandidateIndex: 0,
  bestScore: scores[0],
  candidateScores: scores.map((score, i) => ({ text: `candidate ${i}`, score, rubric: rubric(score * 10), reasoning: `Replayed candidate score ${score}` })),
});

async function addSuggestions(rows: Row[], ...texts: string[]) {
  for (const row of rows) {
    await db.insert(translationSuggestions).values(texts.map((suggestedText) => ({
      translationId: row.id, suggestedText, source: 'ai' as const,
    })));
  }
}

type Case = {
  seed: () => Promise<Row[]>;
  data: (ids: number[]) => EvaluationJobData;
  replies?: Reply[];
  cancel?: boolean;
};

const seedStatuses = async (statuses?: Parameters<typeof seedTranslationStatuses>[0]) => (await seedTranslationStatuses(statuses)).rows;

const CASES: Record<string, Case> = {
  'missing row': { seed: async () => [], data: () => ({ translationId: 999 }) },
  'options of every status, forced approval': {
    seed: async () => { const rows = await seedStatuses(); await addSuggestions(rows, 'Gợi ý mới', 'Gợi ý khác'); return rows; },
    data: (translationIds) => ({ translationIds, forceApprove: true, evaluationMode: 'latency', runCircuitKey: 'matrix run' }),
  },
  'options, strict auto-approve': {
    seed: async () => { const rows = await seedStatuses(['pending']); await addSuggestions(rows, 'Gợi ý mới', 'Gợi ý khác'); return rows; },
    data: ([translationId]) => ({ translationId }),
    replies: [optionScores(99, 80)],
  },
  'options, evaluate only': {
    seed: async () => { const rows = await seedStatuses(['approved']); await addSuggestions(rows, 'Gợi ý mới'); return rows; },
    data: ([translationId]) => ({ translationId, autoApprove: false }),
    replies: [optionScores(99)],
  },
  'candidates of every status': {
    seed: () => seedStatuses(),
    data: (translationIds) => ({ translationIds }),
    replies: Array.from({ length: 4 }, () => candidateScores(9, 6)),
  },
  'candidates below the threshold, generated fallback': {
    seed: () => seedStatuses(['pending']),
    data: ([translationId]) => ({ translationId }),
    replies: [candidateScores(3, 2), 'Bản dịch dự phòng'],
  },
  'candidates below the threshold, fallback fails': {
    seed: () => seedStatuses(['pending']),
    data: ([translationId]) => ({ translationId }),
    replies: [candidateScores(3, 2), ''],
  },
  'candidate scoring fails, single row': {
    seed: () => seedStatuses(['pending']),
    data: ([translationId]) => ({ translationId }),
    replies: [candidateScores(9)],
  },
  'candidate scoring fails inside a chunk': {
    seed: () => seedStatuses(['pending', 'needs_review']),
    data: (translationIds) => ({ translationIds }),
    replies: [candidateScores(9), candidateScores(9, 6)],
  },
  'cancelled, single row': {
    seed: () => seedStatuses(['pending']), data: ([translationId]) => ({ translationId }), cancel: true,
  },
  'cancelled chunk': {
    seed: () => seedStatuses(['pending', 'ai_translated']), data: (translationIds) => ({ translationIds }), cancel: true,
  },
  'no ids': { seed: async () => [], data: () => ({ translationIds: [0, -1] }) },
  'options, strict auto-approve blocked by a critical error': {
    seed: async () => { const rows = await seedStatuses(['pending']); await addSuggestions(rows, 'Gợi ý mới', 'Gợi ý khác'); return rows; },
    data: ([translationId]) => ({ translationId }),
    replies: [JSON.stringify({ optionScores: scoredOptions(99, 80).map((option, i) => ({ ...option, errors: i === 0 ? CRITICAL : [] })) })],
  },
};

// Timings, timestamps and database uuids change per run; everything else is pinned.
const VOLATILE = /Ms$|At$|^(projectId|fileId|contextPackHash)$/;
function stripVolatile(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripVolatile);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).filter(([key]) => !VOLATILE.test(key)).map(([key, entry]) => [key, stripVolatile(entry)]),
    );
  }
  return value;
}

let settle: (outcome: unknown) => void = () => {};
evaluationWorker.on('completed', (_job, result) => settle({ completed: result }));
evaluationWorker.on('failed', (_job, error) => settle({ failed: error.message }));

async function runJob(name: string, { seed, data, replies = [], cancel }: Case) {
  const rows = await seed();
  const jobId = `characterize-${Object.keys(CASES).indexOf(name)}`;
  if (cancel) await requestJobCancellation({ queueName: EVALUATION_QUEUE_NAME, jobId, reason: 'Stopped by the test' });
  const progress: unknown[] = [];
  // Nested reports keep only their size here: the job result below holds their final content.
  const onProgress = (_job: Job, step: unknown) => {
    progress.push(Object.fromEntries(Object.entries(step as object).map(([key, value]) => [
      key,
      Array.isArray(value) ? `${value.length} items` : value,
    ])));
  };
  evaluationWorker.on('progress', onProgress);
  const finished = new Promise<unknown>((resolve) => {
    settle = resolve;
  });
  let outcome: unknown;
  await withReplayedChat(replies, async () => {
    await getEvaluationQueue().add('evaluate', data(rows.map((row) => row.id)), { jobId, attempts: 1 });
    outcome = await finished;
  });
  evaluationWorker.off('progress', onProgress);
  return {
    outcome,
    progress,
    translations: await db.select().from(translations).orderBy(asc(translations.id)),
    versions: await db.select().from(translationVersions).orderBy(asc(translationVersions.id)),
    suggestions: await db.select().from(translationSuggestions).orderBy(asc(translationSuggestions.id)),
    audit: await db.select().from(auditLog).orderBy(asc(auditLog.id)),
    queued: await recordQueuedJobs(),
  };
}

const recorded: Record<string, unknown> = {};
after(() => {
  if (UPDATE) writeFileSync('tests/fixtures/evaluation-worker.expected.json', `${JSON.stringify(recorded, null, 1)}\n`);
});

for (const [name, spec] of Object.entries(CASES)) {
  test(`evaluation job: ${name}`, async () => {
    const actual = JSON.parse(JSON.stringify(stripVolatile(await runJob(name, spec))));
    recorded[name] = actual;
    if (UPDATE) return;
    const expected = JSON.parse(readFileSync('tests/fixtures/evaluation-worker.expected.json', 'utf8')) as Record<string, unknown>;
    assert.deepEqual(actual, expected[name], `${name} differs from the recorded outcome`);
  });
}
