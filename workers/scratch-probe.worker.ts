import { Worker, type Job } from 'bullmq';
import { setTimeout as sleep } from 'node:timers/promises';
import { getRedisConnection } from '../lib/queue';

/** SCRATCH only (`SCRATCH_PROBE_QUEUE=1`): a job that runs for `ms`, to check the worker shutdown without real work. */
export const scratchProbeWorker = new Worker<{ ms: number }>(
  's4hub-probe',
  async (job: Job<{ ms: number }>) => {
    await sleep(job.data.ms);
    return { action: 'probe' };
  },
  { connection: getRedisConnection() }
);
