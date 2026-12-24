// The one env loader (ops F10, deadcode F16, SPEC default 14). It keeps each entry style's precedence exactly as it
// was; tests/env-loader.test.ts (W3-06) pins which DATABASE_URL every style resolves. Side-effect entry that replaces
// `import 'dotenv/config'`: lib/env-loader-config.ts.
import dotenv from 'dotenv';

/** `.env`, then `.env.local` overriding it and the process env (the rule `db/index.ts` applies when DATABASE_URL is unset). */
export function loadEnvWithLocal(): void {
  dotenv.config();
  dotenv.config({ path: '.env.local', override: true });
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
