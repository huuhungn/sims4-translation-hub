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

export async function getHealth(): Promise<{ healthy: boolean; checks: { database: HealthCheck; redis: HealthCheck } }> {
  const [database, redis] = await Promise.all([
    runCheck(async () => db.execute(sql`select 1`)),
    runCheck(async () => getRedisConnection().ping()),
  ]);
  return { healthy: database === 'ok' && redis === 'ok', checks: { database, redis } };
}
