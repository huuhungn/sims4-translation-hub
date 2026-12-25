// Batch-translate worker (W7-11): a job applies its results row by row, so it can stop or fail with some rows already
// applied. Each case runs one job of four rows through the real BullMQ worker on the TEST Redis, with `/api/chat`
// replayed by a fetch stub.
import { REPLAY_MODEL } from './eval-replay-env';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { Job, JobsOptions } from 'bullmq';
import { asc } from 'drizzle-orm';
import { db } from '@/db';
import { translations } from '@/db/schema';
import { EMBEDDING_VECTOR_DIMENSIONS } from '@/lib/embedding-config';
import { requestJobCancellation } from '@/lib/job-cancellation';
import { getWorkspaceBatchTranslateQueue, WORKSPACE_BATCH_TRANSLATE_QUEUE_NAME } from '@/lib/queue';
import { batchTranslateWorker } from '@/workers/batch-translate.worker';
import { registerTestDatabaseHooks } from './harness';
import { seedTranslationStatuses } from './seed-translation-statuses';

after(() => batchTranslateWorker.close()); // before the harness closes the shared Redis connection
registerTestDatabaseHooks();

const TEXTS = ['Bản dịch một', 'Bản dịch hai', 'Bản dịch ba', 'Bản dịch bốn'];
// Postgres refuses a NUL byte in a text column, so applying the third row throws.
const THIRD_ROW_FAILS = TEXTS.with(2, 'Bản dịch \u0000 ba');
const batchReply = (texts: string[]) =>
  JSON.stringify({ items: texts.map((text, i) => ({ text, reasoning: `Replayed reason ${i + 1}.` })) });

// Chat calls after the recorded replies fail, so a retried job fails before it applies anything.
async function withReplayedChat(replies: string[], run: () => Promise<void>): Promise<void> {
  const queue = [...replies];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname === '/api/tags') return Response.json({ models: [{ name: REPLAY_MODEL }] });
    if (url.pathname === '/api/embed') {
      const texts = [(JSON.parse(String(init?.body)) as { input: string | string[] }).input].flat();
      return Response.json({ embeddings: texts.map(() => Array.from({ length: EMBEDDING_VECTOR_DIMENSIONS }, () => 0.5)) });
    }
    const reply = url.pathname === '/api/chat' ? queue.shift() : undefined;
    if (reply === undefined) throw new Error('replay: service is down');
    return Response.json({ message: { content: reply } });
  }) as typeof fetch;
  try {
    await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

/** Runs one job over four pending rows until its last attempt ends; returns the error and the rows. */
async function runJob(jobId: string, reply: string, options: JobsOptions = {}, onApplied?: (count: number) => void) {
  const { rows } = await seedTranslationStatuses(['pending', 'pending', 'pending', 'pending']);
  const onProgress = (_job: Job, step: unknown) => {
    const { stage, completed } = step as { stage: string; completed: number };
    if (stage === 'applying_results') onApplied?.(completed);
  };
  batchTranslateWorker.on('progress', onProgress);
  const finished = new Promise<string>((resolve) => {
    const onFailed = (job: Job | undefined, error: Error) => {
      if (error.name !== 'JobCancellationError' && job && job.attemptsMade < (job.opts.attempts ?? 1)) return;
      batchTranslateWorker.off('failed', onFailed);
      resolve(error.message);
    };
    batchTranslateWorker.on('failed', onFailed);
  });
  let error = '';
  await withReplayedChat([reply], async () => {
    await getWorkspaceBatchTranslateQueue().add('batch-translate', { translationIds: rows.map((row) => row.id) }, { jobId, attempts: 1, ...options });
    error = await finished;
  });
  batchTranslateWorker.off('progress', onProgress);
  const after = await db.select().from(translations).orderBy(asc(translations.id));
  return { error, rows: after.map(({ status, evaluationReason }) => ({ status, reason: evaluationReason })) };
}

const marked = (reason: string) => ({ status: 'needs_review', reason });
const applied = [1, 2].map((n) => ({
  status: 'ai_translated',
  reason: `Replayed reason ${n}. Draft model: ${REPLAY_MODEL} (default).`,
}));

test('a job cancelled after its second applied row marks only the other rows', async () => {
  const jobId = 'cancel-after-two';
  const { error, rows } = await runJob(jobId, batchReply(TEXTS), { attempts: 3 }, (count) => {
    if (count === 2) {
      void requestJobCancellation({ queueName: WORKSPACE_BATCH_TRANSLATE_QUEUE_NAME, jobId, reason: 'Stopped by the test' });
    }
  });
  assert.equal(error, 'Stopped by the test');
  assert.deepEqual(rows, [...applied, marked('Stopped by the test'), marked('Stopped by the test')]);
});

test('a job that fails on its third row marks only the rows it did not apply', async () => {
  const { error, rows } = await runJob('fail-after-two', batchReply(THIRD_ROW_FAILS));
  const failed = marked(`Batch AI translation failed for this chunk. ${error}`);
  assert.deepEqual(rows, [...applied, failed, failed]);
});

test('a retry that fails before it applies a row keeps the rows of the first attempt', async () => {
  const { error, rows } = await runJob('retry-fails', batchReply(THIRD_ROW_FAILS), { attempts: 2, backoff: 0 });
  const failed = marked(`Batch AI translation failed for this chunk. ${error}`);
  assert.deepEqual(rows, [...applied, failed, failed]);
});
