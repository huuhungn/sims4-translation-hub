import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { sql } from 'drizzle-orm';
import { FORCED_ENV, UNSET_ENV, discoverTests } from '../scripts/run-tests.mjs';

const runnerPath = path.resolve('scripts/run-tests.mjs');

function assertIsolatedEnv() {
  for (const [key, value] of Object.entries(FORCED_ENV)) {
    assert.equal(process.env[key], value, `${key} must be forced by scripts/run-tests.mjs`);
  }
  assert.equal(process.env.SIMS4_HUB_URL, 'http://127.0.0.1:1');
  for (const key of UNSET_ENV) assert.equal(process.env[key], undefined, `${key} must be unset`);
  assert.equal(process.env.ADMIN_PASSWORD, undefined);
}

function withTempDir(run: (dir: string) => void) {
  const dir = mkdtempSync(path.join(tmpdir(), 's4hub-runner-'));
  try {
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the runner forces dead service URLs and unsets ADMIN_PASSWORD', () => {
  assertIsolatedEnv();
});

test('importing the fandom sync script (dotenv at import time) keeps the forced env', async () => {
  await import('../scripts/etl/sync-sims-fandom-api');
  assertIsolatedEnv();
});

test('a query through db fails with a connection error to port 1', async () => {
  const { db } = await import('../db');
  await assert.rejects(db.execute(sql`select 1`), (error: Error) => {
    // drizzle wraps the driver error in `cause`.
    const cause = (error.cause ?? error) as NodeJS.ErrnoException & { address?: string; port?: number };
    assert.equal(cause.code, 'ECONNREFUSED');
    assert.equal(cause.port, 1);
    return true;
  });
});

test('the runner refuses to start when .env.local or .env exists in its cwd', () => {
  for (const envFile of ['.env.local', '.env']) {
    withTempDir((dir) => {
      writeFileSync(path.join(dir, envFile), 'DATABASE_URL=postgres://live\n');
      const result = spawnSync(process.execPath, [runnerPath], { cwd: dir, encoding: 'utf8' });
      assert.equal(result.status, 2, result.stderr);
      assert.match(result.stderr, new RegExp(`refusing to start: \\${envFile} exists`));
    });
  }
});

test('discovery collects co-located tests and skips the excluded folders', () => {
  withTempDir((dir) => {
    const files = [
      'domain/sample.test.ts',
      'scripts/test-sample.ts',
      'scripts/evaluate-sample.ts',
      'tests/sample-parity.ts',
      'node_modules/pkg/excluded.test.ts',
      '.next/excluded.test.ts',
      'tests/db/excluded.test.ts',
      'tests/e2e/excluded.test.ts',
      'mcp/server/excluded.test.ts',
    ];
    for (const file of files) {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      writeFileSync(path.join(dir, file), '');
    }
    assert.deepEqual(discoverTests(dir), ['domain/sample.test.ts', 'scripts/test-sample.ts']);
  });
});
