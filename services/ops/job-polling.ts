// The queue-job checks the resumable ops runs poll with (ops F1).
import type { OpsJobRow, OpsJobStatus } from '../ops.service';

export const LIVE_STATUSES: OpsJobStatus[] = ['active', 'waiting', 'delayed', 'paused'];
export const TERMINAL_STATUSES = new Set<OpsJobStatus>(['completed', 'failed']);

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
