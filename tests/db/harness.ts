// DB test harness. Runs only in the children of `npm run test:db` (`scripts/run-tests.mjs --db`), whose parent guard
// already pointed DATABASE_URL and REDIS_URL at the TEST stack. The checks below repeat that in the child.
import path from 'node:path';
import { after, beforeEach } from 'node:test';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { db } from '@/db';
import {
  getDictionaryReferenceIndexQueue,
  getEvaluationQueue,
  getKnowledgeSyncQueue,
  getRedisConnection,
  getSemanticIndexQueue,
  getWorkspaceAiGenerationQueue,
  getWorkspaceBatchTranslateQueue,
  getWorkspaceBulkAiQueue,
} from '@/lib/queue';
import { TEST_REDIS_PORT, urlEndpoint } from '../../scripts/run-tests.mjs';
import { resetSeedBudget } from './seed';

export function assertTestTargets(env: NodeJS.ProcessEnv = process.env): void {
  const database = urlEndpoint(env.DATABASE_URL ?? '');
  if (!database || database.kind !== 'postgres' || !database.database.endsWith('_test') || database.query) {
    throw new Error('DB test harness: DATABASE_URL is not a postgres database whose name ends in _test, without a query string; refusing.');
  }
  const redis = urlEndpoint(env.REDIS_URL ?? '');
  if (!redis || redis.kind !== 'redis' || redis.port !== TEST_REDIS_PORT || redis.host !== '127.0.0.1' || redis.query) {
    throw new Error(`DB test harness: REDIS_URL is not the loopback TEST Redis on port ${TEST_REDIS_PORT}, without a query string; refusing.`);
  }
}

assertTestTargets();

/** Every BullMQ queue the app defines (lib/queue.ts). */
export function allQueues() {
  return [
    getEvaluationQueue(),
    getSemanticIndexQueue(),
    getWorkspaceBatchTranslateQueue(),
    getWorkspaceAiGenerationQueue(),
    getWorkspaceBulkAiQueue(),
    getDictionaryReferenceIndexQueue(),
    getKnowledgeSyncQueue(),
  ].map((queue) => {
    if (!('obliterate' in queue)) throw new Error('DB test harness: got a no-op queue; is this a build phase?');
    return queue;
  });
}

/** Once per run (tests/db/setup.ts): drop both schemas and rebuild them with the drizzle migrator. */
export async function migrateFreshTestDatabase(): Promise<void> {
  assertTestTargets();
  // Own single connection, so the migrations' NOTICE lines stay out of the test output.
  const client = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
  try {
    const migrationDb = drizzle(client);
    await migrationDb.execute(sql.raw('DROP SCHEMA IF EXISTS drizzle CASCADE'));
    await migrationDb.execute(sql.raw('DROP SCHEMA IF EXISTS public CASCADE'));
    await migrationDb.execute(sql.raw('CREATE SCHEMA public'));
    // Same order as db/migrate.ts: the extension first, then the journal.
    await migrationDb.execute(sql.raw('CREATE EXTENSION IF NOT EXISTS vector'));
    await migrate(migrationDb, { migrationsFolder: path.resolve(process.cwd(), 'db', 'migrations') });
  } finally {
    await client.end();
  }
}

/** Before each test: empty every app table (not the drizzle journal) and every queue. */
export async function resetTestData(): Promise<void> {
  assertTestTargets();
  const rows = await db.execute<{ tablename: string }>(
    sql`select tablename from pg_tables where schemaname = 'public' order by tablename`,
  );
  const tables = rows.map((row) => `"public"."${row.tablename}"`);
  if (tables.length > 0) {
    await db.execute(sql.raw(`TRUNCATE ${tables.join(', ')} RESTART IDENTITY CASCADE`));
  }
  for (const queue of allQueues()) await queue.obliterate({ force: true });
  resetSeedBudget();
}

export async function closeTestConnections(): Promise<void> {
  for (const queue of allQueues()) await queue.close();
  await getRedisConnection().quit();
  await db.$client.end();
}

/** Call once at the top of a `*.db.test.ts` file: isolates every test and closes the pools at the end. */
export function registerTestDatabaseHooks(): void {
  beforeEach(resetTestData);
  after(closeTestConnections);
}
