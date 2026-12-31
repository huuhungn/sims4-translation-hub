import { sql } from 'drizzle-orm';
import { db } from '@/db';
import { getRedisConnection } from '@/lib/queue';

export type HealthCheck = 'ok' | 'down';

const CHECK_TIMEOUT_MS = 2_000;

/** A dependency that hangs counts as down: Redis retries for ever and Postgres queues, so neither fails by itself. */
export async function runCheck(check: () => Promise<unknown>, timeoutMs = CHECK_TIMEOUT_MS): Promise<HealthCheck> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<HealthCheck>((resolve) => {
    timer = setTimeout(() => resolve('down'), timeoutMs);
  });
  try {
    return await Promise.race([check().then((): HealthCheck => 'ok', (): HealthCheck => 'down'), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

type Health = { healthy: boolean; checks: { database: HealthCheck; redis: HealthCheck } };

const REUSE_MS = 5_000;
let latest: { startedAt: number; result: Promise<Health> } | null = null;

/**
 * Callers within 5 seconds share one check: the route is public, and a ping to a dead Redis waits in memory until it
 * returns. "down" also covers a database whose pool is full for longer than the timeout.
 */
export function getHealth(): Promise<Health> {
  if (!latest || Date.now() - latest.startedAt > REUSE_MS) latest = { startedAt: Date.now(), result: checkHealth() };
  return latest.result;
}

async function checkHealth(): Promise<Health> {
  const [database, redis] = await Promise.all([
    runCheck(async () => db.execute(sql`select 1`)),
    runCheck(async () => getRedisConnection().ping()),
  ]);
  return { healthy: database === 'ok' && redis === 'ok', checks: { database, redis } };
}
