// Characterization of the last two scripts that write protected tables without a test (W6-06c1):
//   scripts/ops/reevaluate-fallback-scores.ts  rewrites the stored candidate scores of legacy rows
//   scripts/etl/load-locale-strings.ts         merges other-language source strings, through the dictionary ingest
// Each case runs the script's own `main()` with a command line, in a temporary folder, on seeded rows. The exit code,
// the output, the hub requests, the report file and every changed column are recorded in
// tests/fixtures/script-writers.expected.json.
// Regenerate the fixture (only when a reviewed behaviour change requires it):
//   UPDATE_SCRIPT_WRITERS_FIXTURE=1 npm run test:db
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, mock, test } from 'node:test';
import { Worker } from 'bullmq';
import { asc } from 'drizzle-orm';
import { db } from '@/db';
import {
  auditLog,
  lot51StringSources,
  sourceImportRuns,
  translationSuggestions,
  translations,
  translationVersions,
} from '@/db/schema';
import { EVALUATION_QUEUE_NAME, getEvaluationQueue, getRedisConnection } from '@/lib/queue';
import { registerTestDatabaseHooks } from './harness';
import { recordQueuedJobs } from './queue-recorder';
import { seedTranslations } from './seed';
import { seedIngestRows } from './seed-dictionary-ingest';
import { SEED_EDITED_AT, SEED_EDITED_BY } from './seed-translation-statuses';

registerTestDatabaseHooks();
process.env.DOTENV_CONFIG_QUIET = 'true'; // dotenv logs a random tip to stdout
// Same raw-env defaults as the W2-05a test (the runner sets SKIP_ENV_VALIDATION).
process.env.DICTIONARY_REFERENCE_VECTOR_LOCALES ??= 'English';
process.env.DICTIONARY_REFERENCE_AUTO_INDEX_ON_UPLOAD ??= '0';

const ROOT = path.join(__dirname, '..', '..');
const TSX_CLI = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const FIXTURE = path.join(ROOT, 'tests', 'fixtures', 'script-writers.expected.json');
const UPDATE = process.env.UPDATE_SCRIPT_WRITERS_FIXTURE === '1';
const load = createRequire(__filename);

type Json = Record<string, unknown>;
const recorded: Record<string, unknown> = {};
const expected = UPDATE ? {} : (JSON.parse(readFileSync(path.join(ROOT, 'tests', 'fixtures', 'script-writers.expected.json'), 'utf8')) as Json);

function check(name: string, actual: unknown): void {
  recorded[name] = actual;
  if (!UPDATE) assert.deepEqual(actual, expected[name]);
}
after(() => {
  if (UPDATE) writeFileSync(FIXTURE, `${JSON.stringify(recorded, null, 2)}\n`);
});

const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as Json[];

// The seed time stays; any other time, run id and file stamp gets a name.
const stable = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value)
      .replace(/\d{4}-\d\d-\d\dT\d\d[:-]\d\d[:-]\d\d[.-]\d{3}Z/g, (time) => (time === SEED_EDITED_AT.toISOString() ? time : '<now>'))
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, '<uuid>'),
  );

const translationRows = async () => plain(await db.select().from(translations).orderBy(asc(translations.id)));

/** Per changed row the columns that differ, as they are after the run. */
function changedColumns(before: Json[], now: Json[]): Record<string, Json> {
  assert.equal(now.length, before.length, 'no row is added or removed');
  return Object.fromEntries(
    now.flatMap((row, index) => {
      const columns = Object.entries(row).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(before[index][key]));
      return columns.length > 0 ? [[`${row.id} ${row.status}`, Object.fromEntries(columns)]] : [];
    }),
  );
}

