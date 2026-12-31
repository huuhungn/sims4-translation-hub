// W6-05b1: pins what the ops scripts do on the outside in one small run each: the hub requests (editor id, body), the
// console lines, the exit code and every state and report file under `.omx`. `main()` runs for real in a temporary
// folder on a frozen clock; the database, the queues, the hub and the LLM side are fakes, so nothing leaves the process.
// Re-record with UPDATE_OPS_RUN_FIXTURE=1.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { mock } from 'node:test';

const ROOT = path.join(__dirname, '..');
const FIXTURE_FILE = path.join(__dirname, 'fixtures', 'ops-cli', 'run-output.json');
const UPDATE = process.env.UPDATE_OPS_RUN_FIXTURE === '1';
const NOW = Date.parse('2026-01-02T03:04:05.678Z');
const load = createRequire(__filename);
process.env.EVALUATION_CHAT_MODEL = 'eval-model'; // `npm test` runs each file in its own process
process.env.TRANSLATION_DRAFT_MODEL = 'draft-model';
process.env.DOTENV_CONFIG_QUIET = 'true'; // dotenv logs a random tip to stdout
const realOllama = load('../services/ollama.service') as Record<string, unknown>;

type Request = { method: string; url: string; headers: Record<string, string>; body: Record<string, unknown> };
type RunOutput = { exitCode: number | null; requests: Request[]; stdout: string[]; files: Record<string, string> };

const SLUG = '2026-01-02T03-04-05-678Z';
type Run = { script: string; argv: string[]; then?: string[]; password?: string; columns?: Record<string, unknown> };
// `then`: a second run in the same folder, which resumes from the state file the first one wrote.
// `columns`: columns only this script selects, added to the two fake rows.
const RUNS: Record<string, Run> = {
  'approve-current-eligible-run': { script: 'approve-current-eligible-run', argv: ['--limit', '5', '--apply'] },
  'approve-current-eligible-run, no --apply': { script: 'approve-current-eligible-run', argv: ['--limit', '5'] },
  'approve-current-eligible-run, password and report paths': {
    script: 'approve-current-eligible-run',
    argv: ['--report', 'out/a.md', '--json-report', 'other/a.json', '--start-after-id', '7.9', '--apply'],
    password: 'not-a-real-password',
  },
  // The audit's F1 command line, spelled right: `--limit=5` used to be ignored, so the default of 500 applied.
  'approve-current-eligible-run, --name=value': {
    script: 'approve-current-eligible-run',
    argv: ['--limit=5', '--dry-run', '--skip-queue-check', '--base-url=http://hub.test/'],
  },
  'approved-memory-propagation-run': { script: 'approved-memory-propagation-run', argv: ['--apply-source-memory', '--apply'] },
  'approved-memory-propagation-run, no --apply': { script: 'approved-memory-propagation-run', argv: ['--apply-source-memory'] },
  'approved-quality-sweep': { script: 'approved-quality-sweep', argv: ['--limit', '5'] },
  'approved-warning-review': { script: 'approved-warning-review', argv: ['--report', 'out/warnings.md'] },
  'evaluation-quality-review': { script: 'evaluation-quality-review', argv: ['--ids', '101,x,-3,102'] },
  'full-game-readiness-report': { script: 'full-game-readiness-report', argv: [] },
  'full-game-automation-run': { script: 'full-game-automation-run', argv: ['--limit', '5', '--poll'] },
  // The warning review it builds along the way must not read this run's own command line.
  'full-game-automation-run, report path': {
    script: 'full-game-automation-run',
    argv: ['--limit', '5', '--include-approved-warnings', '--report', 'out/run.md'],
  },
  'glossary-impact-audit': {
    script: 'glossary-impact-audit',
    argv: ['--sample-limit', '5.5', '--terms', 'Sim, Lot', '--status', 'approved', '--include-evidence', '--output', 'out/g.md'],
  },
  'glossary-impact-audit, json': { script: 'glossary-impact-audit', argv: ['--json'] },
  'glossary-term-suggestions': {
    script: 'glossary-term-suggestions',
    argv: ['--limit', '1', '--min-occurrences', '1', '--min-rows', '1', '--output', 'terms.csv'],
    columns: {
      englishTerm: 'Rose Shop',
      sourceVariants: [],
      english: 'Open the Gem Shop or the Book Shop, then the Rose Shop.',
      vietnamese: 'Mở Tiệm Đá Quý hoặc Tiệm Sách, rồi Tiệm Hoa Hồng.',
    },
  },
  'quality-evaluation-run': {
    script: 'quality-evaluation-run',
    argv: ['--ids', '101,102', '--window-size', '1', '--poll', '--stop-after-window'],
    then: ['--resume', `quality-${SLUG}-00000000`, '--poll'],
  },
  'quality-translate-evaluate-run': {
    script: 'quality-translate-evaluate-run',
    argv: ['--limit', '5', '--window-size', '1', '--poll', '--stop-after-window'],
    then: ['--resume', `quality-te-${SLUG}-00000000`, '--poll'],
  },
  'stale-score-reevaluation-run': {
    script: 'stale-score-reevaluation-run',
    argv: ['--limit', '5', '--window-size', '1', '--poll', '--stop-after-window'],
    then: ['--resume', `stale-score-${SLUG}-00000000`, '--poll'],
  },
  'translation-draft-model-ab': { script: 'translation-draft-model-ab', argv: ['--limit', '5', '--models', 'model-a,model-b'] },
};

