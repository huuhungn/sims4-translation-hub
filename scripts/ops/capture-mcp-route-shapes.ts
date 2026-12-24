// Response-shape fixtures for the hub routes the MCP server calls (refactor ROADMAP W0-13b, used by MCP-CHECK).
//   --list [--count-calls]   distinct (method, path) pairs of mcp/sims4-hub-mcp-server/src/index.ts; no network
//   --self-test              proves a missing or non-SCRATCH --base-url is refused before any request
//   --base-url http://127.0.0.1:3100 [--check]
//                            call every route on SCRATCH (seeded by seed-scratch-project.ts), then write, or with
//                            --check compare against, tests/fixtures/mcp/route-shapes.json
// Run from a worktree. Credentials come only from the worktree's .env.scratch.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseFlags, readValue } from './_lib/cli';
import { SEED_PROJECT_KEY, seedEnglishText, type SeedRole } from './seed-scratch-project';

const ROOT = path.join(__dirname, '..', '..');
const FIXTURE = 'tests/fixtures/mcp/route-shapes.json';
export const SCRATCH_BASE_URL = 'http://127.0.0.1:3100';
const HTTP_VERBS = ['get', 'post', 'put', 'patch', 'delete'];
// Ids that exist nowhere: filters that must match no restored row, and the error shape of a missing job.
const MISSING_UUID = '00000000-0000-4000-8000-000000000000';
const MISSING_JOB_ID = 'scratch-capture-missing-job';

export type RouteCall = { method: string; path: string };

// The HTTP methods `Sims4HubClient` defines (`async get(path: string...` and so on).
export function parseHttpMethods(clientSource: string): string[] {
  const methods = [...clientSource.matchAll(/^\s+async (\w+)\(path: string/gm)].map((m) => m[1]);
  const unknown = methods.filter((m) => !HTTP_VERBS.includes(m));
  if (unknown.length > 0) throw new Error(`http-client.ts defines unknown request methods: ${unknown.join(', ')}`);
  return methods;
}

// Every `client.<http method>(<path literal>` call; a template expression becomes `:id`. A call whose first argument
// is not a string or template literal throws, so no route is skipped silently.
export function parseMcpRouteCalls(indexSource: string, httpMethods: readonly string[]): RouteCall[] {
  const calls: RouteCall[] = [];
  for (const match of indexSource.matchAll(/\bclient\.(\w+)\(\s*/g)) {
    if (!httpMethods.includes(match[1])) continue;
    const literal = /^'([^'\n]*)'|^`([^`]*)`/.exec(indexSource.slice(match.index + match[0].length));
    if (!literal) throw new Error(`client.${match[1]}( at offset ${match.index} has no string or template literal path`);
    calls.push({ method: match[1].toUpperCase(), path: (literal[1] ?? literal[2]).replace(/\$\{[^}]*\}/g, ':id') });
  }
  return calls;
}

export function distinctRouteKeys(calls: readonly RouteCall[]): string[] {
  return [...new Set(calls.map((call) => `${call.method} ${call.path}`))].sort();
}

function readMcpRouteCalls(): RouteCall[] {
  const read = (rel: string) => readFileSync(path.join(ROOT, 'mcp/sims4-hub-mcp-server/src', rel), 'utf8');
  return parseMcpRouteCalls(read('index.ts'), parseHttpMethods(read('http-client.ts')));
}

export type Shape = string | Shape[] | { [key: string]: Shape };

// Object keys that are data (row ids, uuids, dates) rather than field names collapse into one placeholder key.
const DATA_KEY = /^(\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{4}-\d{2}-\d{2}.*)$/i;

// Keys, value types and the first array element's shape; every value (ids, timestamps, text) is dropped.
export function shapeOf(value: unknown): Shape {
  if (value === null) return 'null';
  if (Array.isArray(value)) return value.length === 0 ? [] : [shapeOf(value[0])];
  if (typeof value !== 'object') return typeof value;
  const out: { [key: string]: Shape } = {};
  for (const key of Object.keys(value as object).sort()) {
    const name = DATA_KEY.test(key) ? '<data-key>' : key;
    if (!(name in out)) out[name] = shapeOf((value as Record<string, unknown>)[key]);
  }
  return out;
}

