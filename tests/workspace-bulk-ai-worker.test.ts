// W7-10b: the full-translate job reaches the full-game run with the options the old
// `npm run ops:full-game-automation-run -- <argv>` child parsed. The fixture holds that argv and its parsed form.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { WorkspaceBulkAiJobData } from '../lib/queue';
import type { RunArgs } from '../services/ops/full-game-automation';

// `lib/env.ts` validates only without this flag; distinct values show which variable each default reads.
delete process.env.SKIP_ENV_VALIDATION;
Object.assign(process.env, {
  ADMIN_PASSWORD: 'workspace-bulk-ai-worker-test',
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

for (const { name, data, resume, argv, options } of cases) {
  test(`full-translate options: ${name}`, async () => {
    const { buildFullTranslateScriptArgs } = await import('../lib/full-translate-args');
    const { parseArgs } = await import('../scripts/ops/full-game-automation-run');
    const sent = buildFullTranslateScriptArgs({ ...BASE_JOB, ...data }, RUN_ID, resume);
    assert.deepEqual(sent.slice(0, 3), ['run', 'ops:full-game-automation-run', '--']);
    assert.deepEqual(sent.slice(3), argv);
    assert.deepEqual(parseArgs(argv), options);
  });
}
