// SPEC constraint 2: every drizzle writer of the four protected tables is either characterized by the protection
// matrix (W0-09a-c, W1-06) or listed with a reason in tests/architecture/untouched-writers.json. A new writer anywhere
// fails here until it is characterized or listed; scripts/check-untouched-writers.mjs blocks edits to listed files.
// A function that writes only by calling such a writer (directly or through another one) is listed too, under
// `delegating` (W3-11), and blocks edits to its file the same way until characterizedBy is set.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { effectiveEntries, findViolations, LIST_FILE, listEntries, moduleStem, parseNumstat } from '../../scripts/check-untouched-writers.mjs';
import { readSources } from '../_lib/module-source';

const ROOT = path.join(__dirname, '..', '..');
const SCANNED_DIRS = ['services', 'app', 'workers', 'lib', 'scripts'];
const TABLES = new Set(['translations', 'translationVersions', 'translationSuggestions', 'semanticTranslationMemory']);

// Writer (`file#symbol`) -> the matrix test that characterizes it.
const W0_09A = 'tests/db/approved-protection.db.test.ts';
const W0_09B = 'tests/db/approved-protection-approval.db.test.ts';
const W0_09C = 'tests/db/approved-protection-writers.db.test.ts';
const W1_06 = 'tests/db/bulk-delete.db.test.ts';
const MATRIX: Record<string, string> = {
  'services/suggestions/crud.service.ts#approveTranslationSuggestion': W0_09B,
  'services/suggestions/crud.service.ts#completeProcessingAiSuggestion': W0_09C,
  'services/suggestions/crud.service.ts#createProcessingAiSuggestion': W0_09C,
  'services/suggestions/crud.service.ts#createTranslationSuggestion': W0_09C,
  'services/suggestions/crud.service.ts#deleteTranslationHistory': W0_09C,
  'services/suggestions/crud.service.ts#deleteTranslationSuggestion': W0_09C,
  'services/suggestions/crud.service.ts#failProcessingAiSuggestion': W0_09C,
  'services/suggestions/crud.service.ts#updateTranslationSuggestion': W0_09C,
  'services/suggestions/scores.service.ts#clearWorkspaceEvaluationScores': W0_09C,
  'services/suggestions/scores.service.ts#clearWorkspaceOptionEvaluationScore': W0_09C,
  'services/suggestions/scores.service.ts#finalizeWorkspaceOptionEvaluations': W0_09C,
  'services/suggestions/scores.service.ts#recordWorkspaceOptionEvaluationScore': W0_09C,
  'services/translation.service.ts#applyBatchGeneratedSuggestion': W0_09A,
  'services/translation.service.ts#applyCandidateEvaluationResult': W0_09A,
  'services/translation.service.ts#applyGeneratedFallbackResult': W0_09A,
  'services/translation.service.ts#markBatchTranslationFailure': W0_09A,
  'services/translation.service.ts#markCandidateEvaluationFailure': W0_09A,
  'services/translation.service.ts#upsertIngestedTranslation': W0_09A,
  'services/translation.service.ts#upsertProjectSourceProjection': W0_09A,
  'services/workspace/bulk-mutations.service.ts#bulkApproveTranslations': W0_09B,
  'services/workspace/bulk-mutations.service.ts#bulkDeleteTranslations': W1_06,
  'services/workspace/bulk-mutations.service.ts#bulkDeleteWorkspaceStringsByFilter': W1_06,
  'services/workspace/bulk-mutations.service.ts#bulkUnapproveTranslations': W0_09B,
  'services/workspace/bulk-mutations.service.ts#revertBulkApproval': W0_09B,
  'services/workspace/migrate-imports.service.ts#migrateImports': W0_09B,
  'services/workspace/mutations.service.ts#approveWorkspaceString': W0_09B,
  'services/workspace/mutations.service.ts#autosaveWorkspaceString': W0_09C,
  'services/workspace/mutations.service.ts#deleteWorkspaceString': W0_09C,
  'services/workspace/mutations.service.ts#ensureWorkspaceTargetForRowId': W0_09C,
  'services/workspace/mutations.service.ts#unapproveWorkspaceString': W0_09B,
};

type Entry = { file: string; symbol: string; tables: string[]; reason: string; characterizedBy: string | null };
type Delegating = { file: string; symbol: string; calls: string[]; characterizedBy: string | null };
const LIST = JSON.parse(readSources(LIST_FILE)) as { writers: Entry[]; delegating: Delegating[] };
const ENTRIES = LIST.writers;
const DELEGATING = LIST.delegating;

