// SPEC constraint 3: tool names, input schemas (with defaults) and output schemas of the MCP server cannot change
// silently. The server is started over stdio exactly as an MCP host starts it, and its tools/list answer is compared
// with the committed snapshots. Regenerate them only on purpose: UPDATE_TOOLS_LIST=1 npm test.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fixtureDir = path.join(packageDir, 'tests', 'fixtures');
const EXPECTED_TOOL_COUNT = 45;

async function listTools(enableWrites: boolean) {
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    // Dead hub URL: tools/list must not need the hub, and nothing here may reach a live one.
    SIMS4_HUB_BASE_URL: 'http://127.0.0.1:1',
    // Set from env so the client never walks up to the repo .env for ADMIN_PASSWORD.
    SIMS4_MCP_ADMIN_PASSWORD: 'tools-list-test',
  };
  if (process.env.SYSTEMROOT) env.SYSTEMROOT = process.env.SYSTEMROOT;
  if (enableWrites) env.SIMS4_MCP_ENABLE_WRITES = '1';

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', 'src/index.ts'],
    cwd: packageDir,
    env,
    stderr: 'inherit',
  });
  const client = new Client({ name: 'tools-list-test', version: '0.0.0' });
  await client.connect(transport);
  try {
    const { tools } = await client.listTools();
    return [...tools].sort((a, b) => a.name.localeCompare(b.name));
  } finally {
    await client.close();
  }
}

for (const [label, enableWrites] of [
  ['default', false],
  ['writes', true],
] as const) {
  test(`tools/list with SIMS4_MCP_ENABLE_WRITES ${enableWrites ? '=1' : 'unset'} matches tools-list.${label}.json`, async () => {
    const tools = await listTools(enableWrites);
    const fixturePath = path.join(fixtureDir, `tools-list.${label}.json`);
    const actual = `${JSON.stringify(tools, null, 2)}\n`;
    if (process.env.UPDATE_TOOLS_LIST === '1') writeFileSync(fixturePath, actual);

    assert.equal(tools.length, EXPECTED_TOOL_COUNT);
    assert.equal(new Set(tools.map((tool) => tool.name)).size, EXPECTED_TOOL_COUNT);
    assert.deepEqual(JSON.parse(actual), JSON.parse(readFileSync(fixturePath, 'utf8')));
  });
}
