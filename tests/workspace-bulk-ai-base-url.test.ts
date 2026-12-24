import assert from 'node:assert/strict';
import test from 'node:test';
import { buildFullTranslateChildEnv, buildFullTranslateScriptArgs } from '../lib/full-translate-args';
import type { WorkspaceBulkAiJobData } from '../lib/queue';
import { resolveFullTranslateBaseUrl } from '../lib/workspace-queue-utils';
import { parseArgs } from '../scripts/ops/full-game-automation-run';

const HOSTILE_URL = 'http://attacker.example:8080';

// A job queued before this change (or forged by anyone who can write to Redis) still carries `baseUrl`.
const hostileJob = {
  operation: 'full_translate',
  filters: {},
  requestedAt: '2026-12-14T00:00:00.000Z',
  requestedBy: 'test',
  chunkSize: 1,
  runId: 'w1-04-hostile',
  baseUrl: HOSTILE_URL,
};

test('the job data type has no baseUrl, so the enqueueing route cannot write one', () => {
  const data: WorkspaceBulkAiJobData = {
    operation: 'full_translate',
    filters: {},
    requestedAt: hostileJob.requestedAt,
    requestedBy: hostileJob.requestedBy,
    chunkSize: 1,
    // @ts-expect-error baseUrl was removed from WorkspaceBulkAiJobData (security H2)
    baseUrl: HOSTILE_URL,
  };
  assert.equal(data.operation, 'full_translate');
});

test('the full-translate base URL comes from the worker env only, never from job data', () => {
  const envs: Array<[Record<string, string | undefined>, string]> = [
    [{}, 'http://localhost:3000'],
    [{ RUNNING_IN_DOCKER: '1' }, 'http://web:3000'],
    [{ SIMS4_HUB_URL: ' http://hub.internal:3000// ', RUNNING_IN_DOCKER: '1' }, 'http://hub.internal:3000'],
    [{ SIMS4_HUB_URL: '   ' }, 'http://localhost:3000'],
  ];
  for (const [env, expected] of envs) {
    // The job is in scope the way it is for the worker; the resolver has no way to read it.
    assert.equal(resolveFullTranslateBaseUrl({ ...env }), expected);
    assert.notEqual(resolveFullTranslateBaseUrl({ ...env }), hostileJob.baseUrl);
  }
});

test('a hostile baseUrl in job data never reaches the full-translate child run', () => {
  const childEnv = buildFullTranslateChildEnv({ ...process.env, SIMS4_HUB_URL: 'http://hub.internal:3000/' });
  const args = buildFullTranslateScriptArgs(hostileJob as unknown as WorkspaceBulkAiJobData, hostileJob.runId, false);
  // The script reads the first --base-url; there must be exactly one.
  assert.equal(args.filter((arg) => arg === '--base-url').length, 1);
  assert.equal(args[args.indexOf('--base-url') + 1], resolveFullTranslateBaseUrl());
  assert.equal(childEnv.SIMS4_HUB_URL, 'http://hub.internal:3000');
  for (const value of [...args, ...Object.values(childEnv)]) {
    assert.ok(!String(value).includes('attacker.example'), `hostile URL leaked: ${value}`);
  }
});

// The script exits 2 on a flag it does not know, so every flag the worker can send must be one it reads.
test('the full-translate child run accepts every flag the worker sends', () => {
  const job: WorkspaceBulkAiJobData = {
    operation: 'full_translate', filters: {}, requestedAt: hostileJob.requestedAt, requestedBy: 'test', chunkSize: 1,
    evaluationMode: 'deep', startAfterId: 41, maxLlmOptions: 3, deepReviewLimit: 2,
    includeApprovedWarnings: true, clearStop: true, stopAfterWindow: true,
  };
  for (const resume of [false, true]) {
    const args = buildFullTranslateScriptArgs(job, 'w6-05c', resume);
    const parsed = parseArgs(args.slice(args.indexOf('--') + 1));
    assert.equal(resume ? parsed.resume : parsed.runId, 'w6-05c');
    assert.equal(parsed.startAfterId, resume ? null : 41);
    assert.equal(parsed.evaluationMode, 'deep');
    const { maxLlmOptions, deepReviewLimit, poll, includeApprovedWarnings, clearStop, stopAfterWindow } = parsed;
    assert.deepEqual([maxLlmOptions, deepReviewLimit, poll, includeApprovedWarnings, clearStop, stopAfterWindow], [3, 2, true, true, true, true]);
  }
});

test('without an argument the resolver reads process.env', () => {
  // `npm test` forces SIMS4_HUB_URL to a dead URL; set it explicitly so the assertion does not depend on the runner.
  const previous = process.env.SIMS4_HUB_URL;
  process.env.SIMS4_HUB_URL = 'http://127.0.0.1:1/';
  try {
    assert.equal(resolveFullTranslateBaseUrl(), 'http://127.0.0.1:1');
  } finally {
    if (previous === undefined) delete process.env.SIMS4_HUB_URL;
    else process.env.SIMS4_HUB_URL = previous;
  }
});
