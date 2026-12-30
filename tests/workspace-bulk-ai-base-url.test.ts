import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorkspaceBulkAiJobData } from '../lib/queue';
import { resolveFullTranslateBaseUrl } from '../lib/workspace-queue-utils';
import { buildFullTranslateRunArgs } from '../services/full-translate/run-args';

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

test('a hostile baseUrl in job data never reaches the full-translate run', () => {
  const options = buildFullTranslateRunArgs(hostileJob as unknown as WorkspaceBulkAiJobData, hostileJob.runId, false);
  assert.equal(options.baseUrl, resolveFullTranslateBaseUrl());
  assert.ok(!JSON.stringify(options).includes('attacker.example'), 'hostile URL leaked');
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
