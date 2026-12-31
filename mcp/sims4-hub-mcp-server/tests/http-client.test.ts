import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Sims4HubClient } from '../src/http-client.js';

test('the admin password comes only from the passed env; a .env file in the working directory is not read', () => {
  const originalCwd = process.cwd();
  const originalEnv = { ...process.env };
  const dir = mkdtempSync(path.join(tmpdir(), 's4hub-mcp-'));
  writeFileSync(path.join(dir, '.env'), 'ADMIN_PASSWORD="from-dotenv"\n');
  try {
    process.chdir(dir);

    delete process.env.SIMS4_MCP_ADMIN_PASSWORD;
    process.env.ADMIN_PASSWORD = 'from-env';
    assert.equal(new Sims4HubClient().runtimeInfo().hasAdminAuth, true);

    delete process.env.ADMIN_PASSWORD;
    assert.equal(new Sims4HubClient().runtimeInfo().hasAdminAuth, false);
  } finally {
    process.chdir(originalCwd);
    process.env = originalEnv;
    rmSync(dir, { recursive: true, force: true });
  }
});
