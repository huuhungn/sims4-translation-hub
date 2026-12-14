// `npm test`: runs every DB-free test file in one `node --test` process tree, with every service URL forced dead
// so no test can reach the live Postgres, Redis, hub or an LLM. Tests that need a database are not collected here.
// `npm run test:db` (`--db`): runs `tests/db/**/*.db.test.ts` against the TEST stack only, after the guard below.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';

const DEAD_URL = 'http://127.0.0.1:1';

export const FORCED_ENV = {
  DATABASE_URL: 'postgres://ci:ci@127.0.0.1:1/ci',
  REDIS_URL: 'redis://127.0.0.1:1',
  OLLAMA_BASE_URL: DEAD_URL,
  OLLAMA_DOCKER_BASE_URL: DEAD_URL,
  OLLAMA_FALLBACK_BASE_URLS: DEAD_URL,
  OLLAMA_DOCKER_FALLBACK_BASE_URLS: DEAD_URL,
  OPENMODEL_BASE_URL: DEAD_URL,
  NINEROUTER_BASE_URL: DEAD_URL,
  NINEROUTER_DOCKER_BASE_URL: DEAD_URL,
  SIMS4_HUB_URL: DEAD_URL,
  SKIP_ENV_VALIDATION: '1',
};

export const UNSET_ENV = ['TEST_DATABASE_URL', 'TEST_REDIS_URL', 'ADMIN_PASSWORD'];

// Test files import modules that call dotenv at import time. `.env.local` is loaded with `override: true` and would
// replace the forced URLs; `.env` does not override, but it would restore ADMIN_PASSWORD (and API keys) that the
// runner unsets. So the runner only runs where neither file exists: a git worktree or CI.
export const REFUSED_ENV_FILES = ['.env.local', '.env'];

// Paths relative to the root; dot-directories (.git, .next, ...) and every node_modules are skipped as well.
const EXCLUDED_DIRS = new Set(['tests/db', 'tests/e2e', 'mcp']);

export function findRefusedEnvFile(cwd) {
  return REFUSED_ENV_FILES.find((name) => existsSync(path.join(cwd, name)));
}

export function discoverTests(root) {
  const files = [];
  const scriptsDir = path.join(root, 'scripts');
  if (existsSync(scriptsDir)) {
    for (const entry of readdirSync(scriptsDir, { withFileTypes: true })) {
      if (entry.isFile() && /^test-.*\.ts$/.test(entry.name)) files.push(`scripts/${entry.name}`);
    }
  }
  collectTestFiles(root, '', files);
  return [...new Set(files)].sort();
}

function collectTestFiles(root, rel, out) {
  for (const entry of readdirSync(path.join(root, rel), { withFileTypes: true })) {
    const relPath = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules' || EXCLUDED_DIRS.has(relPath)) continue;
      collectTestFiles(root, relPath, out);
    } else if (entry.isFile() && entry.name.endsWith('.test.ts')) {
      out.push(relPath);
    }
  }
}

export function buildTestEnv(baseEnv) {
  const env = { ...baseEnv };
  // Windows env names are case-insensitive: drop every spelling before setting the canonical one.
  const managed = new Set([...Object.keys(FORCED_ENV), ...UNSET_ENV]);
  for (const key of Object.keys(env)) {
    if (managed.has(key.toUpperCase())) delete env[key];
  }
  return { ...env, ...FORCED_ENV };
}

// TEST stack defaults (docker-compose.test.yml); CI sets the same values explicitly.
export const DEFAULT_TEST_DATABASE_URL = 'postgres://postgres:postgres@127.0.0.1:55432/sims4_hub_test';
// The TEST Redis password is fixed and non-secret (throwaway loopback Redis, `--requirepass` in docker-compose.test.yml).
export const DEFAULT_TEST_REDIS_URL = 'redis://:s4hub-test@127.0.0.1:56379';
export const TEST_REDIS_PORT = '56379';
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]', '0.0.0.0']);

// Endpoint identity: host, port and database (Postgres DB name or Redis DB index). Credentials are ignored, so a
// password in either URL changes nothing. `query` is not part of the identity (a `.env` URL may carry `?sslmode`), but
// the TEST URLs must not have one: postgres.js and ioredis let query parameters (`?database=`, `?host=`, `?path=`)
// override the path, host and port. Returns null for anything that is not a Postgres or Redis URL.
export function urlEndpoint(value) {
  let url;
  try {
    url = new URL(String(value).trim());
  } catch {
    return null;
  }
  const host = LOOPBACK_HOSTS.has(url.hostname.toLowerCase()) ? '127.0.0.1' : url.hostname.toLowerCase();
  const name = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (url.protocol === 'postgres:' || url.protocol === 'postgresql:') {
    return { kind: 'postgres', host, port: url.port || '5432', database: name, query: url.search };
  }
  if (url.protocol === 'redis:' || url.protocol === 'rediss:') {
    return { kind: 'redis', host, port: url.port || '6379', database: name || '0', query: url.search };
  }
  return null;
}

function sameEndpoint(a, b) {
  return a.kind === b.kind && a.host === b.host && a.port === b.port && a.database === b.database;
}

// The main checkout holds the live `.env`/`.env.local`; a worktree has neither, so the cwd alone would prove nothing.
export function findMainCheckout(cwd) {
  const result = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
    cwd,
    encoding: 'utf8',
  });
  if (result.status !== 0) return null;
  return path.resolve(path.dirname(result.stdout.trim()));
}

