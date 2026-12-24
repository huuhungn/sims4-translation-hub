// W6-07b: SIGTERM/SIGINT handling of `run-worker.ts`, with a fake BullMQ worker and no Redis or Postgres.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test, { afterEach, mock } from 'node:test';

process.env.PROCESS_QUEUES = 'semantic';
process.env.ADMIN_PASSWORD ||= 'worker-shutdown-test';

let calls: string[] = [];
let closeWorker: () => Promise<void>;

class FakeWorker {
  on() {
    return this;
  }
  close() {
    calls.push('worker.close');
    return closeWorker();
  }
}
const requireCjs = createRequire(__filename);
const bullmq = requireCjs('bullmq');
requireCjs.cache[requireCjs.resolve('bullmq')]!.exports = { ...bullmq, Worker: FakeWorker };

const settle = async () => {
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

async function startWorkerProcess(close: () => Promise<void>) {
  calls = [];
  closeWorker = close;
  mock.method(console, 'log', () => {});
  mock.method(console, 'error', () => {});
  mock.method(process, 'exit', (code: number) => calls.push(`exit ${code}`));

  const { getRedisConnection } = await import('../lib/queue');
  mock.method(getRedisConnection(), 'quit', async () => calls.push('redis.quit'));
  const { db } = await import('../db');
  mock.method(db.$client, 'end', async () => calls.push('db.end'));

  const before = process.listenerCount('SIGTERM');
  delete requireCjs.cache[requireCjs.resolve('../run-worker.ts')];
  requireCjs('../run-worker.ts');
  while (process.listenerCount('SIGTERM') === before) await new Promise((resolve) => setImmediate(resolve));
  mock.timers.enable({ apis: ['setTimeout'] });
}

afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
  process.removeAllListeners('SIGTERM');
  process.removeAllListeners('SIGINT');
});

test('old: a clean stop exits 0 but leaves Redis and the DB pool open', async () => {
  await startWorkerProcess(async () => {});
  process.emit('SIGTERM');
  await settle();
  assert.deepEqual(calls, ['worker.close', 'exit 0']);
});

test('old: a long job blocks the exit for ever, so only the hard kill of Docker ends the process', async () => {
  await startWorkerProcess(() => new Promise(() => {}));
  process.emit('SIGTERM');
  mock.timers.tick(12 * 60 * 60 * 1000);
  await settle();
  assert.deepEqual(calls, ['worker.close']);
});

test('old: a second signal runs the shutdown again', async () => {
  await startWorkerProcess(() => new Promise(() => {}));
  process.emit('SIGTERM');
  process.emit('SIGINT');
  await settle();
  assert.deepEqual(calls, ['worker.close', 'worker.close']);
});
