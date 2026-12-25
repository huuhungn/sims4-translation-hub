// Rate-limiter and refusal-text characterization (W7-08a). `tests/slot-pools.test.ts` (W3-07) stubs the Redis limiter
// so that it always admits and always aborts with a reason; this file pins the rest before the four pools become one
// factory: how OpenModel and 9Router wait when the limiter says no, how the limits are read from the env, and the
// fallback text of every abort that carries no reason (`abort(null)`).
import assert from 'node:assert/strict';
import test, { after, before, beforeEach, type TestContext } from 'node:test';

// Same env setup as slot-pools.test.ts: parse the schema, without the developer's own pool settings.
delete process.env.SKIP_ENV_VALIDATION;
for (const pool of ['OLLAMA_CHAT', 'OPENMODEL_CHAT', 'NINEROUTER_CHAT', 'OLLAMA_RAG']) {
  for (const suffix of ['MAX_CONCURRENT', 'QUEUE_TIMEOUT_MS', 'MAX_REQUESTS_PER_MINUTE']) delete process.env[`${pool}_${suffix}`];
}
Object.assign(process.env, {
  ADMIN_PASSWORD: 'slot-test-not-a-secret',
  OLLAMA_UNLOAD_EMBED_BEFORE_CHAT: '0',
});

let ollama!: typeof import('../services/ollama.service');
let env!: Record<string, unknown>;
let evalCalls: unknown[][] = [];
let evalAnswer: () => unknown = () => 0;
before(async () => {
  ollama = await import('../services/ollama.service');
  env = (await import('../lib/env')).env as unknown as Record<string, unknown>;
  const { getRedisConnection } = await import('../lib/queue');
  const redis = getRedisConnection(); // lazyConnect: never connects, the stubbed `eval` is the only method called
  Object.assign(redis, {
    eval: async (...args: unknown[]) => {
      evalCalls.push(args);
      return evalAnswer();
    },
  });
  after(() => redis.disconnect());
});
beforeEach(() => {
  evalCalls = [];
  evalAnswer = () => 0;
});

type Options = { label?: string; signal?: AbortSignal };
type Pool = {
  name: string; // as the refusal texts spell it
  slot: string;
  envPrefix: string;
  defaults: { maxConcurrent: number; requestsPerMinute?: number };
  run: (task: () => Promise<unknown>, options?: Options) => Promise<unknown>;
  snapshot: () => { active: number; waiting: number; maxConcurrent: number; requestsPerMinute?: number };
};
const LIMITED: Array<Pool & { key: string; limit: number }> = [
  {
    name: 'OpenModel',
    slot: 'OpenModel chat slot',
    envPrefix: 'OPENMODEL_CHAT',
    defaults: { maxConcurrent: 1, requestsPerMinute: 9 },
    run: (task, options) => ollama.runWithOpenModelChatSlot(task, options),
    snapshot: () => ollama.getOpenModelChatSlotSnapshot(),
    key: 'sims4:openmodel:chat:rpm',
    limit: 9,
  },
  {
    name: '9Router',
    slot: '9Router chat slot',
    envPrefix: 'NINEROUTER_CHAT',
    defaults: { maxConcurrent: 2, requestsPerMinute: 30 },
    run: (task, options) => ollama.runWithNineRouterChatSlot(task, options),
    snapshot: () => ollama.getNineRouterChatSlotSnapshot(),
    key: 'sims4:9router:chat:rpm',
    limit: 30,
  },
];
const LOCAL: Pool[] = [
  {
    name: 'Ollama chat',
    slot: 'local Ollama chat slot',
    envPrefix: 'OLLAMA_CHAT',
    defaults: { maxConcurrent: 1 },
    run: (task, options) => ollama.runWithOllamaChatSlot(task, options),
    snapshot: () => ollama.getOllamaChatSlotSnapshot(),
  },
  {
    name: 'Ollama RAG',
    slot: 'local Ollama RAG slot',
    envPrefix: 'OLLAMA_RAG',
    defaults: { maxConcurrent: 1 },
    run: (task, options) => ollama.runWithOllamaRagSlot(task, options),
    snapshot: () => ollama.getOllamaRagSlotSnapshot(),
  },
];

