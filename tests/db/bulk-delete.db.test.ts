// Workspace bulk delete on real Postgres: the scope delete (`scope: "all"` in the route) keeps approved and
// human_edited rows unless `includeApproved` is passed (W1-06); the id delete removes the selected rows.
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

// Unchanged by W1-06: the id delete removes exactly the rows the user selected (W8-03a/b add the archive and token).
test('id delete removes the selected rows, protected rows included', async () => {
  const { file, rows } = await seedTranslationStatuses();
  const ids = rows.filter((row) => row.status === 'approved' || row.status === 'human_edited').map((row) => row.id);
  const result = await bulkDeleteTranslations(ids, 'tester');
  assert.equal(result.deletedCount, 2);
  assert.deepEqual(await remainingStatuses(file.id), ['ai_translated', 'pending']);
});
