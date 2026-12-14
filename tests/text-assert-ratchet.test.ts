// Text-assert ratchet (SPEC constraint 8): the number of regex asserts on production source may only fall.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { discoverTests } from '../scripts/run-tests.mjs';
import { MODULE_SOURCES, readSources } from './_lib/module-source';

const ROOT = path.join(__dirname, '..');
const HELPER = 'tests/_lib/module-source.ts';
const SELF = 'tests/text-assert-ratchet.test.ts'; // its own samples would count
const BASELINE_FILE = 'tests/text-assert-baseline.json';

// A text assert is an `assert.match` or `assert.doesNotMatch` call. They are counted in every collected test file
// that reads production source (through `readModuleSource` or a production-file read) and in every file listed in
// the baseline; a file not in the baseline starts at 0.
function countTextAsserts(text: string): number {
  return (text.match(/\bassert\.(match|doesNotMatch)\(/g) ?? []).length;
}

// A production-file read is a `readFileSync` of a source file (.ts, .tsx, .js, .mjs, .cjs) outside `tests/` and
// `tests/fixtures/`. Reads of data files (JSON such as `db/migrations/meta/_journal.json`, .sql, .md, .yml, fixtures)
// and directory listings (`readdirSync`) are not, and need no map key.
// shortcut: only string literals inside the call are seen (joined as path segments, so `join(__dirname, '..', ...)`
// works); a path held in a variable is not detected. W0-02b turns on the repo-wide no-raw-read check.
function productionReads(text: string): string[] {
  const reads: string[] = [];
  for (let start = text.indexOf('readFileSync('); start !== -1; start = text.indexOf('readFileSync(', start + 1)) {
    let depth = 0;
    let end = start + 'readFileSync'.length;
    for (; end < text.length; end++) {
      if (text[end] === '(') depth++;
      else if (text[end] === ')' && --depth === 0) break;
    }
    const literals = [...text.slice(start, end).matchAll(/(['"`])((?:(?!\1)[^\n])*)\1/g)].map((m) => m[2])
      .filter((s) => !/^utf-?8$/i.test(s)); // the encoding argument is not a path segment
    const segments = literals.join('/').split('/').filter((s) => s && s !== '.' && s !== '..');
    const file = segments.join('/');
    if (/\.(ts|tsx|js|mjs|cjs)$/.test(file) && !segments.includes('tests') && !segments.includes('fixtures')) {
      reads.push(file);
    }
  }
  return reads;
}

const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8');

test('no file has more text asserts than tests/text-assert-baseline.json allows', () => {
  const baseline = JSON.parse(read(BASELINE_FILE)) as Record<string, number>;
  const over: string[] = [];
  for (const file of discoverTests(ROOT) as string[]) {
    if (file === SELF) continue;
    const text = read(file);
    if (!(file in baseline) && !text.includes('readModuleSource(') && productionReads(text).length === 0) continue;
    const count = countTextAsserts(text);
    if (count > (baseline[file] ?? 0)) over.push(`${file}: ${count} > ${baseline[file] ?? 0}`);
  }
  assert.deepEqual(over, [], 'text asserts may only fall; replace a new one with a behavioural test');
});

test('tests/** and scripts/test-[a-l]*.ts read production source only through readModuleSource', () => {
  const files = [
    ...(readdirSync(path.join(ROOT, 'tests'), { recursive: true }) as string[])
      .map((f) => `tests/${f.replaceAll('\\', '/')}`)
      .filter((f) => /\.(ts|mjs)$/.test(f) && f !== HELPER && f !== SELF),
    ...readdirSync(path.join(ROOT, 'scripts'))
      .filter((f) => /^test-[a-l].*\.ts$/.test(f))
      .map((f) => `scripts/${f}`),
  ];
  const raw = files.flatMap((file) => productionReads(read(file)).map((p) => `${file}: ${p}`));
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
});
