// Workspace bulk delete on real Postgres: the scope delete (`scope: "all"` in the route) and the id delete.
import assert from 'node:assert/strict';
import test from 'node:test';
import { asc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { translations } from '@/db/schema';
import { bulkDeleteTranslations, bulkDeleteWorkspaceStringsByFilter } from '@/services/workspace.service';
import { registerTestDatabaseHooks } from './harness';
import { seedTranslationStatuses } from './seed-translation-statuses';

registerTestDatabaseHooks();

async function remainingStatuses(fileId: string) {
  const rows = await db
    .select({ status: translations.status })
    .from(translations)
    .where(eq(translations.fileId, fileId))
    .orderBy(asc(translations.status));
  return rows.map((row) => row.status);
}

test('scope delete without a status filter deletes every row in the file scope, protected rows included', async () => {
  const { file } = await seedTranslationStatuses();
  const result = await bulkDeleteWorkspaceStringsByFilter({ editedBy: 'tester', fileId: file.id });
  assert.deepEqual(result, { deletedCount: 4 });
  assert.deepEqual(await remainingStatuses(file.id), []);
});

test('scope delete with status filter approved deletes the approved row', async () => {
  const { file } = await seedTranslationStatuses();
  const result = await bulkDeleteWorkspaceStringsByFilter({ editedBy: 'tester', fileId: file.id, status: 'approved' });
  assert.deepEqual(result, { deletedCount: 1 });
  assert.deepEqual(await remainingStatuses(file.id), ['ai_translated', 'human_edited', 'pending']);
});

test('id delete removes the selected rows, protected rows included', async () => {
  const { file, rows } = await seedTranslationStatuses();
  const ids = rows.filter((row) => row.status === 'approved' || row.status === 'human_edited').map((row) => row.id);
  const result = await bulkDeleteTranslations(ids, 'tester');
  assert.equal(result.deletedCount, 2);
  assert.deepEqual(await remainingStatuses(file.id), ['ai_translated', 'pending']);
});
