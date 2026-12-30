// State files of the resumable ops runs and the queue-job checks they poll with (ops F1). Each script passes its own
// state folder, so existing run files stay readable with `--resume`.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export * from '../../../services/ops/job-polling';

export function runStatePath(stateDir: string, runId: string): string {
  return path.join(stateDir, `${runId}.json`);
}

export async function loadRunState<T>(stateDir: string, runId: string): Promise<T> {
  return JSON.parse(await readFile(runStatePath(stateDir, runId), 'utf8')) as T;
}

export async function saveRunState(stateDir: string, state: { runId: string; updatedAt: string }): Promise<void> {
  await mkdir(stateDir, { recursive: true });
  state.updatedAt = new Date().toISOString();
  await writeFile(runStatePath(stateDir, state.runId), `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}
