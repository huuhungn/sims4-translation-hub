// Text-assert ratchet (SPEC constraint 8): the number of regex asserts on production source may only fall. The baseline is
// the exact count, so a removed assert lowers it in the same PR; CI refuses a PR that raises its total.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { discoverTests } from '../scripts/run-tests.mjs';
import { MODULE_SOURCES, readModuleSource, readSources } from './_lib/module-source';

const ROOT = path.join(__dirname, '..');
const HELPER = 'tests/_lib/module-source.ts';
const SELF = 'tests/text-assert-ratchet.test.ts'; // its own samples would count
const BASELINE_FILE = 'tests/text-assert-baseline.json';

// A text assert is an `assert.match` or `assert.doesNotMatch` call. They are counted in every collected test file
// and every SCOPE file that reads production source (through `readModuleSource` or a production-file read) and in every file listed in
// the baseline; a file not in the baseline starts at 0.
function countTextAsserts(text: string): number {
  return (text.match(/\bassert\.(match|doesNotMatch)\(/g) ?? []).length;
}

// A production-file read is a `readFileSync` of a source file (.ts, .tsx, .js, .mjs, .cjs) outside `tests/` and
// `tests/fixtures/`. Reads of data files (JSON such as `db/migrations/meta/_journal.json`, .sql, .md, .yml, fixtures)
// and directory listings (`readdirSync`) are not, and need no map key.
// A read whose call holds no path literal (a path in a variable) and a renamed import of `readFile`/`readFileSync`
// are '<unresolved>': the detector cannot see their target, so they count as production reads.
// shortcut: string literals inside the call are joined as path segments (so `join(__dirname, '..', ...)` works); a
// partial literal such as `join(dir, 'x.json')` is trusted, and `promisify(readFile)`-style indirection is not seen.
const UNRESOLVED = '<unresolved>';
// Unresolved reads checked by hand to target data only: file -> how many it may have.
const DATA_READS: Record<string, number> = {
  'tests/db/demote-below-threshold.db.test.ts': 1, // reads back the report a script run wrote into its temporary folder
  'tests/db/script-writers.db.test.ts': 1, // reads back the report a script run wrote into its temporary folder
  'tests/ops-run-output.test.ts': 1, // reads back the files a script run wrote into its temporary folder
  'tests/stbl-golden.test.ts': 1, // fixture(name) reads tests/fixtures/stbl/*
};
function productionReads(text: string): string[] {
  const reads: string[] = /\breadFile(Sync)?\s+as\b/.test(text) ? [UNRESOLVED] : [];
  for (const call of text.matchAll(/\breadFile(?:Sync)?\(/g)) {
    const start = call.index;
    let depth = 0;
    let end = start + call[0].length - 1;
    for (; end < text.length; end++) {
      if (text[end] === '(') depth++;
      else if (text[end] === ')' && --depth === 0) break;
    }
    const literals = [...text.slice(start, end).matchAll(/(['"`])((?:(?!\1)[^\n])*)\1/g)].map((m) => m[2])
      .filter((s) => !/^utf-?8$/i.test(s)); // the encoding argument is not a path segment
    const segments = literals.join('/').split('/').filter((s) => s && s !== '.' && s !== '..');
    const file = segments.join('/');
    if (segments.length === 0) reads.push(UNRESOLVED);
    else if (/\.(ts|tsx|js|mjs|cjs)$/.test(file) && !segments.includes('tests') && !segments.includes('fixtures')) {
      reads.push(file);
    }
  }
  return reads;
}

const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8');

// Files that may read production source only through readModuleSource: tests/** source files, every
// scripts/test-*.ts and every test the runner collects (co-located ones too), minus the helper and this file.
const SCOPE = [
  ...new Set([
    ...(readdirSync(path.join(ROOT, 'tests'), { recursive: true }) as string[])
      .map((f) => `tests/${f.replaceAll('\\', '/')}`)
      .filter((f) => /\.(ts|tsx|mts|js|mjs|cjs)$/.test(f)),
    ...readdirSync(path.join(ROOT, 'scripts'))
      .filter((f) => /^test-.*\.ts$/.test(f))
      .map((f) => `scripts/${f}`),
    ...(discoverTests(ROOT) as string[]),
  ]),
].filter((f) => f !== HELPER && f !== SELF);

test('tests/text-assert-baseline.json states exactly the text asserts of each file', () => {
  const baseline = JSON.parse(read(BASELINE_FILE)) as Record<string, number>;
  const actual: Record<string, number> = {};
  for (const file of SCOPE) {
    const text = read(file);
    if (!(file in baseline) && !text.includes('readModuleSource(') && productionReads(text).length === 0) continue;
    const count = countTextAsserts(text);
    if (count > 0) actual[file] = count;
  }
  assert.deepEqual(actual, baseline, 'replace a new text assert with a behavioural test; lower the entry of a removed one');
});

test('no production-file read outside tests/_lib/module-source.ts', () => {
  const raw = SCOPE.flatMap((file) => {
    const reads = productionReads(read(file));
    const unresolved = reads.filter((p) => p === UNRESOLVED).length;
    const allowed = Object.hasOwn(DATA_READS, file) ? DATA_READS[file] : 0;
    return [
      ...reads.filter((p) => p !== UNRESOLVED),
      ...(unresolved > allowed ? [`${UNRESOLVED} x${unresolved} (allowed ${allowed})`] : []),
    ].map((p) => `${file}: ${p}`);
  });
  assert.deepEqual(raw, []);
});

test('every module-source path exists', () => {
  for (const [key, paths] of Object.entries(MODULE_SOURCES)) {
    assert.doesNotThrow(() => readSources(paths), `module-source key ${key}`);
  }
});

test('a multi-path key concatenates its files in order, joined by a newline', () => {
  assert.equal(readSources(['proxy.ts', 'lib/env.ts']), `${read('proxy.ts')}\n${read('lib/env.ts')}`);
  assert.equal(readSources('proxy.ts'), read('proxy.ts'));
});

test('the counting and production-read definitions', () => {
  assert.equal(countTextAsserts("assert.match(a, /x/); assert.doesNotMatch(b, /y/); assert.equal(c, 1);"), 2);
  assert.deepEqual(productionReads("readFileSync('services/a.service.ts', 'utf8')"), ['services/a.service.ts']);
  assert.deepEqual(productionReads("readFileSync(join(__dirname, '..', 'app', 'page.tsx'), 'utf8')"), ['app/page.tsx']);
  assert.deepEqual(productionReads("readFileSync('package.json', 'utf8'); readFileSync('db/x.sql', 'utf8')"), []);
  assert.deepEqual(productionReads("readFileSync(join(__dirname, 'fixtures', 'a.ts'), 'utf8')"), []);
  assert.deepEqual(productionReads("readFileSync('tests/_lib/a.ts', 'utf8')"), []);
  assert.deepEqual(productionReads("const read = (f) => readFileSync(f, 'utf8')"), ['<unresolved>']);
  assert.deepEqual(productionReads("await readFile(route, 'utf8')"), ['<unresolved>']);
  assert.deepEqual(productionReads("import { readFileSync as rf } from 'node:fs'"), ['<unresolved>']);
  assert.throws(() => readModuleSource('nope.ts'), /unknown key nope\.ts/);
  assert.throws(() => readModuleSource('constructor'), /unknown key constructor/);
});
