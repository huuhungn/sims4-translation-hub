import assert from 'node:assert/strict';

// With one local Ollama slot, an interactive call (a person waiting on one suggestion) must not queue
// behind bulk or evaluation calls that were already waiting. Each lane stays first-come, first-served.
process.env.SKIP_ENV_VALIDATION = '';
process.env.DATABASE_URL ||= 'postgres://test:test@127.0.0.1:1/test';
process.env.ADMIN_PASSWORD ||= 'test';
process.env.ADMIN_SESSION_SECRET ||= 'test-only-session-secret-0123456789';
process.env.OLLAMA_CHAT_MAX_CONCURRENT = '1';
process.env.OLLAMA_RAG_MAX_CONCURRENT = '1';

type SlotRunner = <T>(task: () => Promise<T>) => Promise<T>;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const ollama = await import('../services/ollama.service');
  const runners: Array<[string, SlotRunner]> = [
    ['chat', (task) => ollama.runWithOllamaChatSlot(task)],
    ['rag', (task) => ollama.runWithOllamaRagSlot(task)],
  ];

  assert.equal(ollama.getLocalAiPriority(), 'background', 'work outside a lane is background');

  for (const [name, run] of runners) {
    const order: string[] = [];
    let releaseHolder: () => void = () => undefined;
    const holder = run(() => new Promise<void>((resolve) => (releaseHolder = resolve)));
    const record = (label: string) => async () => {
      order.push(label);
    };
    const interactive = (label: string) => ollama.runWithLocalAiPriority('interactive', () => run(record(label)));

    const queued = [
      run(record('b1')),
      run(record('b2')),
      interactive('i1'),
      run(record('b3')),
      interactive('i2'),
    ];
    await sleep(5);
    releaseHolder();
    await Promise.all([holder, ...queued]);
    assert.deepEqual(order, ['i1', 'i2', 'b1', 'b2', 'b3'], `${name} slot order`);
  }

  // Time an interactive call queued behind five background calls of HOLD_MS each, with and without its lane.
  const HOLD_MS = 40;
  const measureWait = async (priority: 'interactive' | 'background') => {
    const background = Array.from({ length: 6 }, () => ollama.runWithOllamaChatSlot(() => sleep(HOLD_MS)));
    await sleep(1);
    const queuedAt = Date.now();
    const waitedMs = await ollama.runWithLocalAiPriority(priority, () =>
      ollama.runWithOllamaChatSlot(async () => Date.now() - queuedAt)
    );
    await Promise.all(background);
    return waitedMs;
  };
  const fifoWaitMs = await measureWait('background');
  const priorityWaitMs = await measureWait('interactive');
  assert.ok(fifoWaitMs >= HOLD_MS * 5, `first-come wait ${fifoWaitMs}ms`);
  assert.ok(priorityWaitMs < HOLD_MS * 2, `interactive wait ${priorityWaitMs}ms`);
  console.log(
    `interactive call behind 5 queued background calls of ${HOLD_MS}ms: ` +
      `first-come ${fifoWaitMs}ms, interactive lane ${priorityWaitMs}ms`
  );

  console.log('local AI priority: ok');
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
