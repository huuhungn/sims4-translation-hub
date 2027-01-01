import assert from 'node:assert/strict';
import test from 'node:test';
import { saveTextChanges } from '../app/workspace/_lib/save-text-changes';
import { previewReplace } from '../lib/workspace-replace-preview';
import { replaceWorkspaceText } from '../lib/workspace-text-utils';

const regex = (text: string, findWhat: string, replaceWith: string, extra = {}) =>
  replaceWorkspaceText({ text, findWhat, replaceWith, regex: true, ...extra }).text;

test('a pattern fills its groups the way String.replace does', () => {
  const samples: [text: string, pattern: string, template: string][] = [
    ['10 Simoleon', '(\\d+) (Simoleon)', '$2 $1'],
    ['10 Simoleon', '\\d+', '[$&] $$1 $1'],
    ['10 Simoleon', '(\\d)(\\d)', '$12 $2 $3 $01'],
    ['10 Simoleon', '(?<so>\\d+)', '$<so>k $<none>.'],
    ['ab', '(x)?b', '<$1>'],
    ['abc', '$', '!'],
  ];
  for (const [text, pattern, template] of samples) {
    assert.equal(regex(text, pattern, template), text.replace(new RegExp(pattern, 'giu'), template), `${pattern} -> ${template}`);
  }
  assert.equal(replaceWorkspaceText({ text: 'a.c abc', findWhat: 'a.c', replaceWith: '$&' }).text, '$& abc', 'plain text stays plain');
});

test('word patterns know Vietnamese letters', () => {
  assert.equal(regex('cá c các', '\\bc\\b', 'X'), 'cá X các');
  assert.equal(regex('đỡ đần', '\\w+', 'X'), 'X X');
  assert.equal(regex('đỡ - đần', '[\\w-]+', 'X'), 'X X X');
  assert.equal(regex('đỡ, đần', '\\W+', '_'), 'đỡ_đần');
  assert.equal(regex('\\b', '\\\\b', 'X'), 'X', 'an escaped backslash before b is no word edge');
  assert.throws(() => regex('a', '[\\W]', ''), SyntaxError);
  assert.throws(() => regex('a', '(', ''), SyntaxError);
  assert.throws(() => regex('a', '{0.SimFirstName}', ''), SyntaxError);
});

test('a pattern keeps its case rule and leaves protected syntax alone', () => {
  assert.equal(regex('Sim sim', 'sim', 'X'), 'X X');
  assert.equal(regex('Sim sim', 'sim', 'X', { matchCase: true }), 'Sim X');
  const text = '{0.SimFirstName} có 5 <b>bạn</b>';
  assert.equal(regex(text, '[a-z0]', '_'), '{0.SimFirstName} _ó 5 <b>_ạ_</b>');
  assert.equal(regex(text, '.+', 'X'), text, 'a match that touches protected syntax is skipped');
  assert.equal(regex(text, '.+', 'X', { includeProtectedSyntax: true }), 'X');
});

const item = (id: string, currentSourceText: string, vietnameseText: string) => ({ id, entryKey: `0x${id}`, currentSourceText, vietnameseText });

test('the preview lists each changed row as the hub will store it, and names new lint findings', () => {
  const preview = previewReplace(
    [
      item('1', 'Buy a boat', 'Mua một chiếc thuyền'),
      item('2', 'Hello {0.SimFirstName}', 'Chào {0.SimFirstName}'),
      item('3', 'One', 'một'),
      item('4', 'Same', 'Giống'),
      item('5', 'A boat', 'Thuyền một'),
    ],
    { findWhat: 'một|\\{0\\.SimFirstName\\}', replaceWith: '', regex: true, includeProtectedSyntax: true }
  );
  assert.deepEqual(preview.rows.map(({ id, label, after }) => [id, label, after]), [
    ['1', '0x1', 'Mua  chiếc thuyền'],
    ['2', '0x2', 'Chào'],
    ['5', '0x5', 'Thuyền'],
  ]);
  assert.equal(preview.rows.every((row) => row.newIssues.length > 0), false);
  assert.ok(preview.rows[0].newIssues.length > 0, 'a double space');
  assert.ok(preview.rows[1].newIssues.length > 0, 'a lost placeholder');
  assert.deepEqual([preview.matches, preview.blankRows, preview.skippedProtected], [3, 1, 0]);
});

const change = (id: string) => ({ id, previous: `old ${id}`, next: `new ${id}` });

test('saving keeps what the server stored, counts conflicts and stops at a failure', async () => {
  const progress: number[] = [];
  const done = await saveTextChanges(['a', 'b', 'c'].map(change), (saved) => progress.push(saved), async (id, { next }) =>
    id === 'b' ? null : `${next}!`
  );
  assert.deepEqual(done.saved.map(({ id, next }) => `${id}:${next}`).sort(), ['a:new a!', 'c:new c!']);
  assert.deepEqual([done.conflicts, done.left.length, done.error, progress.at(-1)], [1, 0, null, 2]);

  const ids = Array.from({ length: 20 }, (_, index) => String(index));
  const tried: string[] = [];
  const failed = await saveTextChanges(ids.map(change), () => undefined, async (id, { next }) => {
    tried.push(id);
    if (id === '5') throw new Error('offline');
    return next;
  });
  assert.equal(failed.error, 'offline');
  assert.ok(tried.length < ids.length, 'the rest is not sent');
  assert.deepEqual([...failed.saved, ...failed.left].map(({ id }) => Number(id)).sort((a, b) => a - b), ids.map(Number), 'no row is lost');
});