// The outermost named function around a node (a nested `const run = async (tx) => ...` reports its parent), or
// '<module>' for top-level code.
function writerSymbol(node: ts.Node): string {
  let symbol = '<module>';
  for (let n: ts.Node | undefined = node.parent; n; n = n.parent) {
    if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.name) symbol = n.name.getText();
    else if ((ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && ts.isVariableDeclaration(n.parent)) {
      symbol = n.parent.name.getText();
    }
  }
  return symbol;
}

// `.insert(t)`, `.update(t)` or `.delete(t)` on a protected table, any receiver (`db.`, `tx.`, a chained builder),
// across line breaks. Returns `file#symbol` -> sorted tables.
function scanWriters(file: string, text: string): Map<string, string[]> {
  const found = new Map<string, Set<string>>();
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && ['insert', 'update', 'delete'].includes(node.expression.name.text)
      && node.arguments.length === 1 && ts.isIdentifier(node.arguments[0]) && TABLES.has(node.arguments[0].text)) {
      const key = `${file}#${writerSymbol(node)}`;
      found.set(key, (found.get(key) ?? new Set()).add(node.arguments[0].text));
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true));
  return new Map([...found].map(([key, tables]) => [key, [...tables].sort()]));
}

const scannedFiles = () => execFileSync('git', ['ls-files', '--', ...SCANNED_DIRS], { cwd: ROOT, encoding: 'utf8' })
  .split('\n')
  .filter((f) => /\.(ts|tsx|mts|cts|js|mjs|cjs)$/.test(f));

function scanRepo(): Map<string, string[]> {
  const all = new Map<string, string[]>();
  for (const file of scannedFiles()) {
    const text = readSources(file);
    if (/\.(insert|update|delete)\(/.test(text)) for (const [key, tables] of scanWriters(file, text)) all.set(key, tables);
  }
  return all;
}

// A module specifier as a repo path without extension; package imports give null.
function resolveModule(from: string, spec: string): string | null {
  if (spec.startsWith('@/')) return moduleStem(spec.slice(2));
  return spec.startsWith('.') ? moduleStem(path.posix.join(path.posix.dirname(from), spec)) : null;
}

// Every call to a plain or namespace-qualified name, as [`file#caller`, `module#callee`]. A name comes from a named
// import (renamed or not), a namespace import, `const { a } = await import(...)`, or else the file itself.
// shortcut: `export * from`, default imports (`import x from`, and the `x` of `import x, { y }`), `this.method()` calls,
// function values passed around or held in objects and `import('...').then((m) => m.fn())` are not followed, so a new
// caller written that way passes unlisted, and the first such caller adds the form to scanCalls. A caller that imports
// through a barrel (`export { a } from './b'`) is followed by scanReexports; a move wave updates only the moved entries' paths.
function scanCalls(file: string, text: string): Array<[string, string]> {
  const named = new Map<string, string>();
  const namespaces = new Map<string, string>();
  const calls: ts.CallExpression[] = [];
  const bind = (mod: string | null, local: string, imported: string) => mod && named.set(local, `${mod}#${imported}`);
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && node.importClause?.namedBindings) {
      const mod = resolveModule(file, node.moduleSpecifier.text);
      const bindings = node.importClause.namedBindings;
      if (ts.isNamespaceImport(bindings)) { if (mod) namespaces.set(bindings.name.text, mod); }
      else for (const el of bindings.elements) bind(mod, el.name.text, (el.propertyName ?? el.name).getText());
    } else if (ts.isVariableDeclaration(node) && ts.isObjectBindingPattern(node.name) && node.initializer
      && ts.isAwaitExpression(node.initializer) && ts.isCallExpression(node.initializer.expression)
      && node.initializer.expression.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [spec] = node.initializer.expression.arguments;
      const mod = spec && ts.isStringLiteral(spec) ? resolveModule(file, spec.text) : null;
      for (const el of node.name.elements) if (ts.isIdentifier(el.name)) bind(mod, el.name.text, (el.propertyName ?? el.name).getText());
    } else if (ts.isCallExpression(node)) calls.push(node);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true));
  const out: Array<[string, string]> = [];
  for (const call of calls) {
    const callee = call.expression;
    let target: string | undefined;
    if (ts.isIdentifier(callee)) target = named.get(callee.text) ?? `${moduleStem(file)}#${callee.text}`;
    else if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && namespaces.has(callee.expression.text)) {
      target = `${namespaces.get(callee.expression.text)}#${callee.name.text}`;
    }
    if (target) out.push([`${file}#${writerSymbol(call)}`, target]);
  }
  return out;
}

