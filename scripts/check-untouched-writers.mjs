// SPEC constraint 2: a PR may not add lines to a file listed in tests/architecture/untouched-writers.json while any
// of its entries has `characterizedBy: null`. A set `characterizedBy` must name a test that already exists at the
// merge base and names the writer's module, so a characterization merges in an earlier PR than the edit (SPEC
// constraint 7). The list itself is read at the merge base, so a PR cannot unblock a file by editing the list.
// Deleting lines passes (accepted risk, see the W0-09d roadmap correction).
// Usage: node scripts/check-untouched-writers.mjs [--base <rev>]   (default base: git merge-base origin/main HEAD)
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const LIST_FILE = 'tests/architecture/untouched-writers.json';

// The list file holds { writers, delegating } (W3-11); before W3-11 it was a bare array of writers, as an older merge
// base still has it. Both kinds of entry block added lines the same way.
export const listEntries = (json) => (Array.isArray(json) ? json : [...json.writers, ...json.delegating]);

// `git diff --numstat --no-renames` lines -> { file: added lines }. Binary files ('-') count as 0.
export function parseNumstat(text) {
  const added = {};
  for (const line of text.split('\n')) {
    const [add, , file] = line.split('\t');
    if (file) added[file] = (added[file] ?? 0) + (Number(add) || 0);
  }
  return added;
}

// The import path a test uses for a writer's module: the file path without its extension.
export const moduleStem = (file) => file.replace(/\.[cm]?[jt]sx?$/, '');

// The entries in force: every base entry with its base value (also when the PR drops or edits it), plus entries
// the PR adds. An added entry that replaces a characterized base entry of the same symbol is a move: its test names
// the module it moved from (`movedFrom`). baseEntries is null when the list does not exist at the base yet.
export function effectiveEntries(baseEntries, headEntries) {
  if (!baseEntries) return headEntries;
  const key = (entry) => `${entry.file}#${entry.symbol}`;
  const atBase = new Set(baseEntries.map(key));
  const atHead = new Set(headEntries.map(key));
  const added = headEntries.filter((entry) => !atBase.has(key(entry))).map((entry) => {
    const from = baseEntries.find((base) => base.symbol === entry.symbol && base.characterizedBy !== null
      && base.characterizedBy === entry.characterizedBy && !atHead.has(key(base)));
    return from ? { ...entry, movedFrom: from.file } : entry;
  });
  return [...baseEntries, ...added];
}

// entries: effectiveEntries output; added: parseNumstat output; readAtBase(path): the file text at the base or null.
export function findViolations(entries, added, readAtBase) {
  const violations = [];
  for (const entry of entries) {
    if (!added[entry.file]) continue;
    const where = `${entry.file} (${entry.symbol})`;
    if (entry.characterizedBy === null) {
      violations.push(`${where}: +${added[entry.file]} lines, but the writer has no characterization test`);
      continue;
    }
    const text = readAtBase(entry.characterizedBy);
    const named = moduleStem(entry.movedFrom ?? entry.file);
    if (text === null) {
      violations.push(`${where}: characterizedBy ${entry.characterizedBy} does not exist at the merge base; merge it in an earlier PR`);
    } else if (!text.includes(named)) {
      violations.push(`${where}: characterizedBy ${entry.characterizedBy} does not name ${named} at the merge base`);
    }
  }
  return violations;
}

function main() {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const baseArg = process.argv.indexOf('--base');
  const base = git('rev-parse', baseArg > -1 ? process.argv[baseArg + 1] : git('merge-base', 'origin/main', 'HEAD'));
  const added = parseNumstat(git('diff', '--numstat', '--no-renames', base, 'HEAD'));
  const readAtBase = (file) => {
    try {
      return execFileSync('git', ['show', `${base}:${file}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      return null;
    }
  };
  const baseList = readAtBase(LIST_FILE);
  const headEntries = existsSync(LIST_FILE) ? listEntries(JSON.parse(readFileSync(LIST_FILE, 'utf8'))) : [];
  const entries = effectiveEntries(baseList === null ? null : listEntries(JSON.parse(baseList)), headEntries);
  const violations = findViolations(entries, added, readAtBase);
  if (violations.length > 0) {
    console.error(`check-untouched-writers: base ${base.slice(0, 12)}\n${violations.map((v) => `  ${v}`).join('\n')}`);
    console.error(`Add a DB characterization test in an earlier PR and set characterizedBy in ${LIST_FILE}.`);
    process.exit(1);
  }
  console.log(`check-untouched-writers: ok (base ${base.slice(0, 12)}, ${entries.length} listed writers)`);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) main();
