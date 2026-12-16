// W3-06: pins which DATABASE_URL each env entry style resolves today (ops F10, deadcode F16, SPEC default 14), so
// W6-06 can merge the loaders without silently switching a script's database. Each case runs a small entry file in a
// temp cwd holding only the fixture `.env`/`.env.local`; every URL points at port 1 and no query is sent.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

const ROOT = path.join(__dirname, '..');
const TSX_CLI = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');

const ENV = 'postgres://env@127.0.0.1:1/from_env';
const LOCAL = 'postgres://local@127.0.0.1:1/from_env_local';
const PROC = 'postgres://proc@127.0.0.1:1/from_process_env';

// The loader an entry runs before `db/index.ts` is first required (that module loads `.env` plus `.env.local` with
// override itself, but only when DATABASE_URL is still unset).
const STYLES = {
  // 17 scripts, most ops CLIs: `import 'dotenv/config'` first.
  'dotenv/config': `require(require.resolve('dotenv/config', { paths: [ROOT] }));`,
  // run-worker.ts, db/migrate.ts and others: `loadLocalEnvFile()` (process.loadEnvFile('.env'), errors swallowed).
  loadLocalEnvFile: `require(ROOT + '/lib/load-local-env').loadLocalEnvFile();`,
  // An entry that loads nothing before the DB module.
  'db/index only': '',
  // glossary-impact-audit.ts, archive-superseded-wiki-runs.ts and the ETL scripts.
  'dotenv + .env.local override': [
    `const dotenv = require(require.resolve('dotenv', { paths: [ROOT] }));`,
    'dotenv.config();',
    `dotenv.config({ path: '.env.local', override: true });`,
  ].join('\n'),
} as const;
type Style = keyof typeof STYLES;

async function resolve(style: Style, files: { env?: boolean; local?: boolean }, processUrl?: string): Promise<string> {
  const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), 's4hub-env-')));
  try {
    if (files.env) writeFileSync(path.join(dir, '.env'), `DATABASE_URL=${ENV}\n`);
    if (files.local) writeFileSync(path.join(dir, '.env.local'), `DATABASE_URL=${LOCAL}\n`);
    const entry = path.join(dir, 'entry.cts');
    writeFileSync(
      entry,
      [
        `const ROOT = ${JSON.stringify(ROOT.replace(/\\/g, '/'))};`,
        STYLES[style],
        `require(ROOT + '/db');`,
        `console.log('RESOLVED=' + process.env.DATABASE_URL);`,
      ].join('\n'),
    );
    const env = { ...process.env };
    // Windows env names are case-insensitive: drop every spelling before setting it.
    for (const key of Object.keys(env)) if (key.toUpperCase() === 'DATABASE_URL') delete env[key];
    if (processUrl) env.DATABASE_URL = processUrl;
    const { stdout } = await promisify(execFile)(process.execPath, [TSX_CLI, entry], { cwd: dir, env });
    const line = stdout.split(/\r?\n/).find((l) => l.startsWith('RESOLVED='));
    assert.ok(line, stdout);
    return line.slice('RESOLVED='.length);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const CASES: { name: string; files: { env?: boolean; local?: boolean }; processUrl?: string; expected: Record<Style, string> }[] = [
  {
    name: '.env and .env.local',
    files: { env: true, local: true },
    // The F16 split: a loader that runs first fills DATABASE_URL from `.env`, so `db/index.ts` skips `.env.local`.
    expected: { 'dotenv/config': ENV, loadLocalEnvFile: ENV, 'db/index only': LOCAL, 'dotenv + .env.local override': LOCAL },
  },
  {
    name: '.env only',
    files: { env: true },
    expected: { 'dotenv/config': ENV, loadLocalEnvFile: ENV, 'db/index only': ENV, 'dotenv + .env.local override': ENV },
  },
  {
    name: '.env.local only',
    files: { local: true },
    expected: { 'dotenv/config': LOCAL, loadLocalEnvFile: LOCAL, 'db/index only': LOCAL, 'dotenv + .env.local override': LOCAL },
  },
  {
    name: 'both files and DATABASE_URL already in the process env',
    files: { env: true, local: true },
    processUrl: PROC,
    // Only the explicit override style replaces a URL the process was started with (for example a container env).
    expected: { 'dotenv/config': PROC, loadLocalEnvFile: PROC, 'db/index only': PROC, 'dotenv + .env.local override': LOCAL },
  },
];

for (const { name, files, processUrl, expected } of CASES) {
  test(`DATABASE_URL per entry style: ${name}`, async () => {
    const styles = Object.keys(STYLES) as Style[];
    const urls = await Promise.all(styles.map((style) => resolve(style, files, processUrl)));
    const actual = Object.fromEntries(styles.map((style, i) => [style, urls[i]]));
    assert.deepEqual(actual, expected);
  });
}
