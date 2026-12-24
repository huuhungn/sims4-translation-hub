// W1-03 Redis auth probe (SCRATCH, then live in D1). Run where REDIS_URL is set: inside the web or worker container
// (`docker exec <c> npx tsx scripts/ops/redis-auth-probe.ts`) or on the host. It never touches Postgres and never adds
// a job to a real queue: it PINGs through getRedisConnection(), reads getJobCounts() of every real queue, runs one
// no-op job on its own queue `s4hub-auth-probe` (then obliterates it; `s4hub-probe` belongs to the SCRATCH worker), and
// checks that the same URL without its password gets NOAUTH. Prints no secret. Exit 0 only when every check passes.
import { Queue, QueueEvents, Worker } from 'bullmq';
import IORedis from 'ioredis';

import {
  DICTIONARY_REFERENCE_INDEX_QUEUE_NAME,
  EVALUATION_QUEUE_NAME,
  KNOWLEDGE_SYNC_QUEUE_NAME,
  SEMANTIC_INDEX_QUEUE_NAME,
  WORKSPACE_AI_GENERATION_QUEUE_NAME,
  WORKSPACE_BATCH_TRANSLATE_QUEUE_NAME,
  WORKSPACE_BULK_AI_QUEUE_NAME,
  getRedisConnection,
} from '@/lib/queue';
import { parseFlags } from './_lib/cli';

const REAL_QUEUES = [
  EVALUATION_QUEUE_NAME,
  SEMANTIC_INDEX_QUEUE_NAME,
  WORKSPACE_BATCH_TRANSLATE_QUEUE_NAME,
  WORKSPACE_AI_GENERATION_QUEUE_NAME,
  WORKSPACE_BULK_AI_QUEUE_NAME,
  DICTIONARY_REFERENCE_INDEX_QUEUE_NAME,
  KNOWLEDGE_SYNC_QUEUE_NAME,
];
const PROBE_QUEUE = 's4hub-auth-probe';

async function main() {
  parseFlags(process.argv.slice(2), []);
  const connection = getRedisConnection();
  if (!connection.options.password) throw new Error('REDIS_URL carries no password');
  console.log(`PING (authenticated): ${await connection.ping()}`);

  for (const name of REAL_QUEUES) {
    // skipMetasUpdate: the Queue constructor otherwise HMSETs bull:<name>:meta, a write on a live queue.
    const queue = new Queue(name, { connection, skipMetasUpdate: true });
    console.log(`getJobCounts ${name}: ${JSON.stringify(await queue.getJobCounts())}`);
    await queue.close();
  }

  const probe = new Queue(PROBE_QUEUE, { connection });
  const events = new QueueEvents(PROBE_QUEUE, { connection: connection.duplicate() });
  const worker = new Worker(PROBE_QUEUE, async () => 'ok', { connection: connection.duplicate() });
  try {
    await events.waitUntilReady();
    const job = await probe.add('noop', {});
    console.log(`probe job ${job.id}: ${await job.waitUntilFinished(events, 30_000)}`);
  } finally {
    await worker.close();
    await events.close();
    await probe.obliterate({ force: true });
    await probe.close();
  }

  const anonymous = new IORedis({ ...connection.options, password: undefined, username: undefined, lazyConnect: true, maxRetriesPerRequest: 1 });
  anonymous.on('error', () => {}); // the expected NOAUTH also arrives as an 'error' event
  try {
    await anonymous.ping();
    throw new Error('unauthenticated PING succeeded');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!message.includes('NOAUTH')) throw error;
    console.log(`PING (no password): ${message}`);
  } finally {
    anonymous.disconnect();
  }
  await connection.quit();
  console.log('redis-auth-probe: OK');
}

// Explicit exit: BullMQ and ioredis can leave reconnect timers that keep the process alive after every close().
main().then(() => process.exit(0)).catch((error) => {
  console.error(`redis-auth-probe: FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