// `export { a as b } from './c'`, as `module#b` -> `c#a`.
function scanReexports(file: string, text: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const node of ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true).statements) {
    if (!ts.isExportDeclaration(node) || !node.moduleSpecifier || !ts.isStringLiteral(node.moduleSpecifier)) continue;
    const mod = resolveModule(file, node.moduleSpecifier.text);
    if (!mod || !node.exportClause || !ts.isNamedExports(node.exportClause)) continue;
    for (const el of node.exportClause.elements) out.push([`${moduleStem(file)}#${el.name.text}`, `${mod}#${(el.propertyName ?? el.name).text}`]);
  }
  return out;
}

// Functions that write the four tables only by calling a writer, directly or through another such function, mapped to
// the names they call. A caller that is itself a matrix or listed writer stays out: its own entry covers its outcome.
function findDelegating(calls: Array<[string, string]>, writerKeys: Set<string>, reexports: Array<[string, string]> = []): Map<string, string[]> {
  const barrels = new Map(reexports);
  const definedAt = (key: string): string => (barrels.has(key) ? definedAt(barrels.get(key)!) : key);
  const stemKey = (key: string) => `${moduleStem(key.split('#')[0])}#${key.split('#')[1]}`;
  const targets = new Set([...writerKeys].map(stemKey));
  const found = new Map<string, Set<string>>();
  for (let grew = true; grew;) {
    grew = false;
    for (const [caller, imported] of calls) {
      const callee = definedAt(imported);
      if (!targets.has(callee) || writerKeys.has(caller) || stemKey(caller) === callee) continue;
      const names = found.get(caller) ?? new Set<string>();
      if (names.has(callee.split('#')[1])) continue;
      found.set(caller, names.add(callee.split('#')[1]));
      targets.add(stemKey(caller));
      grew = true;
    }
  }
  return new Map([...found].map(([key, names]) => [key, [...names].sort()]));
}

const keyOf = (entry: { file: string; symbol: string }) => `${entry.file}#${entry.symbol}`;

test('the scanner finds every writer form and names its outermost function', () => {
  const sample = [
    'await db.insert(translations).values(row);',
    'export async function a() { await tx.update(translationVersions).set({}); }',
    'export const b = async () => { await db',
    '  .delete(',
    '    translationSuggestions',
    '  ); };',
    'async function c() { const run = async (tx) => tx.insert(semanticTranslationMemory).values(x); return run(db); }',
    'function d() { db.insert(projects).values(x); history.delete(translations.id); }',
  ].join('\n');
  assert.deepEqual(Object.fromEntries(scanWriters('x.ts', sample)), {
    'x.ts#<module>': ['translations'],
    'x.ts#a': ['translationVersions'],
    'x.ts#b': ['translationSuggestions'],
    'x.ts#c': ['semanticTranslationMemory'],
  });
});

test('every writer of the four tables is in the matrix or in untouched-writers.json', () => {
  const listed = new Map(ENTRIES.map((entry) => [keyOf(entry), entry]));
  assert.deepEqual(Object.keys(MATRIX).filter((key) => listed.has(key)), [], 'a matrix writer is not also untouched');
  const scanned = scanRepo();
  const missing = [...scanned.keys()].filter((key) => !Object.hasOwn(MATRIX, key) && !listed.has(key));
  assert.deepEqual(missing, [], `characterize these writers or list them in ${LIST_FILE} with a reason`);
  const stale = [...Object.keys(MATRIX), ...listed.keys()].filter((key) => !scanned.has(key));
  assert.deepEqual(stale, [], 'these entries name no writer any more: update the path or symbol, or drop them');
  for (const [key, entry] of listed) assert.deepEqual(entry.tables, scanned.get(key), `${key} tables`);
});

