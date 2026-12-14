// Records what service code really enqueued on the test Redis, in a stable order. Timestamped job ids are
// normalized (`semantic-sync-<id>-<ts>` becomes `semantic-sync-<id>-*`) so the result can be compared verbatim.
import { allQueues } from './harness';

export interface RecordedJob {
  queue: string;
  name: string;
  id: string | null;
  data: unknown;
}

export function normalizeJobId(id: string | number | null | undefined): string | null {
  if (id === null || id === undefined) return null;
  // A millisecond timestamp has 13 digits until the year 2286.
  return String(id).replace(/-\d{13}(?=$|-)/g, '-*');
}

export async function recordQueuedJobs(): Promise<RecordedJob[]> {
  const recorded: RecordedJob[] = [];
  for (const queue of allQueues()) {
    for (const job of await queue.getJobs()) {
      recorded.push({ queue: queue.name, name: job.name, id: normalizeJobId(job.id), data: job.data });
    }
  }
  const key = (job: RecordedJob) => JSON.stringify([job.queue, job.name, job.id, job.data]);
  return recorded.sort((a, b) => key(a).localeCompare(key(b)));
}
