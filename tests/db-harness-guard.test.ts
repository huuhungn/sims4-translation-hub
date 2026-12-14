// Self-test of the `npm run test:db` guard (scripts/run-tests.mjs --db). DB-free, so `npm test` runs it on every PR;
// it lives outside tests/db/ because `npm test` skips that folder and `--db` only collects `*.db.test.ts`.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_TEST_DATABASE_URL,
  DEFAULT_TEST_REDIS_URL,
  checkTestTargets,
  discoverDbTests,
  findMainCheckout,
} from '../scripts/run-tests.mjs';

const runnerPath = path.resolve('scripts/run-tests.mjs');
const LIVE_DB = 'postgres://postgres:postgres@127.0.0.1:5433/sims4_translation_hub';

interface GuardInput {
  testDatabaseUrl: string;
  testRedisUrl: string;
  originalEnv: Record<string, string | undefined>;
  envFileDirs: string[];
}

function check(overrides: Partial<GuardInput> = {}): string[] {
  return checkTestTargets({
    testDatabaseUrl: DEFAULT_TEST_DATABASE_URL,
    testRedisUrl: DEFAULT_TEST_REDIS_URL,
    originalEnv: {},
    envFileDirs: [],
    ...overrides,
  });
}

function git(cwd: string, args: string[]) {
  const result = spawnSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args], {
    cwd,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
}

// A main checkout with a `.env` that names the TEST endpoints, and a worktree of it without env files.
function withMainAndWorktree(run: (main: string, worktree: string) => void) {
  const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), 's4hub-guard-')));
  try {
    const main = path.join(dir, 'main');
    const worktree = path.join(dir, 'wt');
    mkdirSync(main);
    git(main, ['init', '-q']);
    git(main, ['-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'init']);
    git(main, ['worktree', 'add', '-q', '--detach', worktree]);
    writeFileSync(
      path.join(main, '.env'),
      // Same host, port and DB as the defaults, other credentials: still the same endpoint.
      'DATABASE_URL="postgresql://other:secret@localhost:55432/sims4_hub_test"\nREDIS_URL=redis://:pw@localhost:56379/0\n',
    );
    run(main, worktree);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the TEST defaults pass the guard', () => {
  assert.deepEqual(check(), []);
});

test('a live-looking database URL refuses', () => {
  assert.deepEqual(check({ testDatabaseUrl: LIVE_DB }), ['TEST_DATABASE_URL database name does not end in _test']);
});

test('a database name not ending in _test refuses', () => {
  const problems = check({ testDatabaseUrl: 'postgres://postgres:postgres@127.0.0.1:55432/sims4_hub_testing' });
  assert.deepEqual(problems, ['TEST_DATABASE_URL database name does not end in _test']);
});

test('a Redis port other than 56379 refuses', () => {
  assert.deepEqual(check({ testRedisUrl: 'redis://127.0.0.1:16379' }), ['TEST_REDIS_URL port is not 56379']);
  assert.deepEqual(check({ testRedisUrl: 'redis://127.0.0.1' }), ['TEST_REDIS_URL port is not 56379']);
});

test('a query string on either TEST URL refuses (drivers let it override the database, host or port)', () => {
  const liveDbByQuery = 'postgres://postgres:postgres@127.0.0.1:55432/sims4_hub_test?database=sims4_translation_hub';
  assert.deepEqual(check({ testDatabaseUrl: liveDbByQuery }), ['TEST_DATABASE_URL has a query string']);
  const socketByQuery = 'redis://127.0.0.1:56379?path=/tmp/live.sock';
  assert.deepEqual(check({ testRedisUrl: socketByQuery }), ['TEST_REDIS_URL has a query string']);
});

test('a non-loopback Redis host refuses', () => {
  assert.deepEqual(check({ testRedisUrl: 'redis://10.0.0.5:56379' }), ['TEST_REDIS_URL host is not loopback']);
});

test('a target equal to the parent DATABASE_URL or REDIS_URL refuses', () => {
  const problems = check({
    originalEnv: { DATABASE_URL: DEFAULT_TEST_DATABASE_URL, REDIS_URL: 'redis://localhost:56379' },
  });
  assert.deepEqual(problems, [
    'TEST_DATABASE_URL points at the same DB as the parent DATABASE_URL',
    'TEST_REDIS_URL points at the same Redis as the parent REDIS_URL',
  ]);
});

test('from a worktree, a URL equal to one in the main checkout .env refuses', () => {
  withMainAndWorktree((main, worktree) => {
    assert.equal(findMainCheckout(worktree), main);
    const envFile = path.join(main, '.env');
    const expected = [
      `TEST_DATABASE_URL points at the same DB as ${envFile}`,
      `TEST_REDIS_URL points at the same Redis as ${envFile}`,
    ];
    assert.deepEqual(check({ envFileDirs: [worktree, main] }), expected);

    // End to end: the runner refuses before it spawns anything, and prints no URL.
    const env: NodeJS.ProcessEnv = { ...process.env, TEST_DATABASE_URL: DEFAULT_TEST_DATABASE_URL, TEST_REDIS_URL: DEFAULT_TEST_REDIS_URL };
    delete env.DATABASE_URL;
    delete env.REDIS_URL;
    const result = spawnSync(process.execPath, [runnerPath, '--db'], { cwd: worktree, env, encoding: 'utf8' });
    assert.equal(result.status, 2, result.stderr);
    assert.equal(result.stderr, `run-tests --db: refusing to start:\n  ${expected.join('\n  ')}\n`);
  });
});

test('--db collects only tests/db/**/*.db.test.ts', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 's4hub-dbtests-'));
  try {
    for (const file of ['tests/db/a.db.test.ts', 'tests/db/nested/b.db.test.ts', 'tests/db/harness.ts', 'tests/c.db.test.ts']) {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      writeFileSync(path.join(dir, file), '');
    }
    assert.deepEqual(discoverDbTests(dir), ['tests/db/a.db.test.ts', 'tests/db/nested/b.db.test.ts']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
