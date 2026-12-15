// The visibility sort on real Postgres: the ORDER BY score SQL gives the same number as scoreStringVisibility on the
// shared fixtures, and the workspace list returns the rows in that order (default order untouched).
import assert from 'node:assert/strict';
import test from 'node:test';
import { sql } from 'drizzle-orm';
import { db } from '@/db';
import { gameStringContexts } from '@/db/schema';
import { listWorkspaceStrings } from '@/services/workspace.service';
import { buildVisibilityScoreSql } from '@/services/workspace-visibility';
import { VISIBILITY_FIXTURES } from '../workspace-visibility.fixtures';
import { registerTestDatabaseHooks } from './harness';
import { seedProject, seedProjectFile, seedTranslations } from './seed';

registerTestDatabaseHooks();

const hexKey = (n: number) => `0x${n.toString(16).toUpperCase().padStart(8, '0')}`;

test('ORDER BY score SQL equals scoreStringVisibility on every fixture', async () => {
  const mismatches: string[] = [];
  for (const [index, fixture] of VISIBILITY_FIXTURES.entries()) {
    const key = hexKey(index + 1);
    if (fixture.uses) {
      await db.insert(gameStringContexts).values({
        stringKey: key,
        contexts: fixture.uses.map((use) => ({ pack: 'BASE_GAME', kind: 'tuning', class: '', type: '', name: '', field: use.field })),
        gameVersion: 'test',
      });
    }
    const rows = await db.execute<{ score: number }>(sql`
      select ${buildVisibilityScoreSql({ scope: sql`v.scope`, text: sql`v.text`, contexts: sql`g.contexts` })} as score
      from (values (${fixture.scope}::text, ${fixture.text}::text, ${key}::text)) as v(scope, text, key)
      left join game_string_contexts g on g.string_key = v.key
    `);
    if (Number(rows[0].score) !== fixture.score) mismatches.push(`${fixture.name}: sql ${rows[0].score}, expected ${fixture.score}`);
  }
  assert.deepEqual(mismatches, []);
});

test('the workspace list sorts by visibility, pages by offset and keeps the default order otherwise', async () => {
  const project = await seedProject();
  const file = await seedProjectFile(project.id);
  await seedTranslations(
    [
      { englishText: 'A long note nobody reads.', instanceId: hexKey(1) }, // no game use
      { englishText: 'Ask About Career', instanceId: hexKey(2) }, // a name
      { englishText: 'Foo_EP03_Bar_01', instanceId: hexKey(3) }, // internal name
      { englishText: 'You are pregnant!', instanceId: hexKey(4) }, // notification text
    ].map((row) => ({ projectId: project.id, fileId: file.id, status: 'approved' as const, ...row })),
  );
  const fieldByKey = new Map([
    [hexKey(2), 'display_name'],
    [hexKey(3), 'buff_name'],
    [hexKey(4), 'notification/text'],
  ]);
  for (const [stringKey, field] of fieldByKey) {
    await db.insert(gameStringContexts).values({
      stringKey,
      contexts: [{ pack: 'BASE_GAME', kind: 'tuning', class: '', type: '', name: '', field }],
      gameVersion: 'test',
    });
  }
  const scope = { projectId: project.id, fileId: file.id, status: 'approved' as const, limit: 2 };

  const first = await listWorkspaceStrings({ ...scope, sort: 'visibility' });
  assert.deepEqual(first.data.map((row) => row.englishText), ['Ask About Career', 'You are pregnant!']);
  assert.equal(first.nextCursor, '2');

  const second = await listWorkspaceStrings({ ...scope, sort: 'visibility', cursor: first.nextCursor ?? undefined });
  assert.deepEqual(second.data.map((row) => row.englishText), ['A long note nobody reads.', 'Foo_EP03_Bar_01']);

  // An offset too big for Postgres is ignored, not a server error: the page number decides.
  const absurd = await listWorkspaceStrings({ ...scope, sort: 'visibility', cursor: '100000000000000000000' });
  assert.deepEqual(absurd.data.map((row) => row.englishText), first.data.map((row) => row.englishText));

  const stored = await listWorkspaceStrings({ ...scope, limit: 10 });
  assert.deepEqual(stored.data.map((row) => row.englishText), [
    'A long note nobody reads.',
    'Ask About Career',
    'Foo_EP03_Bar_01',
    'You are pregnant!',
  ]);
});
