// W7-10b: the full-translate job calls `runFullGameAutomation` with the options the old child process
// (`npm run ops:full-game-automation-run -- <argv>`) parsed. The fixture holds that argv and its parsed form.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { DrizzleQueryError } from 'drizzle-orm';
import { JobCancellationError } from '../lib/job-cancellation';
import type { WorkspaceBulkAiJobData } from '../lib/queue';
import type { RunArgs, RunHooks } from '../services/ops/full-game-automation';

const runtimeDir = mkdtempSync(path.join(tmpdir(), 'bulk-ai-worker-'));
after(() => rmSync(runtimeDir, { recursive: true, force: true }));

// `lib/env.ts` validates only without this flag; distinct values show which variable each default reads.
delete process.env.SKIP_ENV_VALIDATION;
Object.assign(process.env, {
  ADMIN_PASSWORD: 'workspace-bulk-ai-worker-test',
  SIMS4_HUB_RUNTIME_DIR: runtimeDir,
  SIMS4_HUB_URL: 'http://127.0.0.1:1/',
  BATCH_TRANSLATE_CHUNK_SIZE: '7',
  EVALUATION_BATCH_SIZE: '60',
  EVALUATION_QUALITY_ROW_TIMEOUT_MS: '170000',
  EVALUATION_DEFAULT_MODE: 'balanced',
  AI_JOB_LLM_TIMEOUT_MS: '16000',
  EVALUATION_QUALITY_MAX_LLM_OPTIONS: '4',
});

type Case = { name: string; data: Partial<WorkspaceBulkAiJobData>; resume: boolean; argv: string[]; options: RunArgs };
const cases = JSON.parse(
  readFileSync(path.join(__dirname, 'fixtures', 'workspace-bulk-ai', 'full-translate-options.json'), 'utf8')
) as Case[];

const BASE_JOB: WorkspaceBulkAiJobData = {
  operation: 'full_translate', filters: {}, requestedAt: '2026-12-30T00:00:00.000Z', requestedBy: 'test', chunkSize: 1,
};
const RUN_ID = 'w7-10b';

const requireCjs = createRequire(__filename);
function stub(id: string, replacement: Record<string, unknown>): void {
  const original = requireCjs(id);
  requireCjs.cache[requireCjs.resolve(id)]!.exports = { ...original, ...replacement };
}

for (const { name, data, resume, argv, options } of cases) {
  test(`full-translate options: ${name}`, async () => {
    const { buildFullTranslateRunArgs } = await import('../services/full-translate/run-args');
    const { parseArgs } = await import('../scripts/ops/full-game-automation-run');
    assert.deepEqual(parseArgs(argv), options, 'the CLI still parses the old argv into the recorded options');
    assert.deepEqual(buildFullTranslateRunArgs({ ...BASE_JOB, ...data }, RUN_ID, resume), options);
  });
}

// The worker around it: the processor BullMQ would call, with the run and the cancel flag stubbed.
type FakeJob = { id: string; data: WorkspaceBulkAiJobData; updateProgress: (value: Progress) => Promise<void>; discard: () => void };
type Progress = { stage: string; message?: string };
let processor: (job: FakeJob) => Promise<unknown> = async () => undefined;
let run: (options: RunArgs, hooks: RunHooks) => Promise<void> = async () => undefined;
let cancelRequested = false;
const cleared: string[] = [];
stub('bullmq', {
  Worker: class {
    constructor(_name: string, handler: typeof processor) {
      processor = handler;
    }
    on() {
      return this;
    }
  },
});
stub('../lib/job-cancellation', {
  assertJobNotCancelled: async (queueName: string, jobId: string) => {
    if (cancelRequested) throw new JobCancellationError({ queueName, jobId, reason: 'Stopped by the user.', requestedAt: '' });
  },
  clearJobCancellation: async (_queueName: string, jobId: string) => {
    cleared.push(jobId);
  },
});
stub('../services/ops/full-game-automation', {
  runFullGameAutomation: (options: RunArgs, hooks: RunHooks) => run(options, hooks),
});

async function runJob(): Promise<{ result: PromiseSettledResult<unknown>; progress: Progress[]; discarded: boolean }> {
  await import('../workers/workspace-bulk-ai.worker');
  const progress: Progress[] = [];
  let discarded = false;
  cleared.length = 0;
  const [result] = await Promise.allSettled([
    processor({
      id: 'job-1',
      data: { ...BASE_JOB, ...cases[2].data, runId: `${RUN_ID}-job` },
      updateProgress: async (value) => void progress.push(value),
      discard: () => void (discarded = true),
    }),
  ]);
  return { result, progress, discarded };
}

test('the worker runs the typed function and shows its lines as job progress', async () => {
  let received: RunArgs | null = null;
  run = async (options, hooks) => {
    received = options;
    hooks.log?.('first line');
    hooks.log?.('last line');
  };
  const { result, progress } = await runJob();
  assert.deepEqual(received, { ...cases[2].options, runId: `${RUN_ID}-job` });
  assert.equal(result.status, 'fulfilled');
  assert.deepEqual(progress.map(({ stage, message }) => [stage, message]), [
    ['running_full_translate', `Starting Full Translate run ${RUN_ID}-job`],
    ['running_full_translate', 'first line'],
    ['running_full_translate', 'last line'],
    ['completed', 'last line'],
  ]);
  assert.deepEqual(cleared, ['job-1']);
});

// The run settles only when the signal aborts: with the signal's reason, or with the call that failed at that moment.
for (const [name, failure] of [['its reason', null], ['another error', new Error('fetch failed')]] as const) {
  test(`a cancel request ends the job as stopped when the run rejects with ${name}`, async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    cancelRequested = true;
    run = (_options, hooks) =>
      new Promise((_resolve, reject) => {
        hooks.signal?.addEventListener('abort', () => reject(failure ?? hooks.signal?.reason));
        t.mock.timers.tick(3000);
      });
    const { result, progress, discarded } = await runJob();
    cancelRequested = false;
    assert.ok(result.status === 'rejected' && result.reason instanceof JobCancellationError);
    assert.deepEqual([progress.at(-1)?.stage, progress.at(-1)?.message], ['stopped', 'Stopped by the user.']);
    assert.equal(discarded, true);
    assert.deepEqual(cleared, ['job-1']);
  });
}

test('a failed run fails the job with its own error', async () => {
  run = async () => {
    throw new Error('Timed out waiting for evaluation jobs: 7:active');
  };
  const { result, progress, discarded } = await runJob();
  assert.ok(result.status === 'rejected');
  assert.deepEqual([progress.at(-1)?.stage, progress.at(-1)?.message], ['failed', 'Timed out waiting for evaluation jobs: 7:active']);
  assert.equal(discarded, false);
});

test('a failed database query reports its cause, not the SQL and its parameters', async () => {
  // Node gives a refused connection to a name with two addresses an empty message and only a code.
  const refused = Object.assign(new AggregateError([]), { code: 'ECONNREFUSED' });
  for (const [cause, reason] of [[new Error('statement timeout'), 'statement timeout'], [refused, 'ECONNREFUSED']] as const) {
    run = async () => {
      throw new DrizzleQueryError('select 1 where id in ($1, $2)', [1, 2], cause);
    };
    const { result, progress } = await runJob();
    assert.ok(result.status === 'rejected' && result.reason.cause instanceof DrizzleQueryError);
    assert.deepEqual([progress.at(-1)?.stage, progress.at(-1)?.message], ['failed', `Database query failed: ${reason}`]);
  }
});
