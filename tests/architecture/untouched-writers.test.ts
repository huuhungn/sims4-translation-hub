// SPEC constraint 2: every drizzle writer of the four protected tables is either characterized by the protection
// matrix (W0-09a-c, W1-06) or listed with a reason in tests/architecture/untouched-writers.json. A new writer anywhere
// fails here until it is characterized or listed; scripts/check-untouched-writers.mjs blocks edits to listed files.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { effectiveEntries, findViolations, LIST_FILE, moduleStem, parseNumstat } from '../../scripts/check-untouched-writers.mjs';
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
  'app/api/workspace/migrate-imports/route.ts#POST': W0_09B,
  'services/translation-suggestions.service.ts#approveTranslationSuggestion': W0_09B,
  'services/translation-suggestions.service.ts#clearWorkspaceEvaluationScores': W0_09C,
  'services/translation-suggestions.service.ts#clearWorkspaceOptionEvaluationScore': W0_09C,
  'services/translation-suggestions.service.ts#completeProcessingAiSuggestion': W0_09C,
  'services/translation-suggestions.service.ts#createProcessingAiSuggestion': W0_09C,
  'services/translation-suggestions.service.ts#createTranslationSuggestion': W0_09C,
  'services/translation-suggestions.service.ts#deleteTranslationHistory': W0_09C,
  'services/translation-suggestions.service.ts#deleteTranslationSuggestion': W0_09C,
  'services/translation-suggestions.service.ts#failProcessingAiSuggestion': W0_09C,
  'services/translation-suggestions.service.ts#finalizeWorkspaceOptionEvaluations': W0_09C,
  'services/translation-suggestions.service.ts#recordWorkspaceOptionEvaluationScore': W0_09C,
  'services/translation-suggestions.service.ts#updateTranslationSuggestion': W0_09C,
  'services/translation.service.ts#applyBatchGeneratedSuggestion': W0_09A,
  'services/translation.service.ts#applyCandidateEvaluationResult': W0_09A,
  'services/translation.service.ts#applyGeneratedFallbackResult': W0_09A,
  'services/translation.service.ts#markBatchTranslationFailure': W0_09A,
  'services/translation.service.ts#markCandidateEvaluationFailure': W0_09A,
  'services/translation.service.ts#upsertIngestedTranslation': W0_09A,
  'services/translation.service.ts#upsertProjectSourceProjection': W0_09A,
  'services/workspace.service.ts#approveWorkspaceString': W0_09B,
  'services/workspace.service.ts#autosaveWorkspaceString': W0_09C,
  'services/workspace.service.ts#bulkApproveTranslations': W0_09B,
  'services/workspace.service.ts#bulkDeleteTranslations': W1_06,
  'services/workspace.service.ts#bulkDeleteWorkspaceStringsByFilter': W1_06,
  'services/workspace.service.ts#bulkUnapproveTranslations': W0_09B,
  'services/workspace.service.ts#deleteWorkspaceString': W0_09C,
  'services/workspace.service.ts#ensureWorkspaceTargetForRowId': W0_09C,
  'services/workspace.service.ts#revertBulkApproval': W0_09B,
  'services/workspace.service.ts#unapproveWorkspaceString': W0_09B,
};

type Entry = { file: string; symbol: string; tables: string[]; reason: string; characterizedBy: string | null };
const ENTRIES = JSON.parse(readSources(LIST_FILE)) as Entry[];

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

function scanRepo(): Map<string, string[]> {
  const files = execFileSync('git', ['ls-files', '--', ...SCANNED_DIRS], { cwd: ROOT, encoding: 'utf8' })
    .split('\n')
    .filter((f) => /\.(ts|tsx|mts|cts|js|mjs|cjs)$/.test(f));
  const all = new Map<string, string[]>();
  for (const file of files) {
    const text = readSources(file);
    if (/\.(insert|update|delete)\(/.test(text)) for (const [key, tables] of scanWriters(file, text)) all.set(key, tables);
  }
  return all;
}

const keyOf = (entry: Entry) => `${entry.file}#${entry.symbol}`;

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

test('every untouched entry has a reason and a characterizedBy that is null or an existing test naming its module', () => {
  const keys = ENTRIES.map(keyOf);
  assert.deepEqual(keys, [...keys].sort(), 'entries sorted by file#symbol');
  assert.equal(new Set(keys).size, keys.length, 'no duplicate entries');
  for (const entry of ENTRIES) {
    assert.deepEqual(Object.keys(entry).sort(), ['characterizedBy', 'file', 'reason', 'symbol', 'tables'], keyOf(entry));
    assert.ok(entry.reason.trim().length > 20, `${keyOf(entry)} needs a reason`);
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
  // A characterization merged earlier (the base value is set) passes.
  assert.deepEqual(findViolations(effectiveEntries([{ ...base, characterizedBy: 'tests/db/old.db.test.ts' }], [base]), numstat, read), []);
});
