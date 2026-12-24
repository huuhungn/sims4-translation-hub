// A full-translate run id becomes a file name: an id that could leave the state or report folder is refused by the path
// helpers and answered with 400 by both routes, before any query.
import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import type { OpsJobRow } from '../services/ops.service';
import { getFullTranslateJobRunId } from '../app/api/workspace/full-translate/shared';
import { POST as startRun } from '../app/api/workspace/full-translate/route';
import { POST as stopRun } from '../app/api/workspace/full-translate/stop/route';
import {
  createUiFullTranslateRunId,
  defaultJsonReportPath,
  defaultReportPath,
  normalizeFullTranslateRunId,
  readStopRequest,
  statePath,
  stopRequestPath,
} from '../services/full-translate/run-state';

const BAD_IDS = ['../../../etc/passwd', '..', 'a/b', 'a\\b', 'run.1', 'run 1', 'run-1\n', '--json-report', 'a'.repeat(121)];
const PATH_HELPERS = { statePath, stopRequestPath, defaultReportPath, defaultJsonReportPath };

for (const [name, helper] of Object.entries(PATH_HELPERS)) {
  test(`${name} refuses an id that is not a plain file name`, () => {
    for (const id of [...BAD_IDS, '']) assert.throws(() => helper(id), /Invalid full-translate run id/, id);
    for (const id of [createUiFullTranslateRunId(), normalizeFullTranslateRunId('../x y'), normalizeFullTranslateRunId('--json-report'), 'ok:id_-1']) {
      assert.ok(helper(id).includes(id));
    }
  });
}

test('the id of a job is the one its worker uses, so a stop request reaches the run', () => {
  const job = (runId: string) => ({ data: { runId } }) as unknown as OpsJobRow;
  assert.equal(getFullTranslateJobRunId(job('my.run')), normalizeFullTranslateRunId('my.run'));
  assert.equal(getFullTranslateJobRunId(job('  ')), null);
});

test('such an id has no stop request', async () => {
  assert.equal(await readStopRequest('../x'), null);
});

for (const [name, handler] of Object.entries({ start: startRun, stop: stopRun })) {
  test(`the ${name} route answers 400 to such an id`, async () => {
    // The routes trim the id first, so a trailing line break is fine there.
    for (const runId of BAD_IDS.filter((id) => id === id.trim())) {
      const response = await handler(
        new NextRequest('http://localhost/api/workspace/full-translate', { method: 'POST', body: JSON.stringify({ runId }) }),
      );
      assert.equal(response.status, 400, runId);
    }
  });
}
