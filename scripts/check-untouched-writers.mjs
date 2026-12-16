// SPEC constraint 2: a PR may not add lines to a file listed in tests/architecture/untouched-writers.json while any
// of its entries has `characterizedBy: null`. A set `characterizedBy` must name a test that already exists at the
// merge base, so a characterization merges in an earlier PR than the edit (SPEC constraint 7). Deleting lines passes.
// Usage: node scripts/check-untouched-writers.mjs [--base <rev>]   (default base: git merge-base origin/main HEAD)
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const LIST_FILE = 'tests/architecture/untouched-writers.json';

// `git diff --numstat --no-renames` lines -> { file: added lines }. Binary files ('-') count as 0.
export function parseNumstat(text) {
  const added = {};
  for (const line of text.split('\n')) {
    const [add, , file] = line.split('\t');
    if (file) added[file] = (added[file] ?? 0) + (Number(add) || 0);
  }
  return added;
}

// entries: the JSON list; added: parseNumstat output; existsAtBase(path): whether the path exists at the base.
export function findViolations(entries, added, existsAtBase) {
  const violations = [];
  for (const entry of entries) {
    if (!added[entry.file]) continue;
    if (entry.characterizedBy === null) {
      violations.push(`${entry.file} (${entry.symbol}): +${added[entry.file]} lines, but the writer has no characterization test`);
    } else if (!existsAtBase(entry.characterizedBy)) {
      violations.push(`${entry.file} (${entry.symbol}): characterizedBy ${entry.characterizedBy} does not exist at the merge base; merge it in an earlier PR`);
    }
  }
  return violations;
}

function main() {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const baseArg = process.argv.indexOf('--base');
  const base = git('rev-parse', baseArg > -1 ? process.argv[baseArg + 1] : git('merge-base', 'origin/main', 'HEAD'));
  const added = parseNumstat(git('diff', '--numstat', '--no-renames', base, 'HEAD'));
  const entries = JSON.parse(readFileSync(LIST_FILE, 'utf8'));
  const existsAtBase = (file) => {
    try {
      execFileSync('git', ['cat-file', '-e', `${base}:${file}`], { stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  };
  const violations = findViolations(entries, added, existsAtBase);
  if (violations.length > 0) {
    console.error(`check-untouched-writers: base ${base.slice(0, 12)}\n${violations.map((v) => `  ${v}`).join('\n')}`);
    console.error(`Add a DB characterization test in an earlier PR and set characterizedBy in ${LIST_FILE}.`);
    process.exit(1);
  }
  console.log(`check-untouched-writers: ok (base ${base.slice(0, 12)}, ${entries.length} listed writers)`);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) main();