// One line per differing leaf: `<path>: <expected> -> <actual>`, `missing` or `new`.
export function diffShapes(expected: unknown, actual: unknown, at = ''): string[] {
  if (JSON.stringify(expected) === JSON.stringify(actual)) return [];
  const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  if (isObject(expected) && isObject(actual)) {
    return [...new Set([...Object.keys(expected), ...Object.keys(actual)])].sort().flatMap((key) => {
      if (!(key in actual)) return [`${at}.${key}: missing`];
      if (!(key in expected)) return [`${at}.${key}: new (${JSON.stringify(actual[key])})`];
      return diffShapes(expected[key], actual[key], `${at}.${key}`);
    });
  }
  if (Array.isArray(expected) && Array.isArray(actual) && expected.length === 1 && actual.length === 1) {
    return diffShapes(expected[0], actual[0], `${at}[0]`);
  }
  return [`${at || '.'}: ${JSON.stringify(expected)} -> ${JSON.stringify(actual)}`];
}

// Only the SCRATCH web may be called: the ops default (SIMS4_HUB_URL, then localhost:3000) is the live stack.
export function baseUrlRefusal(baseUrl: string | null | undefined): string | null {
  if (!baseUrl) return `--base-url is required and must be ${SCRATCH_BASE_URL}`;
  if (baseUrl.replace(/\/+$/, '') !== SCRATCH_BASE_URL) return `base ${baseUrl} is not the SCRATCH web ${SCRATCH_BASE_URL}`;
  return null;
}

type Query = Record<string, string | number | Array<string | number> | undefined>;
type Options = { id?: string | number; query?: Query; body?: unknown };
type Captured = { status: number; body: Shape };

