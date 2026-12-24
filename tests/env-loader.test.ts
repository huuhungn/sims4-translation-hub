// W3-06: pins which DATABASE_URL each env entry style resolves (ops F10, deadcode F16, SPEC default 14), so no change
// to the loaders silently switches a script's database. W6-06b: a DATABASE_URL set in the shell always wins.
// Each case runs a small entry file in a temp cwd holding only the fixture `.env`/`.env.local`; every URL points at
// port 1 and no query is sent.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

const ROOT = path.join(__dirname, '..');
const TSX_CLI = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');

// Database names: each case reports the one the `db/index.ts` client was built with, not the env var after loading.
const ENV = 'from_env';
const LOCAL = 'from_env_local';
const PROC = 'from_process_env';
const url = (database: string) => `postgres://u@127.0.0.1:1/${database}`;

// The loader an entry runs around the first require of `db/index.ts` (that module runs `loadEnvWithLocal()`
// itself, but only when DATABASE_URL is still unset, and builds its client right then).
const STYLES = {
  // 17 scripts, most ops CLIs: `import 'dotenv/config'` first.
  'dotenv/config': `require(require.resolve('dotenv/config', { paths: [ROOT] }));`,
  // run-worker.ts, db/migrate.ts and scripts that import the DB lazily: `loadLocalEnvFile()` first
  // (process.loadEnvFile('.env'), errors swallowed).
  loadLocalEnvFile: `require(ROOT + '/lib/load-local-env').loadLocalEnvFile();`,
  // An entry that loads nothing before the DB module.
  'db/index only': '',
  // glossary-impact-audit.ts, glossary-term-suggestions.ts and the ETL scripts (all import the DB lazily).
  loadEnvWithLocal: `require(ROOT + '/lib/env-loader').loadEnvWithLocal();`,
  // The ETL scripts the host-run knowledge-sync worker spawns: they inherit the `.env` values run-worker.ts loaded, so
  // they use the worker's database (before W6-06b, the one in `.env.local`).
  'loadLocalEnvFile, then loadEnvWithLocal': [
    `require(ROOT + '/lib/env-loader').loadLocalEnvFile();`,
    `require(ROOT + '/lib/env-loader').loadEnvWithLocal();`,
  ].join('\n'),
  // The calls that style made before W6-06b, kept to show the change: the file replaced the shell value.
  'before W6-06b: .env.local override': [
    `const dotenv = require(require.resolve('dotenv', { paths: [ROOT] }));`,
    'dotenv.config();',
    `dotenv.config({ path: '.env.local', override: true });`,
  ].join('\n'),
  // The F16 import-order case: 11 ops CLIs (approved-quality-sweep.ts and others: static `import { db }`, then
  // `loadLocalEnvFile()` in main), db/seed-prompt-configs.ts, and archive-superseded-wiki-runs.ts (static service
  // import reaching `@/db`, hoisted above its loader call). The late loader no longer changes the client.
  'db imported statically, then loader': [
    `require(ROOT + '/db');`,
    `require(ROOT + '/lib/env-loader').loadEnvWithLocal();`,
  ].join('\n'),
} as const;
type Style = keyof typeof STYLES;

async function resolve(style: Style, files: { env?: boolean; local?: boolean }, processUrl?: string): Promise<string> {
  const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), 's4hub-env-')));
  try {
    if (files.env) writeFileSync(path.join(dir, '.env'), `DATABASE_URL=${url(ENV)}\n`);
    if (files.local) writeFileSync(path.join(dir, '.env.local'), `DATABASE_URL=${url(LOCAL)}\n`);
    const entry = path.join(dir, 'entry.cts');
    writeFileSync(
      entry,
      [
        `const ROOT = ${JSON.stringify(ROOT.replace(/\\/g, '/'))};`,
        STYLES[style],
        `console.log('RESOLVED=' + require(ROOT + '/db').db.$client.options.database);`,
      ].join('\n'),
    );
    const env = { ...process.env };
    // Windows env names are case-insensitive: drop every spelling before setting it.
    for (const key of Object.keys(env)) if (key.toUpperCase() === 'DATABASE_URL') delete env[key];
    if (processUrl) env.DATABASE_URL = url(processUrl);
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
    expected: {
      'dotenv/config': ENV,
      loadLocalEnvFile: ENV,
      'db/index only': LOCAL,
      loadEnvWithLocal: LOCAL,
      'loadLocalEnvFile, then loadEnvWithLocal': ENV,
      'before W6-06b: .env.local override': LOCAL,
      'db imported statically, then loader': LOCAL,
    },
  },
  {
    name: '.env only',
    files: { env: true },
    expected: {
      'dotenv/config': ENV,
      loadLocalEnvFile: ENV,
      'db/index only': ENV,
      loadEnvWithLocal: ENV,
      'loadLocalEnvFile, then loadEnvWithLocal': ENV,
      'before W6-06b: .env.local override': ENV,
      'db imported statically, then loader': ENV,
    },
  },
  {
    name: '.env.local only',
    files: { local: true },
    expected: {
      'dotenv/config': LOCAL,
      loadLocalEnvFile: LOCAL,
      'db/index only': LOCAL,
      loadEnvWithLocal: LOCAL,
      'loadLocalEnvFile, then loadEnvWithLocal': LOCAL,
      'before W6-06b: .env.local override': LOCAL,
      'db imported statically, then loader': LOCAL,
    },
  },
  {
    name: 'both files and DATABASE_URL already in the process env',
    files: { env: true, local: true },
    processUrl: PROC,
    // No entry style replaces a URL the process was started with (a shell value, a container env).
    expected: {
      'dotenv/config': PROC,
      loadLocalEnvFile: PROC,
      'db/index only': PROC,
      loadEnvWithLocal: PROC,
      'loadLocalEnvFile, then loadEnvWithLocal': PROC,
      'before W6-06b: .env.local override': LOCAL,
      'db imported statically, then loader': PROC,
    },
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