test('the call scanner resolves imports and follows delegation through other functions', () => {
  const files: Record<string, string> = {
    'services/w.ts': 'export async function write() {}\nexport async function viaSameFile() { await write(); }',
    'services/a.ts': "import { write as w } from './w';\nexport async function renamed() { await w(); }",
    'app/api/x/route.ts': "import * as svc from '@/services/w';\nexport async function POST() { return svc.write(); }",
    'scripts/y.ts': "async function main() { const { renamed } = await import('../services/a'); await renamed(); }\nmain();",
    'services/barrel.ts': "export { write, viaSameFile as via } from './w';\nexport { unrelated } from '@/lib/z';",
    'workers/b.ts': "import { via } from '@/services/barrel';\nexport async function viaBarrel() { await via(); }",
    'lib/z.ts': "import { other } from '@/services/w';\nexport function write() {}\nexport const unrelated = () => { other(); write(); };",
  };
  const calls = Object.entries(files).flatMap(([file, text]) => scanCalls(file, text));
  const reexports = Object.entries(files).flatMap(([file, text]) => scanReexports(file, text));
  assert.deepEqual(Object.fromEntries(findDelegating(calls, new Set(['services/w.ts#write']), reexports)), {
    'services/w.ts#viaSameFile': ['write'],
    'services/a.ts#renamed': ['write'],
    'app/api/x/route.ts#POST': ['write'],
    'scripts/y.ts#main': ['renamed'],
    'scripts/y.ts#<module>': ['main'],
    'workers/b.ts#viaBarrel': ['viaSameFile'],
  });
  // A caller that is a writer itself is not delegating.
  assert.deepEqual([...findDelegating(calls, new Set(['services/w.ts#write', 'services/a.ts#renamed'])).keys()].sort(), [
    'app/api/x/route.ts#POST', 'scripts/y.ts#<module>', 'scripts/y.ts#main', 'services/w.ts#viaSameFile',
  ]);
});

test('every function that writes only through a writer is in the delegating list', () => {
  const writerKeys = new Set([...Object.keys(MATRIX), ...ENTRIES.map(keyOf)]);
  // Test scripts call writers on purpose; listing them would block edits to the tests themselves.
  const files = scannedFiles().filter((file) => !file.startsWith('scripts/test-'));
  const reexports = files.flatMap((file) => scanReexports(file, readSources(file)));
  const found = findDelegating(files.flatMap((file) => scanCalls(file, readSources(file))), writerKeys, reexports);
  const listed = new Map(DELEGATING.map((entry) => [keyOf(entry), entry]));
  const missing = [...found.keys()].filter((key) => !listed.has(key)).sort();
  assert.deepEqual(missing, [], `list these delegating writers under "delegating" in ${LIST_FILE}`);
  const stale = [...listed.keys()].filter((key) => !found.has(key));
  assert.deepEqual(stale, [], 'these delegating entries call no writer any more: update or drop them');
  for (const [key, entry] of listed) assert.deepEqual(entry.calls, found.get(key), `${key} calls`);
});

test('every list entry is sorted, has its fields and a characterizedBy that is null or an existing test naming its module', () => {
  assert.deepEqual(Object.keys(LIST).sort(), ['delegating', 'writers']);
  assert.equal(listEntries(LIST).length, ENTRIES.length + DELEGATING.length);
  // A merge base from before W3-11 holds the bare writers array.
  assert.deepEqual(listEntries(ENTRIES), ENTRIES);
  for (const [list, fields] of [[ENTRIES, ['characterizedBy', 'file', 'reason', 'symbol', 'tables']], [DELEGATING, ['calls', 'characterizedBy', 'file', 'symbol']]] as const) {
    const keys = list.map(keyOf);
    assert.deepEqual(keys, [...keys].sort(), 'entries sorted by file#symbol');
    assert.equal(new Set(keys).size, keys.length, 'no duplicate entries');
    for (const entry of list) assert.deepEqual(Object.keys(entry).sort(), fields, keyOf(entry));
  }
  for (const entry of [...ENTRIES, ...DELEGATING]) {
    if ('reason' in entry) assert.ok(entry.reason.trim().length > 20, `${keyOf(entry)} needs a reason`);
    if (entry.characterizedBy !== null) {
      assert.ok(/\.test\.ts$/.test(entry.characterizedBy), `${keyOf(entry)} characterizedBy is a test file`);
      const text = readSources(entry.characterizedBy);
      assert.ok(text.includes(moduleStem(entry.file)), `${entry.characterizedBy} does not name ${moduleStem(entry.file)}`);
    }
  }
});

test('every matrix test exists and names its writers', () => {
  for (const [key, testFile] of Object.entries(MATRIX)) {
    // shortcut: W1-06 adds tests/db/bulk-delete.db.test.ts in its own PR; this check applies once that file exists.
    if (testFile === W1_06 && !execFileSync('git', ['ls-files', '--', W1_06], { cwd: ROOT, encoding: 'utf8' }).trim()) continue;
    const symbol = key.split('#')[1];
    assert.ok(readSources(testFile).includes(symbol), `${testFile} does not name ${symbol}`);
  }
});

