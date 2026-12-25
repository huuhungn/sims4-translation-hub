// The write gates of the MCP server: SIMS4_MCP_ENABLE_BULK_DESTRUCTIVE refuses bulk unapprove, deletes and resets, and
// follows SIMS4_MCP_ENABLE_WRITES while it is unset. A tool that passes its gate reaches the stub hub below.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const bulkDestructiveCalls: Array<[tool: string, args: Record<string, unknown>, request: string]> = [
  ['sims4_workspace_bulk_unapprove_strings', { translationIds: [1] }, 'POST /api/workspace/strings/bulk-unapprove'],
  ['sims4_workspace_delete_suggestion', { suggestionId: 1 }, 'DELETE /api/workspace/suggestions/1'],
  ['sims4_glossary_delete', { id: 1 }, 'DELETE /api/glossary/1'],
  ['sims4_dictionary_reference_reset', { scope: 'run', runId: 'r1' }, 'POST /api/dictionary/reference-reindex/reset'],
  ['sims4_dictionary_reindex_failures_clear', { runId: 'r1' }, 'POST /api/dictionary/reference-reindex/failures/clear'],
  ['sims4_rag_trace_prune', { olderThanDays: 30 }, 'POST /api/ai/rag-traces/prune'],
];
const otherWriteCall: (typeof bulkDestructiveCalls)[number] = [
  'sims4_workspace_bulk_approve_strings',
  { translationIds: [1] },
  'POST /api/workspace/strings/bulk-approve',
];

const requests: string[] = [];
const hub = createServer((req, res) => {
  requests.push(`${req.method} ${req.url}`);
  res.setHeader('content-type', 'application/json');
  res.end('{"success":true,"data":{}}');
});
before(() => new Promise<void>((resolve) => hub.listen(0, '127.0.0.1', resolve)));
after(() => hub.close());

/** Calls every tool under the given flags; returns the refusal code of each (null when it ran) and the hub requests. */
async function callAll(flags: Record<string, string>) {
  requests.length = 0;
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    SIMS4_HUB_BASE_URL: `http://127.0.0.1:${(hub.address() as AddressInfo).port}`,
    SIMS4_MCP_ADMIN_PASSWORD: 'write-gates-test',
    ...flags,
  };
  if (process.env.SYSTEMROOT) env.SYSTEMROOT = process.env.SYSTEMROOT;
  const client = new Client({ name: 'write-gates-test', version: '0.0.0' });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', 'src/index.ts'],
      cwd: packageDir,
      env,
      stderr: 'inherit',
    })
  );
  try {
    const codes: Record<string, string | null> = {};
    for (const [name, args] of [...bulkDestructiveCalls, otherWriteCall]) {
      const result = await client.callTool({ name, arguments: args });
      const payload = result.structuredContent as { error?: { details?: { code?: string } } };
      codes[name] = result.isError ? (payload.error?.details?.code ?? 'OTHER_ERROR') : null;
    }
    return { codes, requests: [...requests] };
  } finally {
    await client.close();
  }
}

const codesFor = (bulkDestructive: string | null, other: string | null) =>
  Object.fromEntries([
    ...bulkDestructiveCalls.map(([name]) => [name, bulkDestructive]),
    [otherWriteCall[0], other],
  ]);
const allRequests = [...bulkDestructiveCalls, otherWriteCall].map(([, , request]) => request);

test('writes 1, bulk-destructive 0: the gated tools refuse without a request, other writes still run', async () => {
  assert.deepEqual(await callAll({ SIMS4_MCP_ENABLE_WRITES: '1', SIMS4_MCP_ENABLE_BULK_DESTRUCTIVE: '0' }), {
    codes: codesFor('BULK_DESTRUCTIVE_DISABLED', null),
    requests: [otherWriteCall[2]],
  });
});

test('writes 1, bulk-destructive unset: every tool runs as before', async () => {
  assert.deepEqual(await callAll({ SIMS4_MCP_ENABLE_WRITES: '1' }), {
    codes: codesFor(null, null),
    requests: allRequests,
  });
});

test('writes unset, bulk-destructive 1: the flag does not open anything on its own', async () => {
  assert.deepEqual(await callAll({ SIMS4_MCP_ENABLE_BULK_DESTRUCTIVE: '1' }), {
    codes: codesFor('WRITES_DISABLED', 'WRITES_DISABLED'),
    requests: [],
  });
});
