import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Sims4HubClient } from '../src/http-client.js';

test('the admin password comes from the passed env; the .env fallback still works and warns without the value', (t) => {
  const warn = t.mock.method(console, 'error', () => {});
  const originalCwd = process.cwd();
  const originalEnv = { ...process.env };
  const dir = mkdtempSync(path.join(tmpdir(), 's4hub-mcp-'));
  writeFileSync(path.join(dir, '.env'), 'ADMIN_PASSWORD="from-dotenv"\n');
  try {
    process.chdir(dir);

    delete process.env.SIMS4_MCP_ADMIN_PASSWORD;
    process.env.ADMIN_PASSWORD = 'from-env';
    assert.equal(new Sims4HubClient().runtimeInfo().hasAdminAuth, true);
    assert.equal(warn.mock.callCount(), 0);

    delete process.env.ADMIN_PASSWORD;
    assert.equal(new Sims4HubClient().runtimeInfo().hasAdminAuth, true);
    assert.equal(warn.mock.callCount(), 1);
    const message = String(warn.mock.calls[0].arguments[0]);
    assert.match(message, /ADMIN_PASSWORD was read from .*\.env.*deprecated/);
    assert.doesNotMatch(message, /from-dotenv/);
  } finally {
    process.chdir(originalCwd);
    process.env = originalEnv;
    rmSync(dir, { recursive: true, force: true });
  }
});