test('check-untouched-writers blocks added lines in a listed file until a merged test characterizes it', () => {
  const numstat = parseNumstat('3\t0\tservices/project.service.ts\n0\t5\tapp/api/debug/seed/route.ts\n-\t-\tpublic/x.png\n4\t1\tlib/env.ts\n');
  assert.deepEqual(numstat, { 'services/project.service.ts': 3, 'app/api/debug/seed/route.ts': 0, 'public/x.png': 0, 'lib/env.ts': 4 });
  const entry = (file: string, characterizedBy: string | null): Entry => ({ file, symbol: 's', tables: ['translations'], reason: 'r', characterizedBy });
  const atBase: Record<string, string> = {
    'tests/db/old.db.test.ts': "import { deleteProjectCascade } from '@/services/project.service';",
    'tests/mcp-route-shapes.test.ts': "import { scratchDatabaseRefusal } from '../scripts/ops/seed-scratch-project';",
  };
  const read = (p: string) => atBase[p] ?? null;
  // An added line in a listed file without a characterization fails.
  assert.equal(findViolations([entry('services/project.service.ts', null)], numstat, read).length, 1);
  // A deletion-only change (dead-code waves) and an unlisted file pass.
  assert.deepEqual(findViolations([entry('app/api/debug/seed/route.ts', null)], numstat, read), []);
  assert.deepEqual(findViolations([entry('services/dlc-context.service.ts', null)], numstat, read), []);
  // characterizedBy passes only when the test exists at the merge base, not when the same PR adds it.
  assert.deepEqual(findViolations([entry('services/project.service.ts', 'tests/db/old.db.test.ts')], numstat, read), []);
  const [late] = findViolations([entry('services/project.service.ts', 'tests/db/new.db.test.ts')], numstat, read);
  assert.ok(late.includes('does not exist at the merge base'), late);
  // An old test that does not import the writer's module does not characterize it.
  const [unrelated] = findViolations([entry('services/project.service.ts', 'tests/mcp-route-shapes.test.ts')], numstat, read);
  assert.ok(unrelated.includes('does not name services/project.service'), unrelated);
});

test('check-untouched-writers reads the list at the merge base, so the PR cannot unblock a file by editing it', () => {
  const numstat = { 'services/project.service.ts': 3 };
  const read = (p: string) => (p === 'tests/db/old.db.test.ts' ? "from '@/services/project.service'" : null);
  const base: Entry = { file: 'services/project.service.ts', symbol: 'deleteProjectCascade', tables: ['translations'], reason: 'r', characterizedBy: null };
  // The head points characterizedBy at an old test: the base value (null) still applies.
  const edited = effectiveEntries([base], [{ ...base, characterizedBy: 'tests/db/old.db.test.ts' }]);
  assert.equal(findViolations(edited, numstat, read).length, 1);
  // The head drops the entry (for example, moves it into MATRIX): the base entry still applies.
  assert.equal(findViolations(effectiveEntries([base], []), numstat, read).length, 1);
  // An entry the PR adds applies with its head value; with no list at the base, the head list applies.
  const added: Entry = { ...base, symbol: 'newWriter' };
  assert.equal(effectiveEntries([base], [base, added]).length, 2);
  assert.deepEqual(effectiveEntries(null, [added]), [added]);
  // A characterized writer moved to a new file keeps its test, which names the old module; an uncharacterized one, or
  // a new writer that reuses the symbol while the old entry stays, gets no such pass.
  const done: Entry = { ...base, characterizedBy: 'tests/db/old.db.test.ts' };
  const moved: Entry = { ...done, file: 'services/project/delete.service.ts' };
  const movedNumstat = { 'services/project/delete.service.ts': 40 };
  assert.deepEqual(findViolations(effectiveEntries([done], [moved]), movedNumstat, read), []);
  assert.equal(findViolations(effectiveEntries([base], [moved]), movedNumstat, read).length, 1);
  assert.equal(findViolations(effectiveEntries([done], [done, moved]), movedNumstat, read).length, 1);
  // A characterization merged earlier (the base value is set) passes.
  assert.deepEqual(findViolations(effectiveEntries([{ ...base, characterizedBy: 'tests/db/old.db.test.ts' }], [base]), numstat, read), []);
});
