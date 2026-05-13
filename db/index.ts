import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from './schema';
import dotenv from 'dotenv';

// Load environment variables for scripts
if (typeof process !== 'undefined' && !process.env.DATABASE_URL) {
  dotenv.config();
  dotenv.config({ path: '.env.local', override: true });
}

/**
 * Database connection singleton.
 *
 * Uses postgres.js (the fastest Node.js PostgreSQL driver) with Drizzle ORM.
 * Connection pooling is handled by postgres.js internally.
 *
 * Note: env.ts is NOT imported here to avoid circular dependency issues
 * during Drizzle Kit migrations. Instead, we read DATABASE_URL directly
 * from process.env with a fallback.
 */
const connectionString = process.env.DATABASE_URL;

const isBuildStep = process.env.SKIP_ENV_VALIDATION === '1' || process.env.npm_lifecycle_event === 'build';

if (!connectionString && !isBuildStep) {
  throw new Error(
    'DATABASE_URL environment variable is not set.\n' +
      'See .env.example for the required format.'
  );
}

// Provide a dummy connection string during build if missing
const safeConnectionString = connectionString || 'postgres://dummy:dummy@localhost:5432/dummy';

const poolSize = Number(process.env.DB_POOL_SIZE) || 10;

const client = postgres(safeConnectionString, {
  max: poolSize,
  idle_timeout: 20,
  connect_timeout: 10,
});

/**
 * Drizzle ORM instance with full schema awareness.
 * Use `db.query.*` for relational queries or `db.select()` for SQL-like queries.
 */
export const db = drizzle(client, { schema });

export type Database = typeof db;
