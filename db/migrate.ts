import path from 'node:path';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { sql } from 'drizzle-orm';
import { loadLocalEnvFile } from '../lib/load-local-env';

async function main() {
  loadLocalEnvFile();

  const migrationsFolder = path.resolve(process.cwd(), 'db', 'migrations');
  console.log(`[db:migrate] Running Drizzle migrations from ${migrationsFolder}...`);

  try {
    const { db } = await import('./index');
    console.log('[db:migrate] Ensuring pgvector extension is enabled...');
    await db.execute(sql`CREATE EXTENSION IF NOT EXISTS vector;`);
    await migrate(db, { migrationsFolder });
    console.log('[db:migrate] Migrations completed successfully.');
    process.exit(0);
  } catch (error) {
    console.error('[db:migrate] Migration failed.', error);
    process.exit(1);
  }
}

void main();
