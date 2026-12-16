// Slot-pool characterization (W3-07): pins how the 4 slot pools in `services/ollama.service.ts` (local Ollama chat,
// OpenModel chat, 9Router chat, local Ollama RAG) start queued work, time it out and drop it on abort, through their
// exported `runWith*Slot` wrappers only. The two local Ollama pools put interactive callers ahead of queued
// background ones; OpenModel and 9Router are first-come, first-served. The Redis rate limiter in front of OpenModel
// and 9Router is a stub that always admits, so no Redis is reached.
import assert from 'node:assert/strict';
import test, { after, before, type TestContext } from 'node:test';

// `npm test` sets SKIP_ENV_VALIDATION=1, which makes `env` the raw process.env with no schema defaults (no queue
// timeout at all). This process parses the schema instead, so the pools run with the production defaults; the pool
// keys are removed so a developer's shell cannot change them.
delete process.env.SKIP_ENV_VALIDATION;
for (const pool of ['OLLAMA_CHAT', 'OPENMODEL_CHAT', 'NINEROUTER_CHAT', 'OLLAMA_RAG']) {
  for (const suffix of ['MAX_CONCURRENT', 'QUEUE_TIMEOUT_MS', 'MAX_REQUESTS_PER_MINUTE']) delete process.env[`${pool}_${suffix}`];
}
Object.assign(process.env, {
  ADMIN_PASSWORD: 'slot-test-not-a-secret', // required by the schema; the runner unsets the real one
  OLLAMA_UNLOAD_EMBED_BEFORE_CHAT: '0', // the chat pool would otherwise call the (dead) Ollama URL after each grant
});

// Loaded after the env is set: `lib/env` reads process.env once, at import.
let ollama!: typeof import('../services/ollama.service');
const rateLimiterCalls: Array<{ key: unknown; limit: unknown }> = [];
before(async () => {
  ollama = await import('../services/ollama.service');
  const { getRedisConnection } = await import('../lib/queue');
  const redis = getRedisConnection(); // lazyConnect: never connects, the stubbed `eval` is the only method called
  Object.assign(redis, {
    eval: async (_script: string, _keys: number, key: string, limit: number) => {
      rateLimiterCalls.push({ key, limit });
      return 0; // 0 = admitted now
    },
  });
  after(() => redis.disconnect());
});

type SlotOptions = { label?: string; signal?: AbortSignal; queueTimeoutMs?: number | null };
type Pool = {
  name: string;
  run: <T>(task: () => Promise<T>, options?: SlotOptions) => Promise<T>;
  snapshot: () => { active: number; waiting: number; maxConcurrent: number };
  expectedSnapshot: Record<string, number>;
  rateLimitKey: string | null;
  priorityLanes: boolean;
  defaultLabel: string;
  timeoutText: string;
};

const POOLS: Pool[] = [
  {
    name: 'Ollama chat',
    run: (task, options) => ollama.runWithOllamaChatSlot(task, options),
    snapshot: () => ollama.getOllamaChatSlotSnapshot(),
    expectedSnapshot: { active: 0, waiting: 0, maxConcurrent: 1 },
    rateLimitKey: null,
    priorityLanes: true,
    defaultLabel: 'Ollama chat request',
    timeoutText: 'for the local Ollama chat slot. Try again after current AI work finishes.',
  },
  {
    name: 'OpenModel chat',
    run: (task, options) => ollama.runWithOpenModelChatSlot(task, options),
    snapshot: () => ollama.getOpenModelChatSlotSnapshot(),
    expectedSnapshot: { active: 0, waiting: 0, maxConcurrent: 1, requestsPerMinute: 9, windowSeconds: 60 },
    rateLimitKey: 'sims4:openmodel:chat:rpm',
    priorityLanes: false,
    defaultLabel: 'OpenModel chat request',
    timeoutText: 'for the OpenModel chat slot. Try again after current AI work finishes.',
  },
  {
    name: '9Router chat',
    run: (task, options) => ollama.runWithNineRouterChatSlot(task, options),
    snapshot: () => ollama.getNineRouterChatSlotSnapshot(),
    expectedSnapshot: { active: 0, waiting: 0, maxConcurrent: 2, requestsPerMinute: 30, windowSeconds: 60 },
    rateLimitKey: 'sims4:9router:chat:rpm',
    priorityLanes: false,
    defaultLabel: '9Router chat request',
    timeoutText: 'for the 9Router chat slot. Try again after current AI work finishes.',
  },
  {
    name: 'Ollama RAG',
    run: (task, options) => ollama.runWithOllamaRagSlot(task, options),
    snapshot: () => ollama.getOllamaRagSlotSnapshot(),
    expectedSnapshot: { active: 0, waiting: 0, maxConcurrent: 1 },
    rateLimitKey: null,
    priorityLanes: true,
    defaultLabel: 'Ollama RAG request',
    timeoutText: 'for the local Ollama RAG slot. Try again after current local RAG work finishes.',
  },
];