async function flush(): Promise<void> {
  for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

function limiterTest(name: string, fn: (t: TestContext) => Promise<void>): void {
  test(name, { timeout: 10_000 }, (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    return fn(t);
  });
}

const refusal = (message: string) => ({ name: 'OllamaError', message });

for (const pool of LIMITED) {
  limiterTest(`${pool.name}: a refused call waits the answer plus 50ms, at most one window, then asks again`, async (t) => {
    const answers: unknown[] = [500, 120_000, '0'];
    evalAnswer = () => answers.shift();
    let started = false;
    const done = pool.run(async () => {
      started = true;
    });
    await flush();
    assert.equal(evalCalls.length, 1);
    assert.equal(pool.snapshot().active, 0, 'a call held by the limiter takes no slot');
    t.mock.timers.tick(549);
    await flush();
    assert.equal(evalCalls.length, 1);
    t.mock.timers.tick(1);
    await flush();
    assert.equal(evalCalls.length, 2);
    t.mock.timers.tick(59_999);
    await flush();
    assert.equal(evalCalls.length, 2);
    assert.equal(started, false);
    t.mock.timers.tick(1);
    await done;
    assert.equal(evalCalls.length, 3);
    assert.equal(started, true);

    for (const [script, keyCount, key, limit, now, windowMs, member] of evalCalls) {
      assert.match(String(script), /ZREMRANGEBYSCORE[\s\S]*ZCARD[\s\S]*ZADD[\s\S]*PEXPIRE/);
      assert.deepEqual([keyCount, key, limit, windowMs], [1, pool.key, pool.limit, 60_000]);
      assert.ok(String(member).startsWith(`${String(now)}:${process.pid}:`));
    }
    assert.equal(new Set(evalCalls.map((call) => call[6])).size, 3, 'every ask uses its own member');
  });

  limiterTest(`${pool.name}: an answer that is not a number admits the call`, async () => {
    evalAnswer = () => 'not a number';
    assert.equal(await pool.run(async () => 'ran'), 'ran');
    assert.equal(evalCalls.length, 1);
  });

  limiterTest(`${pool.name}: abort while the limiter holds the call`, async (t) => {
    evalAnswer = () => 5_000;
    const task = async () => assert.fail('must not start');
    const reason = new Error('aborted while rate limited');
    // Both limiters say "OpenModel rate limit" when the abort has no reason.
    const cases: Array<[unknown, Options, unknown]> = [
      [reason, {}, reason],
      [null, {}, refusal(`${pool.name} chat request was canceled while waiting for the OpenModel rate limit.`)],
      [null, { label: 'row 7' }, refusal('row 7 was canceled while waiting for the OpenModel rate limit.')],
    ];
    for (const [abortReason, options, expected] of cases) {
      evalCalls = [];
      const controller = new AbortController();
      const refused = assert.rejects(pool.run(task, { ...options, signal: controller.signal }), (error) => {
        if (expected === reason) assert.equal(error, reason);
        else assert.deepEqual({ name: (error as Error).name, message: (error as Error).message }, expected);
        return true;
      });
      await flush();
      controller.abort(abortReason);
      await refused;
      t.mock.timers.tick(60_000);
      await flush();
      assert.equal(evalCalls.length, 1, 'the limiter is not asked again');
    }
  });

  limiterTest(`${pool.name}: abort without a reason before and right after the limiter`, async () => {
    const task = async () => assert.fail('must not start');
    await assert.rejects(
      pool.run(task, { signal: AbortSignal.abort(null) }),
      refusal(`${pool.name} chat request was canceled before it reached the ${pool.name} rate limiter.`),
    );
    assert.equal(evalCalls.length, 0);

    const controller = new AbortController();
    evalAnswer = () => {
      controller.abort(null);
      return 0;
    };
    await assert.rejects(
      pool.run(task, { label: 'row 7', signal: controller.signal }),
      refusal(`${pool.name} chat request was canceled before it started.`),
    );
    assert.equal(pool.snapshot().active, 0);
  });
}

for (const pool of LOCAL) {
  limiterTest(`${pool.name}: abort without a reason before the start`, async () => {
    await assert.rejects(
      pool.run(async () => assert.fail('must not start'), { label: 'row 7', signal: AbortSignal.abort(null) }),
      refusal(`${pool.name} request was canceled before it started.`),
    );
    assert.equal(evalCalls.length, 0);
  });
}

for (const pool of [...LIMITED, ...LOCAL]) {
  limiterTest(`${pool.name}: abort without a reason while queued for a slot`, async () => {
    const releases: Array<() => void> = [];
    const holders = Array.from({ length: pool.defaults.maxConcurrent }, () =>
      pool.run(() => new Promise<void>((resolve) => releases.push(resolve))),
    );
    await flush();
    const controller = new AbortController();
    const refused = assert.rejects(
      pool.run(async () => assert.fail('must not start'), { label: 'row 7', signal: controller.signal }),
      refusal(`row 7 was canceled while waiting for the ${pool.slot}.`),
    );
    await flush();
    assert.equal(pool.snapshot().waiting, 1);
    controller.abort(null);
    await refused;
    for (const release of releases) release();
    await Promise.all(holders);
    assert.deepEqual([pool.snapshot().active, pool.snapshot().waiting], [0, 0]);
  });

  test(`${pool.name}: limits are read from the env on every call`, (t) => {
    const read = (suffix: string, value: unknown) => {
      const key = `${pool.envPrefix}_${suffix}`;
      const saved = env[key];
      t.after(() => (env[key] = saved));
      env[key] = value;
      return pool.snapshot();
    };
    for (const invalid of [undefined, 'x', 0, -1, Infinity]) {
      assert.equal(read('MAX_CONCURRENT', invalid).maxConcurrent, pool.defaults.maxConcurrent);
    }
    assert.equal(read('MAX_CONCURRENT', '3.9').maxConcurrent, 3);
    if (pool.defaults.requestsPerMinute === undefined) return;
    for (const invalid of [undefined, 'x', 0, -1, Infinity]) {
      assert.equal(read('MAX_REQUESTS_PER_MINUTE', invalid).requestsPerMinute, pool.defaults.requestsPerMinute);
    }
    // OpenModel's own quota caps it at 10 a minute; 9Router has no cap here.
    assert.equal(read('MAX_REQUESTS_PER_MINUTE', '45.5').requestsPerMinute, pool.name === 'OpenModel' ? 10 : 45);
  });
}