const ENGLISH = `Give {0.SimFirstName} the ${'very '.repeat(40)}long letter`;
// One shape for every query: the columns any of the scripts selects, camel case and snake case.
const row = (id: number) => ({
  id,
  status: 'needs_review',
  englishText: ENGLISH,
  english_text: ENGLISH,
  vietnameseText: `Tặng {0.SimFirstName} lá thư số ${id}`,
  currentVietnameseText: 'Bản cũ',
  approvedVietnameseText: `Tặng {0.SimFirstName} lá thư số ${id}`,
  approvedPeerId: id + 1000,
  approvedPeerUpdatedAt: '2026-01-01T00:00:00.000Z',
  candidateScores: [
    { id: `c${id}`, text: `Tặng {0.SimFirstName} lá thư số ${id}`, score: 9.1, scoreStatus: 'scored', evaluationVersion: 'old' },
    { id: `d${id}`, text: 'Bản khác', score: 0, scoreStatus: 'not_scored', llmFallbackReason: 'timeout', evaluationVersion: 'old' },
  ].slice(id - 101),
  count: 2,
  suggestionId: id * 10,
  translationId: id,
  suggestedText: `Tặng {0.SimFirstName} lá thư số ${id}`,
  model: 'fake',
});

// Every builder step returns the builder; awaiting it gives the two rows.
function fakeQuery(columns?: Record<string, unknown>): unknown {
  const query: unknown = new Proxy(() => {}, {
    get: (_target, key) =>
      key === 'then' ? (resolve: (rows: unknown[]) => void) => resolve([101, 102].map((id) => ({ ...row(id), ...columns }))) : () => query,
  });
  return query;
}

function stubModule(relative: string, exports: Record<string, unknown>): void {
  const id = path.join(ROOT, relative);
  const Module = load('node:module') as new (id: string) => NodeJS.Module;
  const stub = new Module(id);
  // __esModule: tsx then gives `await import()` of the stub these names instead of one `default`.
  Object.assign(stub, { filename: id, loaded: true, exports: { __esModule: true, ...exports } });
  load.cache[id] = stub;
}

function listFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name))
    .sort();
}

// Windows paths, plain or JSON-escaped, read the same as the ones CI writes.
const slashes = (text: string) => text.replace(/(?<=[\w.])\\{1,2}(?=[\w.])/g, '/');

