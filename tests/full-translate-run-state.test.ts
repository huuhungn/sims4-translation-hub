// W6-02: services/full-translate/run-state.ts is the one run-state contract. Files written through it sit where the
// pre-W6-02 readers looked (`.omx` under the cwd, unchanged default) and parse the same way, and old CLI state files
// stay readable through it. The `old*` helpers below are the reader logic of the route (shared.ts) and the CLI at
// refactor-base, with their literal paths.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { resolveRuntimeDir } from '../lib/runtime-paths';
import {
  clearStopRequest,
  createUiFullTranslateRunId,
  defaultJsonReportPath,
  defaultReportPath,
  listRunStates,
  normalizeFullTranslateRunId,
  readState,
  readStopRequest,
  statePath,
  stopRequestPath,
  summarizeState,
  writeRunState,
  writeStopRequest,
} from '../services/full-translate/run-state';

async function oldReadState(runId: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path.join('.omx', 'state', 'full-game-automation-runs', `${runId}.json`), 'utf8'));
  } catch {
    return null;
  }
}

async function oldReadStopRequest(runId: string): Promise<{ runId?: string } | null> {
  try {
    const request = JSON.parse(
      await readFile(path.join('.omx', 'state', 'full-game-automation-runs', `${runId}.stop.json`), 'utf8')
    ) as { runId?: string };
    return request?.runId === runId ? request : null;
  } catch {
    return null;
  }
}

const originalCwd = process.cwd();
let workDir = '';

test.before(() => {
  workDir = mkdtempSync(path.join(tmpdir(), 's4hub-run-state-'));
  process.chdir(workDir);
});

test.after(() => {
  process.chdir(originalCwd);
  rmSync(workDir, { recursive: true, force: true });
});

test('default paths are the pre-W6-02 .omx paths; the override only replaces the root', () => {
  assert.equal(statePath('run-1'), path.join('.omx', 'state', 'full-game-automation-runs', 'run-1.json'));
  assert.equal(stopRequestPath('run-1'), path.join('.omx', 'state', 'full-game-automation-runs', 'run-1.stop.json'));
  assert.equal(defaultReportPath('run-1'), path.join('.omx', 'reports', 'full-game-automation-run-1.md'));
  assert.equal(defaultJsonReportPath('run-1'), path.join('.omx', 'reports', 'full-game-automation-run-1.json'));
  assert.equal(resolveRuntimeDir(undefined), '.omx');
  assert.equal(resolveRuntimeDir('   '), '.omx');
  assert.equal(resolveRuntimeDir(' /data/runtime '), '/data/runtime');
});

test('a state written through the module reads back with the old reader, byte format included', async () => {
  const state = {
    runId: 'w602-write',
    createdAt: '2026-12-24T00:00:00.000Z',
    updatedAt: '2026-12-24T00:00:00.000Z',
    selectedRows: [{ id: 1 }, { id: 2 }, { id: 3 }],
    nextIndex: 2,
    windowSize: 25,
    inFlightWindow: null,
    approvedIds: [1],
    skippedApprovalIds: [2],
    failedJobIds: ['job-a'],
    stopReason: null,
    reportPath: path.join('.omx', 'reports', 'full-game-automation-w602-write.md'),
    jsonReportPath: path.join('.omx', 'reports', 'full-game-automation-w602-write.json'),
    windows: [{ ids: [1, 2], finishedAt: '2026-12-24T00:01:00.000Z', failedJobCount: 1 }],
  };
  await writeRunState(state);
  assert.deepEqual(await oldReadState('w602-write'), state);
  assert.equal(
    await readFile(path.join('.omx', 'state', 'full-game-automation-runs', 'w602-write.json'), 'utf8'),
    `${JSON.stringify(state, null, 2)}\n`
  );
  assert.deepEqual(await readState('w602-write'), state);
  const summary = summarizeState(state);
  assert.equal(summary?.processedCount, 2);
  assert.equal(summary?.pendingCount, 1);
  assert.equal(summary?.failedJobCount, 2);
  assert.equal(summary?.canResume, true);
});

test('stop requests written through the module are seen by the old reader and cleared for it', async () => {
  const request = await writeStopRequest({ runId: 'w602-stop', reason: '  ', requestedBy: 'admin@sims4.local' });
  assert.equal(request.reason, 'Safe stop requested from AI Tasks.');
  assert.deepEqual(await oldReadStopRequest('w602-stop'), request);
  assert.deepEqual(await readStopRequest('w602-stop'), request);
  assert.equal(await readStopRequest(null), null);
  await clearStopRequest('w602-stop');
  assert.equal(await oldReadStopRequest('w602-stop'), null);
  assert.equal(await readStopRequest('w602-stop'), null);
});

test('an existing CLI state file in the old location is listed and summarized; stop files are not runs', async () => {
  const dir = path.join('.omx', 'state', 'full-game-automation-runs');
  mkdirSync(dir, { recursive: true });
  const old = {
    runId: 'full-game-2026-12-01T00-00-00-000Z-abcd1234',
    selectedRows: [{ id: 7 }],
    windows: [{ ids: [7], finishedAt: '2026-12-01T00:05:00.000Z' }],
    inFlightWindow: null,
    reportPath: 'C:\\old\\absolute.md',
    jsonReportPath: '.omx/reports/custom.json',
  };
  writeFileSync(path.join(dir, `${old.runId}.json`), `${JSON.stringify(old, null, 2)}\n`, 'utf8');
  writeFileSync(path.join(dir, `${old.runId}.stop.json`), JSON.stringify({ runId: old.runId }), 'utf8');
  const listed = await listRunStates();
  assert.ok(listed.some((entry) => entry.state.runId === old.runId));
  assert.ok(listed.every((entry) => !entry.filePath.endsWith('.stop.json')));
  const summary = summarizeState(old);
  assert.equal(summary?.done, true);
  assert.equal(summary?.reportPath, defaultReportPath(old.runId)); // a Windows absolute path falls back
  assert.equal(summary?.jsonReportPath, path.join('.omx', 'reports', 'custom.json'));
});

test('a state file whose run id could leave the folder is not listed', async () => {
  await writeRunState({ runId: 'listed-1' });
  writeFileSync(path.join(path.dirname(statePath('listed-1')), 'foreign.json'), JSON.stringify({ runId: '../foreign' }));
  const ids = (await listRunStates()).map((entry) => entry.state.runId);
  assert.ok(ids.includes('listed-1'));
  assert.ok(!ids.includes('../foreign'));
});

test('runId normalization is unchanged', () => {
  assert.equal(normalizeFullTranslateRunId('  run 1/x  '), 'run_1_x');
  assert.equal(normalizeFullTranslateRunId('ok:id_-1'), 'ok:id_-1');
  assert.equal(normalizeFullTranslateRunId('a'.repeat(200)).length, 120);
  const uiId = /^ui-full-game-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/;
  assert.ok(uiId.test(normalizeFullTranslateRunId(null)));
  assert.ok(uiId.test(normalizeFullTranslateRunId('   ')));
  assert.ok(uiId.test(createUiFullTranslateRunId()));
});
