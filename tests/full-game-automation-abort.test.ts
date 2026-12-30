// W7-10b1: `runFullGameAutomation` reports its lines to `log` and ends on `signal`, on a saved state with a window in
// flight. The queue is stubbed; no hub call may follow the abort.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';

const runtimeDir = mkdtempSync(path.join(tmpdir(), 'full-game-abort-'));
after(() => rmSync(runtimeDir, { recursive: true, force: true }));
process.env.SIMS4_HUB_RUNTIME_DIR = runtimeDir;

const RUN_ID = 'w7-10b';
let listJobs: (status: string) => unknown[] = () => [];
const requireCjs = createRequire(__filename);
const opsService = requireCjs('../services/ops.service');
requireCjs.cache[requireCjs.resolve('../services/ops.service')]!.exports = {
  ...opsService,
  listOpsJobs: async ({ status }: { status: string }) => ({ jobs: listJobs(status) }),
};

async function abortedRun(onList: (status: string, abort: () => void) => unknown[]): Promise<{ lines: string[]; hubCalls: number }> {
  const { runFullGameAutomation } = await import('../services/ops/full-game-automation');
  const { parseArgs } = await import('../scripts/ops/full-game-automation-run');
  const { statePath } = await import('../services/full-translate/run-state');
  const window = { index: 1, ids: [1], translateIds: [1], evaluateIds: [1], deepEvaluateIds: [], runCircuitKey: 'k',
    phase: 'translate', translateQueuedAtMs: 1, evaluateQueuedAtMs: null, deepEvaluateQueuedAtMs: null };
  mkdirSync(path.dirname(statePath(RUN_ID)), { recursive: true });
  writeFileSync(statePath(RUN_ID), JSON.stringify({ runId: RUN_ID, inFlightWindow: window, windows: [], stopReason: null }));

  const reason = new Error('stopped by the user');
  const controller = new AbortController();
  listJobs = (status) => onList(status, () => controller.abort(reason));
  const lines: string[] = [];
  let hubCalls = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    hubCalls += 1;
    return Response.json({ success: true, data: {} });
  };
  try {
    // An hour between polls: only the abort can end the wait.
    const options = parseArgs(['--resume', RUN_ID, '--poll', '--interval-ms', '3600000']);
    await assert.rejects(
      runFullGameAutomation(options, { log: (line) => lines.push(line), signal: controller.signal }),
      reason
    );
  } finally {
    globalThis.fetch = realFetch;
  }
  return { lines, hubCalls };
}

test('an abort ends the wait for queued jobs at once', async () => {
  const { lines, hubCalls } = await abortedRun((status, abort) => {
    if (status !== 'active') return [];
    setTimeout(abort, 20);
    return [{ id: '1', status: 'active', translationIds: [1], createdAt: null }];
  });
  assert.deepEqual(lines, ['[full-game-automation] waiting for 1 batch_translate job(s).']);
  assert.equal(hubCalls, 0);
});

test('an abort after the jobs finished stops the run before its next hub call', async () => {
  const { hubCalls } = await abortedRun((status, abort) => {
    if (status === 'completed') abort();
    return [];
  });
  assert.equal(hubCalls, 0);
});
