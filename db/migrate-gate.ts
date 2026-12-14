// Migrate gate (SPEC G3, db H3/M6): pure decisions for db/migrate.ts, so they are testable without a database.

export interface JournalEntry {
  idx: number;
  tag: string;
  when: number;
}

export interface DumpFile {
  name: string;
  mtimeMs: number;
  hasSha256: boolean;
  hasSlimFixups: boolean;
}

export type GateDecision =
  | { kind: 'up-to-date' }
  | { kind: 'allow'; reason: string }
  | { kind: 'refuse'; reason: string };

export const DUMP_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_BACKUP_DIR = 'D:\\dev-cold';
export const REFUSAL_HINT = 'apply migrations through D-PROC from the host';

// Full-series dumps written by scripts/ops/backup-db.ps1 before a schema change; a Slim purpose never matches.
const FULL_DUMP_NAME = /^Sims4Hub_(PreMigration|PreDeploy)_\d{4}-\d{2}-\d{2}_v\d+\.dump$/;

/**
 * The drizzle-orm migrator's own rule: an entry is applied only when its `when` (folderMillis) is greater than the
 * newest `created_at` in `drizzle.__drizzle_migrations`. Backward entries below that maximum are never applied.
 */
export function pendingMigrations(entries: readonly JournalEntry[], lastCreatedAt: number | null): JournalEntry[] {
  if (lastCreatedAt === null) return [...entries];
  return entries.filter((entry) => entry.when > lastCreatedAt);
}

// Path after the host part, as postgres.js reads it: works for multi-host URLs (h1:5432,h2:5432), and never throws an
// error that would carry the URL (and its password) into a log.
export function databaseNameFromUrl(url: string): string {
  const path = url.replace(/^[^:]+:\/\/[^/?#]*/, '').split(/[?#]/)[0].replace(/^\//, '');
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

export function findFreshFullDump(dumps: readonly DumpFile[], nowMs: number): DumpFile | undefined {
  return dumps.find(
    (dump) =>
      FULL_DUMP_NAME.test(dump.name) &&
      dump.hasSha256 &&
      !dump.hasSlimFixups &&
      dump.mtimeMs <= nowMs &&
      nowMs - dump.mtimeMs < DUMP_MAX_AGE_MS,
  );
}

export function decideMigrate(input: {
  pending: readonly JournalEntry[];
  dbName: string;
  appliedCount: number;
  dumps: readonly DumpFile[];
  nowMs: number;
}): GateDecision {
  if (input.pending.length === 0) return { kind: 'up-to-date' };
  if (/_(scratch|test)$/.test(input.dbName)) {
    return { kind: 'allow', reason: 'the database name ends in _scratch or _test' };
  }
  if (input.appliedCount === 0) {
    return { kind: 'allow', reason: 'drizzle.__drizzle_migrations is absent or empty (fresh database)' };
  }
  const dump = findFreshFullDump(input.dumps, input.nowMs);
  if (dump) return { kind: 'allow', reason: `verified full dump ${dump.name} is newer than 24 h` };
  return {
    kind: 'refuse',
    reason: `no verified full PreMigration/PreDeploy dump newer than 24 h; ${REFUSAL_HINT}`,
  };
}