async function inTempDir<T>(run: (dir: string) => Promise<T>): Promise<T> {
  const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), 's4hub-writers-')));
  try {
    return await run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// --- scripts/ops/reevaluate-fallback-scores ---------------------------------------------------------------------

const REEVALUATE = path.join(ROOT, 'scripts', 'ops', 'reevaluate-fallback-scores.ts');
const candidate = (text: string, score: number, extra: Json = {}) => ({ text, score, reasoning: `Lý do ${text}`, ...extra });

async function seedScoredRows(bestScore = 8) {
  const rows: Array<[string, unknown[]]> = [
    ['approved', [candidate('A1', 0, { llmFallbackReason: 'timeout' }), candidate('A2', bestScore), candidate('A3', 0.1, { qualityFallbackReason: 'bad JSON', llmFallbackReason: 'timeout' })]],
    ['pending', [candidate('B1', 0, { llmFallbackReason: 'timeout', autoApproveBlockedReason: 'Kept reason', autoApproveEligible: true })]],
    // `absoluteScore` wins over the two other scores; an entry without a text is dropped when the row is written.
    ['human_edited', [candidate('C1', 9, { absoluteScore: 1, scorePercent: 90, qualityFallbackReason: 'timeout' }), { note: 'no text' }]],
    // The four below are not touched: already marked, a usable score, no failure reason, nothing stored.
    ['approved', [candidate('D1', 0, { llmFallbackReason: 'timeout', scoreStatus: 'not_scored' })]],
    ['needs_review', [candidate('E1', 9, { llmFallbackReason: 'timeout' })]],
    ['needs_review', [candidate('F1', 0)]],
    ['approved', []],
  ];
  await seedTranslations(
    rows.map(([status, candidateScores]) => ({
      status, candidateScores, confidenceScore: 0, evaluationReason: 'Lý do cũ',
      lastEditedBy: SEED_EDITED_BY, lastEditedAt: SEED_EDITED_AT, updatedAt: SEED_EDITED_AT,
    }) as Partial<typeof translations.$inferInsert>),
  );
}

// `hub`: what the fake hub does with the evaluate request. The jobs it queues run on the TEST Redis; one fails.
type Hub = 'refuses' | 'queues' | 'queues, one job fails';

async function runReevaluate(argv: string[], hub: Hub = 'queues', password?: string) {
  const requests: Json[] = [];
  const queue = getEvaluationQueue();
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { translationIds: number[]; chunkSize: number };
    requests.push({ method: request.method, url: request.url, authorization: request.headers.authorization ?? null, body });
    response.setHeader('content-type', 'application/json');
    if (hub === 'refuses') {
      response.statusCode = 503;
      response.end(JSON.stringify({ success: false, error: { message: 'The queue is down' } }));
      return;
    }
    let chunkCount = 0;
    for (let i = 0; i < body.translationIds.length; i += body.chunkSize) {
      const translationIds = body.translationIds.slice(i, i + body.chunkSize);
      await queue.add('evaluate-batch', { translationIds, fail: hub !== 'queues' && i === 0 } as never, { attempts: 1 });
      chunkCount += 1;
    }
    const count = body.translationIds.length;
    response.end(JSON.stringify({ success: true, data: { requestedCount: count, eligibleCount: count, queuedCount: count, skippedCount: 0, chunkCount } }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const worker = new Worker(EVALUATION_QUEUE_NAME, async (job) => {
    if ((job.data as { fail?: boolean }).fail) throw new Error('evaluation failed');
  }, { connection: { ...getRedisConnection().options, maxRetriesPerRequest: null } as never });

  const before = await translationRows();
  const stdout: string[] = [];
  const stderr: string[] = [];
  const saved = { argv: process.argv, cwd: process.cwd(), password: process.env.ADMIN_PASSWORD };
  return await inTempDir(async (dir) => {
    mock.method(console, 'log', (...args: unknown[]) => void stdout.push(args.join(' ')));
    mock.method(console, 'error', (...args: unknown[]) => void stderr.push(args.map(String).join(' ')));
    try {
      process.chdir(dir);
      if (password) process.env.ADMIN_PASSWORD = password;
      else delete process.env.ADMIN_PASSWORD;
      const { port } = server.address() as AddressInfo;
      process.argv = [process.execPath, REEVALUATE, ...argv, '--base-url', `http://127.0.0.1:${port}/`];
      delete load.cache[REEVALUATE];
      load(REEVALUATE); // starts main(): it ends with one JSON summary, or an error and exit code 1
      const deadline = performance.now() + 60_000;
      while (stdout.length === 0 && !process.exitCode && performance.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      await new Promise((resolve) => setImmediate(resolve)); // main() sets the exit code after the summary
      const reports = readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => path.join(entry.parentPath, entry.name));
      const posix = (text: string) => text.replaceAll('\\', '/');
      return stable({
        exitCode: process.exitCode ?? 0,
        stderr,
        summary: stdout.map((text) => {
          const summary = JSON.parse(text) as { reportPath: string };
          return { ...summary, reportPath: posix(summary.reportPath) };
        }),
        requests,
        reports: Object.fromEntries(reports.map((file) => [posix(path.relative(dir, file)), readFileSync(file, 'utf8').split('\n')])),
        changed: changedColumns(before, await translationRows()),
        versions: await db.$count(translationVersions),
        suggestions: await db.$count(translationSuggestions),
        audit: await db.$count(auditLog),
      });
    } finally {
      mock.restoreAll();
      process.exitCode = undefined;
      process.argv = saved.argv;
      process.chdir(saved.cwd);
      if (saved.password === undefined) delete process.env.ADMIN_PASSWORD;
      else process.env.ADMIN_PASSWORD = saved.password;
      await worker.close();
      await new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
    }
  });
}

const REEVALUATE_CASES: Record<string, Parameters<typeof runReevaluate>> = {
  'no flags: reads and reports only': [[]],
  '--mark-not-scored marks every legacy score, a dry run in its own summary': [['--mark-not-scored']],
  '--mark-not-scored --limit 2': [['--mark-not-scored', '--limit', '2']],
  // Present behaviour: `--report` is read but the report still goes to the default path.
  '--queue with options and a password': [
    ['--queue', '--chunk-size', '2', '--row-timeout-ms', '20000', '--report', 'out/report.md'], 'queues', 'not-a-real-password',
  ],
  // Present behaviour, not a wish: `--dry-run` changes the summary only, the rows are queued all the same.
  '--queue --dry-run still queues': [['--queue', '--dry-run']],
  '--queue --poll marks the scores when every job completed': [['--queue', '--poll', '--interval-ms', '1000']],
  '--queue --poll marks nothing when a job failed': [['--queue', '--poll', '--interval-ms', '1000'], 'queues, one job fails'],
  '--queue against a hub that refuses': [['--queue', '--mark-not-scored'], 'refuses'],
};

for (const [name, args] of Object.entries(REEVALUATE_CASES)) {
  test(`reevaluate-fallback-scores: ${name}`, async () => {
    await seedScoredRows();
    check(`reevaluate-fallback-scores: ${name}`, await runReevaluate(...args));
  });
}

// Present behaviour: `confidence_score` is an integer column, so a fractional best score ends the run.
test('reevaluate-fallback-scores: --mark-not-scored stops at a row whose best score is a fraction', async () => {
  await seedScoredRows(8.5);
  const output = (await runReevaluate(['--mark-not-scored'])) as { exitCode: number; stderr: string[]; summary: Json[]; reports: Json; changed: Json };
  assert.ok(output.stderr.at(-1)?.startsWith('Failed query: update "translations"'), output.stderr.join('\n'));
  assert.deepEqual(
    { exitCode: output.exitCode, summary: output.summary, reports: output.reports, changed: output.changed },
    { exitCode: 1, summary: [], reports: {}, changed: {} },
  );
});

test('reevaluate-fallback-scores: a second --mark-not-scored run finds nothing left', async () => {
  await seedScoredRows();
  await runReevaluate(['--mark-not-scored']);
  const second = (await runReevaluate(['--mark-not-scored'])) as { summary: Json[]; changed: Json };
  assert.equal(second.summary[0].targetCount, 0);
  assert.deepEqual(second.changed, {});
});

// --- scripts/etl/load-locale-strings ----------------------------------------------------------------------------

const LOAD_LOCALES = path.join(ROOT, 'scripts', 'etl', 'load-locale-strings.ts');
const KEY = { approved: '0x000000000000A050', humanEdited: '0x000000000000A051', other: '0x000000000000A0F1' };
const line = (instance_id: string, lang: string | undefined, value: string) => ({ instance_id, value, pack: 'BASE_GAME', lang });

/** A child process, as the script ends itself with process.exit. `files` null: no folder on the command line. */
async function runLoadLocales(files: Record<string, unknown[]> | null) {
  return await inTempDir(async (dir) => {
    for (const [name, rows] of Object.entries(files ?? {})) {
      writeFileSync(path.join(dir, name), rows.map((row) => `${JSON.stringify(row)}\n`).join(''));
    }
    // The temporary folder has no tsconfig.json for the `@/` imports.
    const env = { ...process.env, TSX_TSCONFIG_PATH: path.join(ROOT, 'tsconfig.json') };
    const { code, stdout, stderr } = await new Promise<{ code: unknown; stdout: string; stderr: string }>((resolve) => {
      execFile(process.execPath, [TSX_CLI, LOAD_LOCALES, ...(files ? [dir] : [])], { cwd: dir, env }, (error, out, err) =>
        resolve({ code: error ? error.code : 0, stdout: out, stderr: err }));
    });
    const lines = (text: string) => text.split(/\r?\n/).filter((row) => /^\S/.test(row)); // without the indented stack trace
    return { exitCode: code, stdout: lines(stdout), stderr: lines(stderr) };
  });
}

test('load-locale-strings merges the other languages and leaves English, Vietnamese and every translation alone', async () => {
  await seedIngestRows([{ pack: 'BASE_GAME', status: 'approved' }, { pack: 'BASE_GAME', status: 'human_edited' }]);
  const before = await translationRows();
  const state = async (run: unknown) => stable({
    run,
    sources: plain(await db.select().from(lot51StringSources).orderBy(asc(lot51StringSources.lang), asc(lot51StringSources.instanceId)))
      .map(({ instanceId, lang, pack, value, sourceLifecycle, lastImportState }) => ({ instanceId, lang, pack, value, sourceLifecycle, lastImportState })),
    importRuns: plain(await db.select().from(sourceImportRuns).orderBy(asc(sourceImportRuns.createdAt))),
    changedTranslations: changedColumns(before, await translationRows()),
    versions: await db.$count(translationVersions),
    suggestions: await db.$count(translationSuggestions),
    jobs: await recordQueuedJobs(),
  });
  const steps: Record<string, unknown> = {};

  steps['no folder'] = stable(await runLoadLocales(null));
  steps['first load'] = await state(await runLoadLocales({
    'German.jsonl': [line(KEY.approved, 'German', 'Deutscher Text')],
    'French.jsonl': [
      line(KEY.approved, 'French', 'Texte français'), line(KEY.humanEdited, 'French', 'Autre texte'), line(KEY.other, 'French', 'Sans anglais'),
      line('', 'French', 'Sans clé'),
    ],
    'Vietnamese.jsonl': [line(KEY.approved, 'Vietnamese', 'Bản dịch khác')],
    'notes.txt': ['ignored'],
  }));
  // One changed text, one unchanged; the row left out stays.
  steps['second load'] = await state(await runLoadLocales({
    'French.jsonl': [line(KEY.approved, 'French', 'Nouveau texte'), line(KEY.humanEdited, 'French', 'Autre texte')],
  }));
  // Files load in name order, each checked when its turn comes: the one before the refused file is loaded.
  steps['an English file'] = await state(await runLoadLocales({
    'Danish.jsonl': [line(KEY.approved, 'Danish', 'Dansk tekst')],
    'English.jsonl': [line(KEY.approved, 'English', 'Overwritten English')],
    'Polish.jsonl': [line(KEY.approved, 'Polish', 'Polski tekst')],
  }));
  steps['a row without a language'] = await state(await runLoadLocales({ 'Italian.jsonl': [line(KEY.approved, undefined, 'Testo')] }));
  check('load-locale-strings', steps);
});
