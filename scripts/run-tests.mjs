// `npm test`: runs every DB-free test file in one `node --test` process tree, with every service URL forced dead
// so no test can reach the live Postgres, Redis, hub or an LLM. Tests that need a database run with `npm run test:db`.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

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
