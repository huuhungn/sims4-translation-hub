// Pins the SQL text and parameters of the workspace list and count queries and of the score freshness SQL copies
// (W3-03), so later moves (W5-05, W7-01, W7-02b) can show they send the same SQL. No database: the real `db` runs
// every query through a fake postgres.js transport that records it and answers from canned rows.
// Re-record after a deliberate SQL change (review the fixture diff):
//   UPDATE_WORKSPACE_SCOPE_SQL_FIXTURE=1 npm test
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test, { mock } from 'node:test';
import ts from 'typescript';
import { db } from '../db';
import { buildEvaluationPromptHash, EVALUATION_VERSION } from '../lib/evaluation-metadata';
import {
  countWorkspaceStrings,
  listWorkspaceStrings,
  type WorkspaceListOptions,
} from '../services/workspace.service';
import type { ResolvedWorkspaceScope } from '../types';
import { MODULE_SOURCES, readModuleSource } from './_lib/module-source';

const ROOT = path.join(__dirname, '..');
const SCOPE_FIXTURE = 'workspace/scope-sql.json';
const FRESHNESS_FIXTURE = 'evaluation/freshness-sql.json';
const UPDATE = process.env.UPDATE_WORKSPACE_SCOPE_SQL_FIXTURE === '1';

type Query = { sql: string; params: unknown[] };

// Answers every query the real `db` sends (pool and transaction) without a connection and records it in order.
function recordQueries(answer: (sql: string) => Record<string, unknown>[] = () => []): Query[] {
  const queries: Query[] = [];
  const client = db.$client;
  const unsafe = (sql: string, params: unknown[] = []) => {
    queries.push({ sql, params });
    const rows = answer(sql);
    // Field order of the select = key order of the canned row; drizzle maps `.values()` arrays by position.
    return Object.assign(Promise.resolve(rows), { values: () => Promise.resolve(rows.map((row) => Object.values(row))) });
  };
  mock.method(client, 'unsafe', unsafe as never);
  mock.method(client, 'begin', ((fn: (tx: unknown) => unknown) => fn(client)) as never);
  return queries;
}

test.afterEach(() => mock.restoreAll());

function compare(file: string, recorded: unknown) {
  if (UPDATE) {
    writeFileSync(path.join(ROOT, 'tests/fixtures', file), `${JSON.stringify(recorded, null, 2)}\n`);
    return;
  }
  assert.deepEqual(recorded, JSON.parse(readFileSync(path.join(ROOT, 'tests/fixtures', file), 'utf8')));
}

// ---------------------------------------------------------------------------------------------------------------
// Workspace list and count queries.

const SCOPES: Record<'vanilla' | 'mod', ResolvedWorkspaceScope> = {
  vanilla: {
    workspaceKind: 'vanilla',
    projectId: '11111111-1111-4111-8111-111111111111',
    projectKey: 'vanilla',
    projectName: 'Vanilla',
    fileId: '22222222-2222-4222-8222-222222222222',
    fileSlug: 'base-game',
    fileTitle: 'Base Game',
    sourceScopeKind: 'pack',
    sourceScopeKey: 'BASE_GAME',
    sourceLabel: 'Base Game',
  },
  mod: {
    workspaceKind: 'mod',
    projectId: '33333333-3333-4333-8333-333333333333',
    projectKey: 'mod-project',
    projectName: 'Mod project',
    fileId: '44444444-4444-4444-8444-444444444444',
    fileSlug: 'mod-file',
    fileTitle: 'Mod file',
    sourceScopeKind: 'mod_file',
    sourceScopeKey: 'mod-file.package',
    sourceLabel: 'Mod file',
  },
};

const SOURCE_CURSOR = Buffer.from(
  JSON.stringify({ pack: 'EP01', instanceId: '0x0000ABCD', sourceId: '55555555-5555-4555-8555-555555555555' }),
  'utf8'
).toString('base64url');

