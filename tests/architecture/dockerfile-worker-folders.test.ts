// The worker runs from TS source (`tsx run-worker.ts`) and the Dockerfile runner stage copies only listed top-level
// folders, so every top-level folder or root file that `run-worker.ts` reaches through its imports needs a
// `COPY --from=builder ... /app/<name> ./<name>` line there, or the worker image fails to resolve it at start (W5-00).
import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { readSources } from '../_lib/module-source';

const ROOT = path.join(__dirname, '..', '..');
const ENTRY = 'run-worker.ts';
const SUFFIXES = ['', '.ts', '.tsx', '.mts', '.js', '.mjs', '/index.ts', '/index.tsx'];

// Repo-relative path of a relative or `@/` specifier; null for a package.
function resolveLocal(from: string, specifier: string): string | null {
  let base: string;
  if (specifier.startsWith('@/')) base = specifier.slice(2);
  else if (specifier.startsWith('.')) base = path.posix.join(path.posix.dirname(from), specifier);
  else return null;
  for (const suffix of SUFFIXES) {
    const abs = path.join(ROOT, base + suffix);
    if (existsSync(abs) && statSync(abs).isFile()) return base + suffix;
  }
  throw new Error(`${from}: cannot resolve ${specifier}`);
}

// Import and re-export specifiers that exist at runtime (`import type` / `export type` excluded), plus string-literal
// `import()` calls: `run-worker.ts` loads every worker that way.
function runtimeSpecifiers(file: string, text: string): string[] {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, kind);
  const specifiers: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly && ts.isStringLiteral(node.moduleSpecifier)) {
      specifiers.push(node.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      specifiers.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [arg] = node.arguments;
      if (arg && ts.isStringLiteralLike(arg)) specifiers.push(arg.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return specifiers;
}

function reachedTopLevelNames(entry: string): Set<string> {
  const seen = new Set<string>([entry]);
  const queue = [entry];
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    if (!/\.(ts|tsx|mts|js|mjs)$/.test(file)) continue; // JSON and other data files import nothing
    for (const specifier of runtimeSpecifiers(file, readSources(file))) {
      const target = resolveLocal(file, specifier);
      if (target && !seen.has(target)) {
        seen.add(target);
        queue.push(target);
      }
    }
  }
  return new Set([...seen].map((file) => file.split('/')[0]));
}

function runnerStageCopies(dockerfile: string): Set<string> {
  const runner = dockerfile.split(/^FROM\s.*\sAS runner\s*$/m)[1] ?? '';
  return new Set([...runner.matchAll(/^COPY --from=builder\s.*\s\/app\/([^\s/]+)\s+\.\/\1\s*$/gm)].map((m) => m[1]));
}

test('the Dockerfile runner stage copies every top-level folder run-worker.ts reaches', () => {
  const reached = reachedTopLevelNames(ENTRY);
  assert.ok(reached.has('lib') && reached.has('workers'), 'the import walk found the worker sources');
  const copied = runnerStageCopies(readSources('Dockerfile'));
  assert.deepEqual([...reached].filter((name) => !copied.has(name)).sort(), []);
});