async function runScript({ script, argv, then, password, columns }: Run, expectedExit = 0, stderr: string[] = []): Promise<RunOutput> {
  const requests: Request[] = [];
  const stdout: string[] = [];
  let exitCode: number | null = null;
  const file = path.join(ROOT, 'scripts', 'ops', `${script}.ts`);
  const cwd = process.cwd();
  const saved = { argv: process.argv, password: process.env.ADMIN_PASSWORD, main: process.mainModule };
  const dir = mkdtempSync(path.join(tmpdir(), 'ops-run-'));

  mock.timers.enable({ apis: ['Date'], now: NOW });
  mock.method(console, 'log', (...args: unknown[]) => void stdout.push(args.join(' ')));
  mock.method(console, 'error', (...args: unknown[]) => void stderr.push(args.map(String).join(' ')));
  mock.method(process, 'exit', (code: number) => {
    exitCode ??= code;
    if (code === 2) throw new Error('exit 2'); // a refused command line must stop here, as the real exit does
  });
  mock.method(load('node:crypto'), 'randomUUID', () => '00000000-0000-4000-8000-000000000000');
  mock.method(globalThis, 'fetch', async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    const body = init.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    requests.push({ method: init.method ?? 'GET', url, headers: init.headers ?? {}, body });
    const ids = (body.ids ?? body.translationIds ?? []) as number[];
    return Response.json({
      success: true,
      data: {
        requestedCount: ids.length, eligibleCount: ids.length, queuedCount: ids.length, approvedCount: ids.length,
        skippedCount: 0, approvedIds: ids, acceptedCount: ids.length, acceptedIds: ids, chunkCount: 1, clearedEvaluationCount: 0,
      },
      models: ['model-a', 'model-b', 'draft-model', 'eval-model'].map((name) => ({ name })),
    });
  });
  // Each queued window is finished at once: its rows come back as one completed job with the same circuit key.
  const listOpsJobs = async ({ kind, status }: { kind?: string; status?: string }) => ({
    jobs: requests
      .filter(({ body }) => (status ?? 'completed') === 'completed' && Array.isArray(body.translationIds))
      .map(({ body }, index) => ({
        id: `job-${index}`, kind: kind ?? 'evaluation', status: 'completed', translationIds: body.translationIds,
        createdAt: new Date(NOW).toISOString(), data: { runCircuitKey: body.runCircuitKey },
      })),
  });

  try {
    process.chdir(dir);
    if (password) process.env.ADMIN_PASSWORD = password;
    stubModule('db/index.ts', { db: fakeQuery(columns) });
    stubModule('services/ops.service.ts', { listOpsJobs, getOpsQueueHealth: async () => ({ queues: [] }) });
    stubModule('services/prompt.service.ts', { getActivePrompts: async () => ({ evaluationPrompt: 'Evaluate {englishText}' }) });
    stubModule('services/ollama.service.ts', { ...realOllama, getConfiguredEvaluationChatModelName: () => 'eval-model' });
    stubModule('services/glossary-impact-audit.service.ts', {
      getGlossaryImpactAudit: async (options?: unknown) => ({ terms: [], totals: { approvedReview: 0 }, options }),
      renderGlossaryImpactAuditMarkdown: (result: unknown) => JSON.stringify(result),
    });
    stubModule('services/dictionary-reference-memory.service.ts', {
      getDictionaryReferenceIndexStatus: async () => ({ indexedSources: 1, dictionaryRows: 2, coveragePercent: 50, embeddingModel: 'embed' }),
      getDictionaryReferenceIndexOperationalStatus: async () => ({ currentRun: null, resetAvailability: { activeJobs: 0, queuedJobs: 0 } }),
    });
    for (const args of then ? [argv, then] : [argv]) {
      process.argv = [process.execPath, file, ...args];
      exitCode = null;
      for (const id of Object.keys(load.cache)) if (id.startsWith(path.dirname(file))) delete load.cache[id];
      // isMain: one script starts `main()` behind `require.main === module`.
      (load('node:module') as { _load(id: string, parent: null, isMain: boolean): unknown })._load(file, null, true);
      const deadline = performance.now() + 30_000;
      // Scripts without process.exit print one JSON summary or the report path last.
      const done = () => exitCode !== null || process.exitCode || /^(\{|Report: )/.test(stdout.at(-1) ?? '');
      while (!done() && performance.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 5));
      await new Promise((resolve) => setImmediate(resolve)); // let a script's own catch run before the mocks go
      const status = exitCode ?? process.exitCode ?? 0;
      assert.ok(done() && status === expectedExit, `${script} exit code ${status}: ${stderr.join('\n')}`);
    }
    const files = Object.fromEntries(
      listFiles(dir).map((name) => [slashes(path.relative(dir, name)), slashes(readFileSync(name, 'utf8'))]),
    );
    return { exitCode, requests, stdout: stdout.map((line) => slashes(line.replaceAll(dir + path.sep, ''))), files };
  } finally {
    process.exitCode = undefined;
    process.argv = saved.argv;
    process.mainModule = saved.main;
    if (password) delete process.env.ADMIN_PASSWORD;
    process.chdir(cwd);
    rmSync(dir, { recursive: true, force: true });
    mock.restoreAll();
    mock.timers.reset();
  }
}

// tsx starts its esbuild process on the first uncached file and keeps it. Started inside a run folder, it would hold
// that folder as its working directory and Windows would refuse to delete it, so it starts here.
(createRequire(load.resolve('tsx/cjs'))('esbuild') as { transformSync(code: string): unknown }).transformSync('');

test('each ops script sends the recorded requests and writes the recorded state and report files', async () => {
  const actual: Record<string, RunOutput> = {};
  for (const [label, run] of Object.entries(RUNS)) actual[label] = await runScript(run);
  if (UPDATE) writeFileSync(FIXTURE_FILE, `${JSON.stringify(actual, null, 2)}\n`);
  const expected = JSON.parse(readFileSync(path.join(__dirname, 'fixtures', 'ops-cli', 'run-output.json'), 'utf8'));
  assert.deepEqual(actual, expected);
});

// Before W6-05c these command lines ran with the unknown flag ignored: `--dryrun` approved for real.
test('every ops script refuses an unknown flag with exit code 2 before it does anything', async () => {
  const scripts = readdirSync(path.join(ROOT, 'scripts', 'ops'))
    .filter((name) => name.endsWith('.ts'))
    .map((name) => name.slice(0, -3));
  assert.ok(scripts.length >= 17, `${scripts.length} scripts found`);
  for (const script of scripts) {
    const stderr: string[] = [];
    const output = await runScript({ script, argv: ['--dryrun'] }, 2, stderr);
    assert.deepEqual(output, { exitCode: 2, requests: [], stdout: [], files: {} }, script);
    assert.ok(stderr.some((line) => line.startsWith("Unknown option '--dryrun'")), `${script}: ${stderr.join('\n')}`);
  }
});
