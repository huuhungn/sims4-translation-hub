// W0-13b: tests/fixtures/mcp/route-shapes.json covers exactly the hub routes the MCP server calls, so a new MCP call (or
// an existing path with a new method) fails here until its response shape is captured on SCRATCH.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  baseUrlRefusal,
  diffShapes,
  distinctRouteKeys,
  parseHttpMethods,
  parseMcpRouteCalls,
  shapeOf,
} from '../scripts/ops/capture-mcp-route-shapes';
import { scratchDatabaseRefusal } from '../scripts/ops/seed-scratch-project';
import { readModuleSource } from './_lib/module-source';

// `client.<method>(` calls in src/index.ts that send no request: local methods of Sims4HubClient.
const NON_HTTP_CLIENT_METHODS = ['runtimeInfo'];

const indexSource = readModuleSource('mcp/sims4-hub-mcp-server/src/index.ts');
const httpMethods = parseHttpMethods(readModuleSource('mcp/sims4-hub-mcp-server/src/http-client.ts'));
const calls = parseMcpRouteCalls(indexSource, httpMethods);
const fixture = JSON.parse(
  readFileSync(path.join(__dirname, 'fixtures', 'mcp', 'route-shapes.json'), 'utf8'),
) as Record<string, { status: number; body: unknown }>;

test('the HTTP method set comes from the methods http-client.ts defines', () => {
  assert.deepEqual([...httpMethods].sort(), ['delete', 'get', 'patch', 'post']);
});

test('every client.<method>( call in src/index.ts is an HTTP method or an allowlisted local method', () => {
  const methods = [...indexSource.matchAll(/\bclient\.(\w+)\(/g)].map((m) => m[1]);
  const unknown = methods.filter((m) => !httpMethods.includes(m) && !NON_HTTP_CLIENT_METHODS.includes(m));
  assert.deepEqual(unknown, []);
  const nonHttp = methods.filter((m) => NON_HTTP_CLIENT_METHODS.includes(m)).length;
  assert.equal(calls.length, methods.length - nonHttp);
  assert.equal(calls.length, 53); // 27 get, 22 post, 2 patch, 2 delete on 2026-12-14
});

test('route-shapes.json has one entry per distinct (method, path) the MCP server calls', () => {
  assert.deepEqual(Object.keys(fixture).sort(), distinctRouteKeys(calls));
  for (const [key, entry] of Object.entries(fixture)) {
    assert.equal(typeof entry.status, 'number', `${key} status`);
    assert.ok('body' in entry, `${key} body`);
  }
});

test('the route parser normalizes template paths and refuses a non-literal path', () => {
  const source = "client.get('/api/a', { q }); client.post(`/api/b/${encodeURIComponent(input.id)}/stop`); " +
    'client.runtimeInfo();';
  assert.deepEqual(parseMcpRouteCalls(source, ['get', 'post']), [
    { method: 'GET', path: '/api/a' },
    { method: 'POST', path: '/api/b/:id/stop' },
  ]);
  assert.throws(() => parseMcpRouteCalls('client.get(route)', ['get']), /no string or template literal path/);
  assert.throws(() => parseHttpMethods('  async fetchAll(path: string) {}'), /unknown request methods: fetchAll/);
});

test('shapes keep keys and types, drop values, and collapse id and date keys', () => {
  assert.deepEqual(
    shapeOf({ b: [{ id: 7, at: '2026-12-14T00:00:00Z' }, { other: true }], a: null, byId: { '12': 'x', '13': 'y' } }),
    { a: 'null', b: [{ at: 'string', id: 'number' }], byId: { '<data-key>': 'string' } },
  );
  assert.deepEqual(shapeOf([]), []);
  assert.deepEqual(diffShapes({ a: 'string', b: 'number' }, { a: 'null', c: 'string' }), [
    '.a: "string" -> "null"',
    '.b: missing',
    '.c: new ("string")',
  ]);
});

test('the capture refuses every base but the SCRATCH web, and the seeder every database but a _scratch one', () => {
  assert.equal(baseUrlRefusal('http://127.0.0.1:3100'), null);
  for (const base of [undefined, 'http://127.0.0.1:3000', 'http://localhost:3100', 'http://127.0.0.1:3100.x']) {
    assert.ok(baseUrlRefusal(base), String(base));
  }
  assert.equal(scratchDatabaseRefusal('postgres://postgres:x@127.0.0.1:55433/sims4_hub_scratch'), null);
  for (const url of [
    undefined,
    'postgres://postgres:x@127.0.0.1:5433/sims4_translation_hub',
    'postgres://postgres:x@127.0.0.1:5433/sims4_hub_scratch',
    'postgres://postgres:x@db.example:55433/sims4_hub_scratch',
    'postgres://postgres:x@127.0.0.1:55432/sims4_hub_test',
  ]) {
    assert.ok(scratchDatabaseRefusal(url), String(url));
  }
});