// Calls one route the way Sims4HubClient does (same headers; empty query values dropped, arrays joined with ',').
async function send(password: string, method: string, route: string, { query, body }: Options) {
  const url = new URL(`${SCRATCH_BASE_URL}${route}`);
  for (const [key, raw] of Object.entries(query ?? {})) {
    const values = (Array.isArray(raw) ? raw : [raw]).filter((v) => v !== undefined && v !== '');
    if (values.length > 0) url.searchParams.set(key, values.map(String).join(','));
  }
  const headers: Record<string, string> = {
    accept: 'application/json',
    'x-editor-id': 'admin@sims4.local',
    authorization: `Basic ${Buffer.from(`admin:${password}`).toString('base64')}`,
  };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const response = await fetch(url, {
    method, headers, redirect: 'manual', signal: AbortSignal.timeout(60_000),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json: unknown;
  try {
    json = JSON.parse(await response.text());
  } catch {
    return { json: undefined, captured: { status: response.status, body: 'non-json' } as Captured };
  }
  const message = (json as { error?: { message?: unknown } } | null)?.error?.message;
  console.log(`  ${response.status} ${method} ${route}${typeof message === 'string' ? ` (${message.slice(0, 160)})` : ''}`);
  return { json, captured: { status: response.status, body: shapeOf(json) } };
}

function dataOf(json: unknown): unknown {
  return json && typeof json === 'object' && 'data' in json ? (json as { data: unknown }).data : json;
}

function listOf(json: unknown, key: string): Array<Record<string, unknown>> {
  const data = dataOf(json) as Record<string, unknown>;
  const list = Array.isArray(data) ? data : data?.[key];
  if (!Array.isArray(list)) throw new Error(`no ${key} list in ${JSON.stringify(json).slice(0, 300)}`);
  return list;
}

// Reads first, then writes, destructive and queue-wide routes, all on the seeded project or on ids that match nothing.
async function capture(password: string): Promise<Record<string, Captured>> {
  const out: Record<string, Captured> = {};
  const call = async (key: string, options: Options = {}) => {
    const [method, keyPath] = key.split(' ');
    const result = await send(password, method, keyPath.replace(':id', String(options.id)), options);
    if (!(key in out)) out[key] = result.captured; // a route called twice keeps its first shape
    return result.json;
  };

  await call('GET /api/dictionary/stats');
  await call('GET /api/workspace/queue-status');
  const project = listOf(await call('GET /api/projects'), 'projects').find((p) => p.key === SEED_PROJECT_KEY);
  if (!project) throw new Error(`project ${SEED_PROJECT_KEY} not found; run scripts/ops/seed-scratch-project.ts first.`);
  const projectId = String(project.id);
  const rows = listOf(await call('GET /api/workspace/strings', { query: { projectId, limit: 50 } }), 'items');
  const rowOf = (role: SeedRole) => {
    const row = rows.find((r) => r.englishText === seedEnglishText(role));
    if (!row?.translationId) throw new Error(`seeded row ${role} not found in the workspace list`);
    return row;
  };
  const rowId = (role: SeedRole) => Number(rowOf(role).translationId);
  const scope = { projectId, fileId: rowOf('read').fileId as string | undefined };
  const readId = rowId('read');

  await call('GET /api/ai/rag-health');
  await call('GET /api/ai/rag-quality', { query: { limit: 5 } });
  await call('GET /api/ops/jobs', { query: { status: 'failed', limit: 5 } });
  await call('GET /api/ai/context-preview', { query: { translationId: readId } });
  await call('GET /api/workspace/strings/:id', { id: readId, query: scope });
  await call('GET /api/workspace/strings/:id/suggestions', { id: readId });
  await call('GET /api/workspace/strings/:id/semantic-context', { id: readId, query: scope });
  await call('GET /api/dictionary/search', { query: { q: 'Sim', limit: 5 } });
  await call('GET /api/dictionary/reference-reindex');
  await call('GET /api/dictionary/reference-reindex/failures', { query: { limit: 5 } });
  await call('GET /api/memory', { query: { q: 'Sim', page: 1, pageSize: 5 } });
  const terms = listOf(await call('GET /api/glossary', { query: { status: 'accepted', page: 1, pageSize: 5 } }), 'items');
  if (!terms[0]) throw new Error('the restored glossary has no accepted term');
  await call('GET /api/glossary/:id', { id: String(terms[0].id) });
  await call('GET /api/ops/jobs/:id', { id: MISSING_JOB_ID });

  const term = dataOf(await call('POST /api/glossary', {
    body: { projectId, englishTerm: 'scratch capture term', vietnameseTerm: 'thuật ngữ thử' },
  })) as { id: string };
  await call('PATCH /api/glossary/:id', { id: term.id, body: { projectId, vietnameseTerm: 'thuật ngữ thử đã sửa' } });
  await call('DELETE /api/glossary/:id', { id: term.id });
  await call('POST /api/glossary/seed-recommended', { body: { projectId } });

  // A row keeps one human draft (a new one replaces it), so the draft to approve is created after the first is deleted.
  const suggest = async (text: string) => {
    const json = await call('POST /api/workspace/strings/:id/suggestions', {
      id: rowId('suggestion'), query: scope, body: { suggestedText: text, source: 'human', targetLocale: 'Vietnamese' },
    });
    const id = (dataOf(json) as { suggestion?: { id?: unknown } } | null)?.suggestion?.id;
    if (id === undefined) throw new Error(`no suggestion id in ${JSON.stringify(json).slice(0, 300)}`);
    return String(id);
  };
  const draft = await suggest('Gợi ý thử một');
  await call('PATCH /api/workspace/suggestions/:id', { id: draft, body: { suggestedText: 'Gợi ý thử một, đã sửa' } });
  await call('DELETE /api/workspace/suggestions/:id', { id: draft });
  await call('POST /api/workspace/suggestions/:id/approve', { id: await suggest('Gợi ý thử hai') });
  await call('POST /api/workspace/strings/:id/approve', { id: rowId('approve') });
  const ids = [rowId('bulk-1'), rowId('bulk-2')];
  await call('POST /api/workspace/strings/bulk-approve', { body: { ids } });
  await call('POST /api/workspace/strings/bulk-unapprove', { body: { ids } });
  await call('POST /api/workspace/strings/:id/generate-ai-suggestion', { id: rowId('generate'), query: scope });
  await call('POST /api/workspace/evaluate', { body: { translationIds: [readId] } });
  await call('POST /api/workspace/evaluate-single', {
    body: { projectId, englishText: 'Hello, Sim!', vietnameseText: 'Xin chào, Sim!' },
  });
  await call('POST /api/ai/rag-quality', { body: { limit: 1, persist: false } });
  await call('POST /api/ai/rag-traces/prune', { body: { olderThanDays: 365 } });
  await call('POST /api/dictionary/reference-reindex/runs/:id/stop', { id: MISSING_UUID });
  await call('POST /api/dictionary/reference-reindex/runs/:id/resume', { id: MISSING_UUID, body: { limit: 1 } });
  const nothing = { sourceIds: [MISSING_UUID] };
  await call('POST /api/dictionary/reference-reindex/failures/clear', { body: nothing });
  await call('POST /api/dictionary/reference-reindex/failures/retry', { body: { ...nothing, limit: 1 } });
  await call('POST /api/dictionary/reference-reindex', { body: { limit: 1, mode: 'new' } });
  await call('POST /api/dictionary/reference-reindex/reset', {
    body: { scope: 'selected', ...nothing, model: 'scratch-capture-model' },
  });
  await call('POST /api/semantic-memory/backfill-approved', { body: { limit: 1 } });
  await call('POST /api/ops/jobs/:id/retry', { id: MISSING_JOB_ID });
  await call('POST /api/ops/jobs/:id/cancel', { id: MISSING_JOB_ID });
  await call('POST /api/workspace/queue-cancel');
  return out;
}

function selfTest(): void {
  const realFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = (async () => {
    requests += 1;
    throw new Error('self-test: no request may be sent');
  }) as typeof fetch;
  try {
    const cases = [[], ['--base-url', 'http://127.0.0.1:3000'], ['--base-url', 'http://localhost:3000'],
      ['--base-url', 'http://127.0.0.1:3100.evil'], ['--base-url=http://127.0.0.1:3000'], ['--base-url=']];
    for (const argv of cases) {
      const refusal = baseUrlRefusal(readValue(parseFlags(argv, ['--base-url']), '--base-url'));
      assert.ok(refusal, `refused: ${JSON.stringify(argv)}`);
      console.log(`[self-test] refused ${JSON.stringify(argv)}: ${refusal}`);
    }
    assert.equal(baseUrlRefusal(`${SCRATCH_BASE_URL}/`), null);
    assert.equal(requests, 0);
    console.log('[self-test] OK: every non-SCRATCH base refused, 0 requests sent');
  } finally {
    globalThis.fetch = realFetch;
  }
}

async function main(argv: readonly string[]): Promise<void> {
  const flags = parseFlags(argv, ['--base-url'], ['--list', '--count-calls', '--self-test', '--check']);
  if (flags.has('--list')) {
    const calls = readMcpRouteCalls();
    for (const key of distinctRouteKeys(calls)) console.log(key);
    if (flags.has('--count-calls')) console.log(`calls: ${calls.length}`);
    return;
  }
  if (flags.has('--self-test')) return selfTest();

  const refusal = baseUrlRefusal(readValue(flags, '--base-url'));
  if (refusal) throw new Error(`[capture-mcp-route-shapes] refused: ${refusal}.`);
  const password = /^ADMIN_PASSWORD=(.+)$/m.exec(readFileSync(path.join(ROOT, '.env.scratch'), 'utf8'))?.[1]?.trim();
  if (!password) throw new Error('.env.scratch has no ADMIN_PASSWORD; run scripts/ops/scratch-stack.ps1 init.');
  const keys = distinctRouteKeys(readMcpRouteCalls());
  const captured = await capture(password);
  const sorted = Object.fromEntries(Object.keys(captured).sort().map((key) => [key, captured[key]]));
  assert.deepEqual(Object.keys(sorted), keys, 'the capture plan must call every MCP route');

  const fixturePath = path.join(ROOT, FIXTURE);
  if (!flags.has('--check')) {
    writeFileSync(fixturePath, `${JSON.stringify(sorted, null, 2)}\n`);
    console.log(`[capture-mcp-route-shapes] wrote ${FIXTURE} (${keys.length} routes)`);
    return;
  }
  const differences = Object.keys(sorted).flatMap((key) => diffShapes(
    JSON.parse(readFileSync(fixturePath, 'utf8'))[key], sorted[key], key,
  ));
  for (const line of differences) console.log(`DIFF ${line}`);
  if (differences.length > 0) process.exitCode = 1;
  else console.log(`[capture-mcp-route-shapes] no shape difference (${keys.length} routes)`);
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
