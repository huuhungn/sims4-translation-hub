// Migration journal check (db H1, H2). drizzle-orm's pg migrator applies a journal entry only when its `when`
// (folderMillis) is greater than the newest applied `created_at`, so an entry whose `when` is not above every earlier
// entry's `when` is skipped forever on a database that already ran the earlier ones. A `.sql` file without a journal
// entry never runs; a journal entry without its `.sql` file aborts the migrator.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

type JournalEntry = { idx: number; tag: string; when: number };

// Known problems on main (docs/refactor/audit/database.md H1, H2). Nothing may be added here; W4-01 removes the orphan.
const KNOWN_BACKWARD = [
  '0014_motionless_vance_astro',
  '0016_colorful_roxanne_simpson',
  '0024_rare_korvac',
  '0025_pink_hex',
  '0026_lowly_venus',
];
const KNOWN_ORPHAN_SQL = ['0012_rename_freepack.sql'];

function findJournalProblems(entries: JournalEntry[], sqlFiles: string[]) {
  const backward: string[] = [];
  let maxWhen = -Infinity;
  for (const entry of entries) {
    if (entry.when <= maxWhen) backward.push(entry.tag);
    maxWhen = Math.max(maxWhen, entry.when);
  }
  const tags = new Set(entries.map((entry) => entry.tag));
  const files = new Set(sqlFiles);
  return {
    backward,
    orphanSql: sqlFiles.filter((file) => !tags.has(file.replace(/\.sql$/, ''))),
    missingSql: entries.map((entry) => entry.tag).filter((tag) => !files.has(`${tag}.sql`)),
  };
}

function checkAgainstAllowList(problems: ReturnType<typeof findJournalProblems>) {
  // Exact equality: a new problem fails, and a fixed one must leave the allow-list in the same PR.
  assert.deepEqual(problems.backward, KNOWN_BACKWARD, 'backward journal `when` entries changed');
  assert.deepEqual(problems.orphanSql, KNOWN_ORPHAN_SQL, '.sql files without a journal entry changed');
  assert.deepEqual(problems.missingSql, [], 'journal entries without a .sql file');
}

const journal = JSON.parse(readFileSync('db/migrations/meta/_journal.json', 'utf8')) as { entries: JournalEntry[] };
const sqlFiles = readdirSync('db/migrations').filter((name) => name.endsWith('.sql')).sort();

test('the journal on disk has only the known problems', () => {
  assert.deepEqual(
    journal.entries.map((entry) => entry.idx),
    journal.entries.map((_, index) => index),
    'journal idx values are not 0..n-1 in order',
  );
  checkAgainstAllowList(findJournalProblems(journal.entries, sqlFiles));
});

test('a new backward entry fails', () => {
  const last = journal.entries.at(-1)!;
  const entries = [...journal.entries, { idx: last.idx + 1, tag: '9999_new', when: last.when - 1 }];
  assert.throws(() => checkAgainstAllowList(findJournalProblems(entries, [...sqlFiles, '9999_new.sql'])), /backward/);
});

test('an entry equal to the newest `when` counts as backward', () => {
  const last = journal.entries.at(-1)!;
  const entries = [...journal.entries, { idx: last.idx + 1, tag: '9999_new', when: last.when }];
  assert.deepEqual(findJournalProblems(entries, [...sqlFiles, '9999_new.sql']).backward.at(-1), '9999_new');
});

test('a forward entry with its file passes', () => {
  const last = journal.entries.at(-1)!;
  const entries = [...journal.entries, { idx: last.idx + 1, tag: '9999_new', when: last.when + 1 }];
  checkAgainstAllowList(findJournalProblems(entries, [...sqlFiles, '9999_new.sql']));
});

test('a new orphan .sql file fails', () => {
  assert.throws(
    () => checkAgainstAllowList(findJournalProblems(journal.entries, [...sqlFiles, '9999_orphan.sql'])),
    /without a journal entry/,
  );
});

test('a journal entry without its .sql file fails', () => {
  const missing = sqlFiles.filter((file) => file !== '0036_game_string_contexts.sql');
  assert.throws(() => checkAgainstAllowList(findJournalProblems(journal.entries, missing)), /without a \.sql file/);
});

test('a fixed known problem must leave the allow-list', () => {
  const withoutOrphan = sqlFiles.filter((file) => !KNOWN_ORPHAN_SQL.includes(file));
  assert.throws(() => checkAgainstAllowList(findJournalProblems(journal.entries, withoutOrphan)), /journal entry/);
});