// About a dozen filter combinations per scope kind: review-signal (long_target, same_as_source), source-changed,
// pack filters, the approved target-first branch and the visibility sort (W3-03 roadmap correction).
const CASES: Array<{ name: string; scope: keyof typeof SCOPES; options: WorkspaceListOptions }> = [
  { name: 'vanilla default', scope: 'vanilla', options: {} },
  { name: 'vanilla packs', scope: 'vanilla', options: { packs: ['EP01', ' BASE_GAME ', 'EP01'] } },
  { name: 'vanilla packs empty', scope: 'vanilla', options: { packs: [] } },
  { name: 'vanilla source cursor', scope: 'vanilla', options: { cursor: SOURCE_CURSOR } },
  { name: 'vanilla status approved', scope: 'vanilla', options: { status: 'approved' } },
  {
    name: 'vanilla status approved, packs, high score, text search',
    scope: 'vanilla',
    options: { status: 'approved', packs: ['EP01'], aiScore: 'high_confidence', search: ' Sim ' },
  },
  { name: 'vanilla status approved, instance search', scope: 'vanilla', options: { status: 'approved', search: '0x0000ABCD' } },
  { name: 'vanilla status pending', scope: 'vanilla', options: { status: 'pending' } },
  { name: 'vanilla draft, long target', scope: 'vanilla', options: { status: 'human_edited', content: 'long_target' } },
  { name: 'vanilla source changed', scope: 'vanilla', options: { sourceState: 'changed', packs: ['EP01'] } },
  { name: 'vanilla source new', scope: 'vanilla', options: { sourceState: 'new' } },
  { name: 'vanilla target changed', scope: 'vanilla', options: { sourceState: 'target_changed' } },
  { name: 'vanilla source missing', scope: 'vanilla', options: { sourceState: 'missing' } },
  { name: 'vanilla score pending', scope: 'vanilla', options: { aiScore: 'pending' } },
  { name: 'vanilla same as source', scope: 'vanilla', options: { content: 'same_as_source' } },
  { name: 'vanilla empty content', scope: 'vanilla', options: { content: 'empty' } },
  { name: 'vanilla text search', scope: 'vanilla', options: { search: 'Sim' } },
  { name: 'vanilla instance search', scope: 'vanilla', options: { search: '1234ABCD5678EF90' } },
  { name: 'vanilla deferred counts', scope: 'vanilla', options: { status: 'needs_review', deferCounts: true } },
  { name: 'vanilla visibility', scope: 'vanilla', options: { sort: 'visibility' } },
  { name: 'vanilla visibility, packs', scope: 'vanilla', options: { sort: 'visibility', packs: ['EP01'], cursor: '25' } },
  {
    name: 'vanilla visibility, status approved, packs',
    scope: 'vanilla',
    options: { sort: 'visibility', status: 'approved', packs: ['EP01'] },
  },
  { name: 'mod default', scope: 'mod', options: {} },
  {
    name: 'mod ai suggested, source changed, long target, text search',
    scope: 'mod',
    options: { status: 'ai_translated', sourceState: 'changed', content: 'long_target', search: 'Sim' },
  },
  { name: 'mod low score, has content', scope: 'mod', options: { aiScore: 'low_confidence', content: 'has_content' } },
  {
    name: 'mod target new, rejected, instance search',
    scope: 'mod',
    options: { sourceState: 'target_new', status: 'rejected', search: '0x0000ABCD' },
  },
  { name: 'mod offset cursor, deferred counts', scope: 'mod', options: { cursor: '50', deferCounts: true } },
  { name: 'mod visibility', scope: 'mod', options: { sort: 'visibility', cursor: '25' } },
];

const PAGE_SOURCE_IDS = ['66666666-6666-4666-8666-666666666661', '66666666-6666-4666-8666-666666666662'];