export function readEnvFileUrls(dirs) {
  const urls = [];
  for (const dir of new Set(dirs)) {
    for (const name of REFUSED_ENV_FILES) {
      const file = path.join(dir, name);
      if (!existsSync(file)) continue;
      for (const value of Object.values(dotenv.parse(readFileSync(file)))) {
        const endpoint = urlEndpoint(value);
        if (endpoint) urls.push({ source: file, endpoint });
      }
    }
  }
  return urls;
}

// Returns the reasons to refuse (empty when the targets are safe). Messages never contain a URL.
export function checkTestTargets({ testDatabaseUrl, testRedisUrl, originalEnv, envFileDirs }) {
  const problems = [];
  const testDb = urlEndpoint(testDatabaseUrl);
  const testRedis = urlEndpoint(testRedisUrl);
  if (!testDb || testDb.kind !== 'postgres') problems.push('TEST_DATABASE_URL is not a postgres URL');
  else if (!testDb.database.endsWith('_test')) problems.push('TEST_DATABASE_URL database name does not end in _test');
  else if (testDb.query) problems.push('TEST_DATABASE_URL has a query string');
  if (!testRedis || testRedis.kind !== 'redis') problems.push('TEST_REDIS_URL is not a redis URL');
  else if (testRedis.port !== TEST_REDIS_PORT) problems.push(`TEST_REDIS_URL port is not ${TEST_REDIS_PORT}`);
  else if (testRedis.host !== '127.0.0.1') problems.push('TEST_REDIS_URL host is not loopback');
  else if (testRedis.query) problems.push('TEST_REDIS_URL has a query string');

  const others = readEnvFileUrls(envFileDirs);
  for (const key of ['DATABASE_URL', 'REDIS_URL']) {
    const endpoint = originalEnv[key] ? urlEndpoint(originalEnv[key]) : null;
    if (endpoint) others.push({ source: `the parent ${key}`, endpoint });
  }
  for (const { source, endpoint } of others) {
    if (testDb && sameEndpoint(testDb, endpoint)) problems.push(`TEST_DATABASE_URL points at the same DB as ${source}`);
    if (testRedis && sameEndpoint(testRedis, endpoint)) problems.push(`TEST_REDIS_URL points at the same Redis as ${source}`);
  }
  return problems;
}

export function discoverDbTests(root) {
  const files = [];
  if (existsSync(path.join(root, 'tests/db'))) collectTestFiles(root, 'tests/db', files);
  return files.filter((file) => file.endsWith('.db.test.ts')).sort();
}

function runTsx(cwd, env, args) {
  const result = spawnSync(process.execPath, [path.join(cwd, 'node_modules/tsx/dist/cli.mjs'), ...args], {
    cwd,
    env,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

function mainDb(cwd) {
  const testDatabaseUrl = process.env.TEST_DATABASE_URL || DEFAULT_TEST_DATABASE_URL;
  const testRedisUrl = process.env.TEST_REDIS_URL || DEFAULT_TEST_REDIS_URL;
  const mainCheckout = findMainCheckout(cwd);
  if (!mainCheckout) {
    console.error('run-tests --db: refusing to start: cannot find the main checkout with git, so its env files cannot be checked.');
    process.exit(2);
  }
  const problems = checkTestTargets({
    testDatabaseUrl,
    testRedisUrl,
    originalEnv: process.env,
    envFileDirs: [cwd, mainCheckout],
  });
  if (problems.length > 0) {
    console.error(`run-tests --db: refusing to start:\n  ${problems.join('\n  ')}`);
    process.exit(2);
  }

  const files = discoverDbTests(cwd);
  for (const file of files) console.log(`  ${file}`);
  console.log(`run-tests --db: ${files.length} test files`);
  if (files.length === 0) process.exit(1);

  const env = { ...buildTestEnv(process.env), DATABASE_URL: testDatabaseUrl, REDIS_URL: testRedisUrl };
  // Once per run: drop and rebuild the test DB schema with the migrator, then run the files one at a time.
  const setupStatus = runTsx(cwd, env, ['tests/db/setup.ts']);
  if (setupStatus !== 0) process.exit(setupStatus);
  process.exit(runTsx(cwd, env, ['--test', '--test-concurrency=1', ...files]));
}

function main() {
  const cwd = process.cwd();
  const refused = findRefusedEnvFile(cwd);
  if (refused) {
    console.error(
      `run-tests: refusing to start: ${refused} exists in ${cwd}. Test imports load it with dotenv, which could ` +
        'replace the forced dead service URLs or restore ADMIN_PASSWORD. Run `npm test` from a git worktree ' +
        '(no env files) or use a targeted `npm run test:<name>`.',
    );
    process.exit(2);
  }
  if (process.argv.includes('--db')) mainDb(cwd);

  const files = discoverTests(cwd);
  for (const file of files) console.log(`  ${file}`);
  console.log(`run-tests: ${files.length} test files`);
  if (files.length === 0) process.exit(1);

  const result = spawnSync(
    process.execPath,
    [path.join(cwd, 'node_modules/tsx/dist/cli.mjs'), '--test', `--test-concurrency=${availableParallelism()}`, ...files],
    { cwd, env: buildTestEnv(process.env), stdio: 'inherit' },
  );
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) main();
