// The one env loader (ops F10, deadcode F16). A value already in the process env always wins over the files;
// tests/env-loader.test.ts (W3-06) pins which DATABASE_URL every entry style resolves. Side-effect entry that replaces
// `import 'dotenv/config'`: lib/env-loader-config.ts.
import dotenv from 'dotenv';

/** Process env, then `.env.local`, then `.env`: dotenv keeps the first value it finds for a key. */
export function loadEnvWithLocal(): void {
  dotenv.config({ path: ['.env.local', '.env'] });
}

/** `.env` through Node's own parser; values already in the process env win, a missing file is ignored. */
export function loadLocalEnvFile(): void {
  const loadEnvFile = (process as NodeJS.Process & {
    loadEnvFile?: (path?: string) => void;
  }).loadEnvFile;

  if (typeof loadEnvFile === 'function') {
    try {
      loadEnvFile('.env');
    } catch {
      // Ignore missing local env files for environments that inject vars externally.
    }
  }
}

/** Host and database name of a Postgres URL; user, password and query are dropped. */
export function redactDbTarget(databaseUrl: string | undefined): string {
  if (!databaseUrl) return '(DATABASE_URL not set)';
  try {
    const { host, pathname, search, hash } = new URL(databaseUrl);
    // An unencoded '/', '?' or '#' in the password puts credentials in host and path; the '@' then ends up after the host.
    if (`${pathname}${search}${hash}`.includes('@')) return '(DATABASE_URL not a valid URL)';
    return `${host}${pathname}`;
  } catch {
    return '(DATABASE_URL not a valid URL)';
  }
}

/** Ops scripts call this after loading env: stderr only, so stdout stays machine-readable. */
export function printDbTarget(): void {
  console.error(`DB target: ${redactDbTarget(process.env.DATABASE_URL)}`);
}