function workspaceAnswer(scope: ResolvedWorkspaceScope) {
  return (sql: string): Record<string, unknown>[] => {
    // resolveWorkspaceAssignment: select order workspaceKind .. sourceLabel.
    if (sql.includes('from "project_files" inner join "projects"')) {
      const { workspaceKind, projectId, projectKey, projectName, fileId, fileSlug, fileTitle, sourceScopeKind, sourceScopeKey, sourceLabel } = scope;
      return [{ workspaceKind, projectId, projectKey, projectName, fileId, fileSlug, fileTitle, sourceScopeKind, sourceScopeKey, sourceLabel }];
    }
    // The vanilla page-id query, so the row query that follows names real ids.
    if (sql.startsWith('select "lot51_string_sources"."id" from')) return PAGE_SOURCE_IDS.map((id) => ({ id }));
    return [];
  };
}

const statementKey = (sql: string) => createHash('sha256').update(sql).digest('hex').slice(0, 12);

test('workspace list and count queries send the recorded SQL for every filter combination', async () => {
  const statements: Record<string, string> = {};
  const cases: Record<string, unknown> = {};
  const record = (queries: Query[]) =>
    queries.map(({ sql, params }) => {
      const key = statementKey(sql);
      statements[key] = sql;
      return { sql: key, params };
    });

  for (const { name, scope, options } of CASES) {
    const input = { ...options, fileId: SCOPES[scope].fileId, limit: 25 };
    const listed = recordQueries(workspaceAnswer(SCOPES[scope]));
    await listWorkspaceStrings(input);
    mock.restoreAll();
    const counted = recordQueries(workspaceAnswer(SCOPES[scope]));
    await countWorkspaceStrings(input);
    mock.restoreAll();
    assert.ok(listed.length >= 2 && counted.length >= 2, `${name}: expected the scope query and at least one more`);
    cases[name] = { scope, options: input, list: record(listed), count: record(counted) };
  }

  const sortedStatements = Object.fromEntries(Object.entries(statements).sort(([a], [b]) => a.localeCompare(b)));
  compare(SCOPE_FIXTURE, { wave: 'W3-03', statements: sortedStatements, cases });
});

// ---------------------------------------------------------------------------------------------------------------
// Score freshness SQL copies (arch A9). The three functions are module-private and two live in ops scripts that run
// on import, so each module is transpiled from its source and run with stubbed imports; only the exported names below
// are added. Stubs keep the run offline: no .env load, no prompt or queue lookup, no report files, no HTTP.

const PROMPT = 'Evaluate {englishText} -> {vietnameseText} with {0.SimFirstName} and {M0.}{F0.}.';
const MODEL = 'eval-model-under-test';

