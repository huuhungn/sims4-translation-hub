import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { sql } from 'drizzle-orm';
import { loadLocalEnvFile } from '../lib/load-local-env';
import {
  DEFAULT_BACKUP_DIR,
  databaseNameFromUrl,
  decideMigrate,
  pendingMigrations,
  type DumpFile,
  type JournalEntry,
} from './migrate-gate';

function listDumps(dir: string): DumpFile[] {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return []; // missing directory (for example inside a container): no dump can satisfy the gate
  }
  return names
    .filter((name) => name.endsWith('.dump'))
    .map((name) => {
      const file = path.join(dir, name);
      return {
        name,
        mtimeMs: statSync(file).mtimeMs,
        hasSha256: existsSync(`${file}.sha256`),
        hasSlimFixups: existsSync(`${file}.slim-fixups.sql`),
      };
    });
}

async function main() {
  loadLocalEnvFile();

  const migrationsFolder = path.resolve(process.cwd(), 'db', 'migrations');
  console.log(`[db:migrate] Running Drizzle migrations from ${migrationsFolder}...`);

  try {
    const { db } = await import('./index');
    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) throw new Error('DATABASE_URL is not set.');
    const dbName = databaseNameFromUrl(databaseUrl);

    const journal = JSON.parse(readFileSync(path.join(migrationsFolder, 'meta', '_journal.json'), 'utf8')) as {
      entries: JournalEntry[];
    };
    const [{ present }] = await db.execute<{ present: boolean }>(
      sql`select to_regclass('drizzle.__drizzle_migrations') is not null as present`,
    );
    let appliedCount = 0;
    let lastCreatedAt: number | null = null;
    if (present) {
      const [row] = await db.execute<{ applied: number; last: string | null }>(
        sql`select count(*)::int as applied, max(created_at)::text as last from drizzle.__drizzle_migrations`,
      );
      appliedCount = row.applied;
      lastCreatedAt = row.last === null ? null : Number(row.last);
    }

    const pending = pendingMigrations(journal.entries, lastCreatedAt);
    console.log(`[db:migrate] Database ${dbName}: ${pending.length} pending migration(s).`);
    for (const entry of pending) console.log(`[db:migrate]   pending ${entry.tag} (when ${entry.when})`);

    const backupDir = process.env.MIGRATE_BACKUP_DIR || DEFAULT_BACKUP_DIR;
    const decision = decideMigrate({ pending, dbName, appliedCount, dumps: listDumps(backupDir), nowMs: Date.now() });
    if (decision.kind === 'up-to-date') {
      console.log('[db:migrate] Nothing to apply.');
      process.exit(0);
    }
    if (decision.kind === 'refuse') {
      console.error(`[db:migrate] Refused: ${decision.reason} (looked in ${backupDir}).`);
      process.exit(1);
    }
    console.log(`[db:migrate] Allowed: ${decision.reason}.`);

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