// Lets granted waiters and their tasks run; setImmediate is never mocked here.
async function flush(): Promise<void> {
  for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

// Takes every slot of the pool with a task that runs until `release()`.
async function fillPool(pool: Pool): Promise<{ release: () => Promise<void> }> {
  const releases: Array<() => void> = [];
  const holders = Array.from({ length: pool.snapshot().maxConcurrent }, () =>
    pool.run(() => new Promise<void>((resolve) => releases.push(resolve))),
  );
  await flush();
  assert.equal(pool.snapshot().active, holders.length);
  return {
    release: async () => {
      for (const release of releases) release();
      await Promise.all(holders);
    },
  };
}

// Records how a pending promise settled, so a rejection is never unhandled while the test ticks timers.
function settle<T>(promise: Promise<T>): { result: { status: 'pending' | 'fulfilled' | 'rejected'; value?: unknown } } {
  const box = { result: { status: 'pending' as 'pending' | 'fulfilled' | 'rejected', value: undefined as unknown } };
  promise.then(
    (value) => (box.result = { status: 'fulfilled', value }),
    (error: unknown) => (box.result = { status: 'rejected', value: error }),
  );
  return box;
}

// Every test runs on a fake setTimeout, so a broken pool leaves no real 10-minute queue timer behind: its pending
// promises fail the test at once instead of holding the process open.
function poolTest(name: string, fn: (t: TestContext) => Promise<void> | void): void {
  test(name, { timeout: 10_000 }, (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    return fn(t);
  });
}

for (const pool of POOLS) {
  poolTest(`${pool.name}: default snapshot`, () => {
    assert.deepEqual(pool.snapshot(), pool.expectedSnapshot);
  });

  poolTest(`${pool.name}: start order of queued work`, async () => {
    const callsBefore = rateLimiterCalls.length;
    const { release } = await fillPool(pool);
    const order: string[] = [];
    let running = 0;
    let peak = 0;
    const record = (label: string) => async () => {
      order.push(label);
      running += 1;
      peak = Math.max(peak, running);
      await flush();
      running -= 1;
    };
    const interactive = (label: string) => ollama.runWithLocalAiPriority('interactive', () => pool.run(record(label)));
    const queued = [pool.run(record('b1')), pool.run(record('b2')), interactive('i1'), pool.run(record('b3')), interactive('i2')];
    await flush();
    assert.equal(pool.snapshot().waiting, 5);
    assert.deepEqual(order, []);
    // The rate limiter is consulted once per call, before the call queues for a slot.
    assert.equal(rateLimiterCalls.length - callsBefore, pool.rateLimitKey ? pool.expectedSnapshot.maxConcurrent + 5 : 0);
    for (const call of rateLimiterCalls.slice(callsBefore)) {
      assert.deepEqual(call, { key: pool.rateLimitKey, limit: pool.expectedSnapshot.requestsPerMinute });
    }

    await release();
    await Promise.all(queued);
    assert.deepEqual(order, pool.priorityLanes ? ['i1', 'i2', 'b1', 'b2', 'b3'] : ['b1', 'b2', 'i1', 'b3', 'i2']);
    assert.equal(peak, pool.expectedSnapshot.maxConcurrent);
    assert.deepEqual(pool.snapshot(), pool.expectedSnapshot);
  });

  poolTest(`${pool.name}: a failed task frees its slot and rejects with its own error`, async () => {
    const { release } = await fillPool(pool);
    const failure = new Error('task failed');
    const failing = settle(pool.run(async () => Promise.reject(failure)));
    const next = settle(pool.run(async () => 'next ran'));
    await release();
    await flush();
    assert.deepEqual(failing.result, { status: 'rejected', value: failure });
    assert.deepEqual(next.result, { status: 'fulfilled', value: 'next ran' });
    assert.deepEqual(pool.snapshot(), pool.expectedSnapshot);
  });

  poolTest(`${pool.name}: queue timeout`, async (t) => {
    const { release } = await fillPool(pool);
    const started: string[] = [];
    const task = (label: string) => async () => void started.push(label);
    const byDefault = settle(pool.run(task('default'))); // env default 600000ms, default label
    const clamped = settle(pool.run(task('clamped'), { label: 'clamped', queueTimeoutMs: 10 })); // raised to 1000ms
    const untimed = settle(pool.run(task('untimed'), { label: 'untimed', queueTimeoutMs: 0 })); // no timeout
    await flush();
    assert.equal(pool.snapshot().waiting, 3);

    t.mock.timers.tick(999);
    await flush();
    assert.equal(clamped.result.status, 'pending');
    t.mock.timers.tick(1);
    await flush();
    assert.equal(clamped.result.status, 'rejected');
    assert.equal((clamped.result.value as Error).name, 'OllamaError');
    assert.equal((clamped.result.value as Error).message, `clamped waited 1000ms ${pool.timeoutText}`);
    assert.equal(pool.snapshot().waiting, 2);

    t.mock.timers.tick(598_999);
    await flush();
    assert.equal(byDefault.result.status, 'pending');
    t.mock.timers.tick(1);
    await flush();
    assert.equal(byDefault.result.status, 'rejected');
    assert.equal((byDefault.result.value as Error).message, `${pool.defaultLabel} waited 600000ms ${pool.timeoutText}`);

    t.mock.timers.tick(24 * 60 * 60 * 1000);
    await flush();
    assert.equal(untimed.result.status, 'pending');
    assert.equal(pool.snapshot().waiting, 1);
    await release();
    await flush();
    assert.equal(untimed.result.status, 'fulfilled');
    assert.deepEqual(started, ['untimed']);
    assert.deepEqual(pool.snapshot(), pool.expectedSnapshot);
  });

  poolTest(`${pool.name}: abort before start, while queued and after the grant`, async () => {
    const started: string[] = [];
    const task = (label: string) => async () => void started.push(label);

    const callsBefore = rateLimiterCalls.length;
    const reason = new Error('aborted before start');
    await assert.rejects(pool.run(task('pre-aborted'), { signal: AbortSignal.abort(reason) }), (error) => error === reason);
    assert.equal(rateLimiterCalls.length, callsBefore, 'an aborted signal is refused before the rate limiter');

    const { release } = await fillPool(pool);
    const controller = new AbortController();
    const queuedReason = new Error('aborted while queued');
    const aborted = settle(pool.run(task('aborted'), { signal: controller.signal }));
    const next = settle(pool.run(task('next')));
    await flush();
    assert.equal(pool.snapshot().waiting, 2);
    controller.abort(queuedReason);
    await flush();
    assert.deepEqual(aborted.result, { status: 'rejected', value: queuedReason });
    assert.equal(pool.snapshot().waiting, 1);
    await release();
    await flush();
    assert.equal(next.result.status, 'fulfilled');
    assert.deepEqual(started, ['next']);

    // Once granted, the slot ignores the signal: the task runs to the end and its result is returned.
    const late = new AbortController();
    let finish: () => void = () => undefined;
    const running = pool.run(() => new Promise<string>((resolve) => (finish = () => resolve('finished'))), { signal: late.signal });
    await flush();
    late.abort(new Error('aborted after the grant'));
    await flush();
    finish();
    assert.equal(await running, 'finished');
    assert.deepEqual(pool.snapshot(), pool.expectedSnapshot);
  });
}
