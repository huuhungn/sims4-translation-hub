// W6-06: each lib/env-loader entry resolves the same DATABASE_URL as the dotenv call it replaced, for every file layout
// tests/env-loader.test.ts (W3-06) pins. W6-06b changed one case: `.env.local` no longer replaces a value set in the
// shell. Same harness: a small entry file in a temp cwd, every URL on port 1, no query.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { redactDbTarget } from '../lib/env-loader';

const ROOT = path.join(__dirname, '..');
const TSX_CLI = path.join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const url = (database: string) => `postgres://u:secret@127.0.0.1:1/${database}`;

const DOTENV = `const dotenv = require(require.resolve('dotenv', { paths: [ROOT] }));`;
// [old entry, new entry]; the entry runs before the first require of `db/index.ts`, or after it (the F16 order).
const PAIRS: Record<string, [string, string]> = {
  'dotenv/config': [
    `require(require.resolve('dotenv/config', { paths: [ROOT] }));`,
    `require(ROOT + '/lib/env-loader-config');`,
  ],
  '.env.local override': [
    [DOTENV, 'dotenv.config();', `dotenv.config({ path: '.env.local', override: true });`].join('\n'),
    `require(ROOT + '/lib/env-loader').loadEnvWithLocal();`,
  ],
  'db imported statically, then .env.local override': [
    [`require(ROOT + '/db');`, DOTENV, 'dotenv.config();', `dotenv.config({ path: '.env.local', override: true });`].join('\n'),
    [`require(ROOT + '/db');`, `require(ROOT + '/lib/env-loader').loadEnvWithLocal();`].join('\n'),
  ],
  loadLocalEnvFile: [
    `require(ROOT + '/lib/load-local-env').loadLocalEnvFile();`,
    `require(ROOT + '/lib/env-loader').loadLocalEnvFile();`,
  ],
};

const LAYOUTS: { name: string; env?: boolean; local?: boolean; processUrl?: string }[] = [
  { name: '.env and .env.local', env: true, local: true },
  { name: '.env only', env: true },
  { name: '.env.local only', local: true },
  { name: 'both files and DATABASE_URL in the process env', env: true, local: true, processUrl: 'from_process_env' },
];

async function resolve(code: string, layout: (typeof LAYOUTS)[number]): Promise<string> {
  const dir = realpathSync.native(mkdtempSync(path.join(tmpdir(), 's4hub-env-eq-')));
  try {
    if (layout.env) writeFileSync(path.join(dir, '.env'), `DATABASE_URL=${url('from_env')}\n`);
    if (layout.local) writeFileSync(path.join(dir, '.env.local'), `DATABASE_URL=${url('from_env_local')}\n`);
    const entry = path.join(dir, 'entry.cts');
    writeFileSync(
      entry,
      [
        `const ROOT = ${JSON.stringify(ROOT.replace(/\\/g, '/'))};`,
        code,
        `console.log('RESOLVED=' + require(ROOT + '/db').db.$client.options.database + ' ENV=' + process.env.DATABASE_URL);`,
      ].join('\n'),
    );
    const env = { ...process.env };
    // Windows env names are case-insensitive: drop every spelling before setting it.
    for (const key of Object.keys(env)) if (key.toUpperCase() === 'DATABASE_URL') delete env[key];
    if (layout.processUrl) env.DATABASE_URL = url(layout.processUrl);
    const { stdout } = await promisify(execFile)(process.execPath, [TSX_CLI, entry], { cwd: dir, env });
    const line = stdout.split(/\r?\n/).find((l) => l.startsWith('RESOLVED='));
    assert.ok(line, stdout);
    return line;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const layout of LAYOUTS) {
  test(`env-loader entries resolve like the calls they replaced: ${layout.name}`, async () => {
    const names = Object.keys(PAIRS);
    const results = await Promise.all(names.flatMap((name) => PAIRS[name].map((code) => resolve(code, layout))));
    for (const [i, name] of names.entries()) {
      const [before, after] = results.slice(2 * i, 2 * i + 2);
      if (layout.processUrl && name.endsWith('.env.local override')) {
        assert.ok(before.endsWith(`ENV=${url('from_env_local')}`), `${name}: ${before}`);
        assert.equal(after, `RESOLVED=from_process_env ENV=${url('from_process_env')}`, name);
      } else {
        assert.equal(after, before, name);
      }
    }
  });
}

test('redactDbTarget keeps host and database name only', () => {
  assert.equal(redactDbTarget('postgres://user:p%40ss@127.0.0.1:5433/sims4_hub?sslmode=disable'), '127.0.0.1:5433/sims4_hub');
  assert.equal(redactDbTarget(undefined), '(DATABASE_URL not set)');
  assert.equal(redactDbTarget('not a url with secret'), '(DATABASE_URL not a valid URL)');
  for (const password of ['12/ab', '12#ab', '12?ab']) {
    assert.equal(redactDbTarget(`postgres://user:${password}@host/db`), '(DATABASE_URL not a valid URL)');
  }
});
