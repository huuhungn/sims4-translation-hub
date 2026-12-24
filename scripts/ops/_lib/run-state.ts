// State files of the resumable ops runs and the queue-job checks they poll with (ops F1). Each script passes its own
// state folder, so existing run files stay readable with `--resume`.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { OpsJobRow, OpsJobStatus } from '../../../services/ops.service';

export const LIVE_STATUSES: OpsJobStatus[] = ['active', 'waiting', 'delayed', 'paused'];
export const TERMINAL_STATUSES = new Set<OpsJobStatus>(['completed', 'failed']);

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

export function intersects(job: OpsJobRow, ids: Set<number>): boolean {
  return (job.translationIds ?? []).some((id) => ids.has(id));
}

export function createdAfter(job: OpsJobRow, sinceMs: number | null): boolean {
  if (!sinceMs || !job.createdAt) return true;
  const createdMs = new Date(job.createdAt).getTime();
  return Number.isFinite(createdMs) && createdMs >= sinceMs - 60_000;
}

export function getJobRunCircuitKey(job: OpsJobRow): string | null {
  if (!job.data || typeof job.data !== 'object' || Array.isArray(job.data)) return null;
  const value = (job.data as { runCircuitKey?: unknown }).runCircuitKey;
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}