function loadPrivate(
  key: string,
  names: string[],
  stubs: Record<string, unknown>,
  globals: Record<string, unknown> = {}
): Record<string, (...args: never[]) => Promise<unknown>> {
  const relative = MODULE_SOURCES[key];
  assert.equal(typeof relative, 'string', `${key}: a split module needs a new loader`);
  const file = path.join(ROOT, relative as string);
  const { outputText } = ts.transpileModule(readModuleSource(key), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  const realRequire = createRequire(file);
  const load = (id: string) => (Object.hasOwn(stubs, id) ? stubs[id] : realRequire(id));
  const moduleObject = { exports: {} as Record<string, unknown> };
  const body = `${outputText}\nmodule.exports.__private = { ${names.join(', ')} };`;
  new Function('require', 'module', 'exports', '__filename', '__dirname', ...Object.keys(globals), body)(
    load,
    moduleObject,
    moduleObject.exports,
    file,
    path.dirname(file),
    ...Object.values(globals)
  );
  return moduleObject.exports.__private as Record<string, (...args: never[]) => Promise<unknown>>;
}

const loggedErrors: unknown[][] = [];
const quietConsole = { ...console, log: () => {}, warn: () => {}, error: (...args: unknown[]) => loggedErrors.push(args) };
const noFetch = () => {
  throw new Error('freshness SQL test: no HTTP');
};
const promptStub = (fail = false) => ({
  getActivePrompts: async () => {
    if (fail) throw new Error('prompt load failed (test)');
    return { evaluationPrompt: PROMPT };
  },
});

test('the score freshness SQL copies send the recorded SQL', async () => {
  const copies: Record<string, Query> = {};
  const only = (queries: Query[], label: string) => {
    assert.equal(queries.length, 1, `${label}: one query`);
    return queries[0];
  };

  for (const [label, fail] of [
    ['services/rag-health.service.ts getScoreFreshnessHealth, prompt hash loaded', false],
    ['services/rag-health.service.ts getScoreFreshnessHealth, prompt load failed', true],
  ] as const) {
    const realOllama = createRequire(path.join(ROOT, 'services/rag-health.service.ts'))('./ollama.service');
    const { getScoreFreshnessHealth } = loadPrivate(
      'services/rag-health.service.ts',
      ['getScoreFreshnessHealth'],
      {
        './prompt.service': promptStub(fail),
        './ollama.service': { ...realOllama, getConfiguredEvaluationChatModelName: () => MODEL },
      },
      { console: quietConsole, fetch: noFetch }
    );
    const queries = recordQueries();
    await getScoreFreshnessHealth();
    copies[label] = only(queries, label);
    mock.restoreAll();
  }

  {
    const label = 'scripts/ops/full-game-readiness-report.ts getScoreFreshnessSummary';
    const { getScoreFreshnessSummary } = loadPrivate(
      'scripts/ops/full-game-readiness-report.ts',
      ['getScoreFreshnessSummary'],
      {
        '../../lib/env-loader-config': {},
        '../../lib/env-loader': { loadLocalEnvFile: () => {}, printDbTarget: () => {} },
        '../../services/prompt.service': promptStub(),
        '../../services/ollama.service': { getConfiguredEvaluationChatModelName: () => MODEL },
        '../../services/ops.service': {},
        './approved-quality-sweep': {},
      },
      { console: quietConsole, fetch: noFetch }
    );
    const queries = recordQueries();
    await getScoreFreshnessSummary();
    copies[label] = only(queries, label);
    mock.restoreAll();
  }

  {
    // The script runs main() on import: a dry run (no approval call), report files to the stubbed writer, exit to the stub.
    const label = 'scripts/ops/approve-current-eligible-run.ts listEligibleRows';
    let exited: (code: number) => void = () => {};
    const exit = new Promise<number>((resolve) => (exited = resolve));
    const fakeProcess = {
      argv: [process.execPath, 'approve-current-eligible-run.ts', '--dry-run'],
      env: { ...process.env, SIMS4_HUB_URL: 'http://127.0.0.1:1' },
      exit: (code: number) => exited(code),
    };
    const queries = recordQueries();
    const { getFreshness, listEligibleRows } = loadPrivate(
      'scripts/ops/approve-current-eligible-run.ts',
      ['getFreshness', 'listEligibleRows'],
      {
        '../../lib/env-loader-config': {},
        './_lib/reports': { REPORT_DIR: 'reports', timestampSlug: () => 'now', writeReportPair: async () => {} },
        '../../lib/env-loader': { loadLocalEnvFile: () => {}, printDbTarget: () => {} },
        '../../services/prompt.service': promptStub(),
        '../../services/ollama.service': { getConfiguredEvaluationChatModelName: () => MODEL },
        '../../services/ops.service': { listOpsJobs: async () => ({ jobs: [] }) },
      },
      { console: quietConsole, fetch: noFetch, process: fakeProcess }
    );
    assert.equal(await exit, 0, `the dry run failed: ${loggedErrors.map((args) => args.join(' ')).join('; ')}`);
    copies[`${label}, main dry run`] = only(queries, label);
    queries.length = 0;
    const freshness = await getFreshness();
    await listEligibleRows({ limit: 25, startAfterId: 41 } as never, freshness as never);
    copies[`${label}, start after id`] = only(queries, label);
  }

  compare(FRESHNESS_FIXTURE, {
    wave: 'W3-03',
    inputs: { evaluationVersion: EVALUATION_VERSION, promptHash: buildEvaluationPromptHash(PROMPT), modelName: MODEL },
    copies,
  });
});
