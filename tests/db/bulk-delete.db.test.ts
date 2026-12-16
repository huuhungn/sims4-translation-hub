// Workspace bulk delete on real Postgres: the scope delete (`scope: "all"` in the route) keeps approved and
// human_edited rows unless `includeApproved` is passed (W1-06); the id delete refuses protected rows (W1-11).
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

test('scope delete without a status filter keeps approved and human_edited rows and reports them', async () => {
  const { file } = await seedTranslationStatuses();
  const result = await bulkDeleteWorkspaceStringsByFilter({ editedBy: 'tester', fileId: file.id });
  assert.deepEqual(result, { deletedCount: 2, skippedProtected: 2 });
  assert.deepEqual(await remainingStatuses(file.id), ['approved', 'human_edited']);
});

test('scope delete with status filter approved deletes nothing and reports the approved row as kept', async () => {
  const { file } = await seedTranslationStatuses();
  const result = await bulkDeleteWorkspaceStringsByFilter({ editedBy: 'tester', fileId: file.id, status: 'approved' });
  assert.deepEqual(result, { deletedCount: 0, skippedProtected: 1 });
  assert.deepEqual(await remainingStatuses(file.id), ['ai_translated', 'approved', 'human_edited', 'pending']);
});

test('scope delete with includeApproved deletes every row in the file scope', async () => {
  const { file } = await seedTranslationStatuses();
  const result = await bulkDeleteWorkspaceStringsByFilter({ editedBy: 'tester', fileId: file.id, includeApproved: true });
  assert.deepEqual(result, { deletedCount: 4, skippedProtected: 0 });
  assert.deepEqual(await remainingStatuses(file.id), []);
});

// W1-11: a selection with an approved or human_edited row is refused as a whole; before W1-11 those rows were deleted.
test('id delete refuses a selection that holds protected rows and deletes nothing', async () => {
  const { file, rows } = await seedTranslationStatuses();
  await assert.rejects(
    bulkDeleteTranslations(rows.map((row) => row.id), 'tester'),
    (error: Error) => error.name === 'ValidationError' && /2 of the selected strings are approved or human-edited/.test(error.message),
  );
  assert.deepEqual(await remainingStatuses(file.id), ['ai_translated', 'approved', 'human_edited', 'pending']);
  const approved = rows.filter((row) => row.status === 'approved').map((row) => row.id);
  await assert.rejects(bulkDeleteTranslations(approved, 'tester'), { name: 'ValidationError' });
  assert.deepEqual(await remainingStatuses(file.id), ['ai_translated', 'approved', 'human_edited', 'pending']);
});

test('id delete removes the selected unprotected rows', async () => {
  const { file, rows } = await seedTranslationStatuses();
  const ids = rows.filter((row) => row.status === 'pending' || row.status === 'ai_translated').map((row) => row.id);
  const result = await bulkDeleteTranslations(ids, 'tester');
  assert.equal(result.deletedCount, 2);
  assert.deepEqual(await remainingStatuses(file.id), ['approved', 'human_edited']);
});
