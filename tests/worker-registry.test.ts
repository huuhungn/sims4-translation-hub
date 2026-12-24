// W6-07a: `run-worker.ts` builds its workers from `WORKER_REGISTRY`. The table must keep the selectors, their order,
// the log labels, the "Registered ... worker." names and the local-safe default that `run-worker.ts` hard-coded before,
// and each row must load the worker of its own BullMQ queue with today's options.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import test from 'node:test';
import type { AnyWorker } from '../workers/registry';

// `lib/env.ts` validates only without this flag; distinct values show which variable each option reads.
delete process.env.SKIP_ENV_VALIDATION;
Object.assign(process.env, {
  ADMIN_PASSWORD: 'worker-registry-test',
  WORKER_CONCURRENCY: '7',
  EVALUATION_CONCURRENCY: '4',
  EVALUATION_QUALITY_CONCURRENCY: '5',
  EVALUATION_DEEP_CONCURRENCY: '6',
  DICTIONARY_REFERENCE_WORKER_CONCURRENCY: '3',
  DICTIONARY_REFERENCE_JOB_LOCK_DURATION_MS: '190000',
  DICTIONARY_REFERENCE_STALLED_INTERVAL_MS: '70000',
});

// The worker modules construct their BullMQ `Worker` at import; this one only records the arguments.
class RecordedWorker {
  constructor(
    readonly name: string,
    _processor: unknown,
    readonly opts: Record<string, unknown>
  ) {}
  on() {
    return this;
  }
}
const requireCjs = createRequire(__filename);
const bullmq = requireCjs('bullmq');
requireCjs.cache[requireCjs.resolve('bullmq')]!.exports = { ...bullmq, Worker: RecordedWorker };

const BEFORE = [
  { queue: 'eval', logLabel: 'AI Eval Worker', label: 'AI evaluation', localSafe: true },
  { queue: 'semantic', logLabel: 'Semantic Index Worker', label: 'semantic index', localSafe: true },
  { queue: 'dictionary', logLabel: 'Dictionary Reference Worker', label: 'dictionary reference index', localSafe: false },
  { queue: 'batch', logLabel: 'Batch Translate Worker', label: 'batch translate', localSafe: true },
  { queue: 'ai', logLabel: 'Workspace AI Worker', label: 'workspace AI generation', localSafe: true },
  { queue: 'bulk', logLabel: 'Workspace Bulk AI Worker', label: 'workspace bulk AI', localSafe: true },
  { queue: 'knowledge', logLabel: 'Knowledge Sync Worker', label: 'knowledge sync', localSafe: true },
];

const WORKERS = {
  eval: ['translation-evaluator', { concurrency: 6 }],
  semantic: ['semantic-index', { concurrency: 7 }],
  dictionary: [
    'dictionary-reference-index',
    { concurrency: 3, lockDuration: 190_000, stalledInterval: 70_000, maxStalledCount: 0 },
  ],
  batch: ['workspace-batch-translate', { concurrency: 7 }],
  ai: ['workspace-ai-generation', { concurrency: 7 }],
  bulk: ['workspace-bulk-ai', { concurrency: 1 }],
  knowledge: ['knowledge-sync', { concurrency: 7 }],
};

function recorded(worker: AnyWorker): [string, Record<string, unknown>] {
  assert.ok(worker instanceof RecordedWorker);
  const { connection, ...opts } = worker.opts;
  assert.ok(connection, `${worker.name} has a Redis connection`);
  return [worker.name, opts];
}

test('the worker registry keeps the selectors, order, labels and local-safe default of the old bootstrap', async () => {
  const { WORKER_REGISTRY } = await import('../workers/registry');
  assert.deepEqual(
    WORKER_REGISTRY.map(({ queue, logLabel, label, localSafe }) => ({ queue, logLabel, label, localSafe })),
    BEFORE
  );
});

test('the probe row is there only with SCRATCH_PROBE_QUEUE=1', async () => {
  const probeRows = (env: Record<string, string>) =>
    execFileSync(
      process.execPath,
      ['--import', 'tsx', '-e', "console.log(require('./workers/registry').WORKER_REGISTRY.length)"],
      { env: { ...process.env, SCRATCH_PROBE_QUEUE: '', ...env }, encoding: 'utf8' }
    ).trim();
  assert.equal(probeRows({}), String(BEFORE.length));
  assert.equal(probeRows({ SCRATCH_PROBE_QUEUE: '1' }), String(BEFORE.length + 1));
});

test('each registry row loads the worker of its queue with the same BullMQ options', async () => {
  const { WORKER_REGISTRY } = await import('../workers/registry');
  const loaded: Record<string, unknown> = {};
  for (const entry of WORKER_REGISTRY) loaded[entry.queue] = recorded(await entry.load());
  assert.deepEqual(loaded, WORKERS);
});
