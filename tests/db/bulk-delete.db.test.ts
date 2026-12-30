// Workspace bulk delete on real Postgres: the scope delete (`scope: "all"` in the route) keeps approved and
// human_edited rows unless `includeApproved` is passed (W1-06); the id delete refuses protected rows (W1-11).
// Both copy what they delete into `translation_archive` and queue the semantic removal (W8-03a). The scope delete needs
// the token of a confirmation for the same scope and the same rows (W8-03b).
import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { asc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { translationArchive, translations, translationVersions } from '@/db/schema';
import { bulkDeleteTranslations, bulkDeleteWorkspaceStringsByFilter, confirmBulkDeleteByFilter } from '@/services/workspace.service';
import { registerTestDatabaseHooks } from './harness';
import { recordQueuedJobs } from './queue-recorder';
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

/** What the workspace page does: ask for the token, then delete with it. */
async function confirmedScopeDelete(input: Parameters<typeof confirmBulkDeleteByFilter>[0]) {
  const { confirmationToken } = await confirmBulkDeleteByFilter(input);
  return await bulkDeleteWorkspaceStringsByFilter({ ...input, confirmationToken });
}

type SeededRow = typeof translations.$inferSelect;

/** Two versions per row, inserted newest first: the archive has to sort them by itself. */
async function addVersions(rows: SeededRow[]) {
  await db.insert(translationVersions).values(
    rows.flatMap((row) =>
      [2, 1].map((version) => ({
        translationId: row.id,
        version,
        vietnameseText: `Bản ${version} của ${row.status}`,
        editedBy: 'seed-editor',
      })),
    ),
  );
}

/** What the archive must hold for these rows, read before the delete. */
async function liveCopies(rows: SeededRow[]) {
  const copies = [];
  for (const id of rows.map((row) => row.id).sort((a, b) => a - b)) {
    const [row] = await db.execute<{ copy: unknown }>(sql`select to_jsonb(t) as copy from translations t where id = ${id}`);
    const versions = await db.execute<{ copy: unknown }>(
      sql`select to_jsonb(v) as copy from translation_versions v where translation_id = ${id} order by version`,
    );
    copies.push({ translationId: id, translation: row.copy, versions: versions.map((version) => version.copy), deletedBy: 'tester' });
  }
  return copies;
}

async function archivedCopies() {
  return await db
    .select({
      translationId: translationArchive.translationId,
      translation: translationArchive.translation,
      versions: translationArchive.versions,
      deletedBy: translationArchive.deletedBy,
    })
    .from(translationArchive)
    .orderBy(asc(translationArchive.translationId));
}

async function semanticRemovalIds() {
  const jobs = await recordQueuedJobs();
  return jobs
    .map((job) => job.data as { translationId: number; action: string })
    .map((data) => {
      assert.equal(data.action, 'remove');
      return data.translationId;
    })
    .sort((a, b) => a - b);
}

test('scope delete without a status filter keeps approved and human_edited rows and reports them', async () => {
  const { file } = await seedTranslationStatuses();
  const result = await confirmedScopeDelete({ editedBy: 'tester', fileId: file.id });
  assert.deepEqual(result, { deletedCount: 2, skippedProtected: 2 });
  assert.deepEqual(await remainingStatuses(file.id), ['approved', 'human_edited']);
});

test('scope delete with status filter approved deletes nothing and reports the approved row as kept', async () => {
  const { file } = await seedTranslationStatuses();
  const result = await confirmedScopeDelete({ editedBy: 'tester', fileId: file.id, status: 'approved' });
  assert.deepEqual(result, { deletedCount: 0, skippedProtected: 1 });
  assert.deepEqual(await remainingStatuses(file.id), ['ai_translated', 'approved', 'human_edited', 'pending']);
});

test('scope delete with includeApproved deletes every row in the file scope', async () => {
  const { file } = await seedTranslationStatuses();
  const result = await confirmedScopeDelete({ editedBy: 'tester', fileId: file.id, includeApproved: true });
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

// W8-03a: before it, the deleted rows and versions were gone for good, and only the id delete queued semantic removals.
for (const includeApproved of [false, true]) {
  test(`scope delete with includeApproved ${includeApproved} archives what it deletes and queues semantic removals`, async () => {
    const { file, rows } = await seedTranslationStatuses();
    await addVersions(rows);
    const doomed = includeApproved ? rows : rows.filter((row) => row.status === 'pending' || row.status === 'ai_translated');
    const expected = await liveCopies(doomed);

    const result = await confirmedScopeDelete({ editedBy: 'tester', fileId: file.id, includeApproved });

    assert.deepEqual(result, { deletedCount: doomed.length, skippedProtected: rows.length - doomed.length });
    assert.equal(expected[0].versions.length, 2);
    assert.deepEqual(await archivedCopies(), expected);
    assert.deepEqual(await semanticRemovalIds(), expected.map((copy) => copy.translationId));
    assert.equal(await db.$count(translationVersions), (rows.length - doomed.length) * 2);
  });
}

test('id delete archives what it deletes, a row without versions included, and queues semantic removals', async () => {
  const { rows } = await seedTranslationStatuses(['pending', 'ai_translated', 'pending']);
  await addVersions(rows.slice(0, 1));
  const doomed = rows.slice(0, 2);
  const expected = await liveCopies(doomed);

  await bulkDeleteTranslations(doomed.map((row) => row.id), 'tester');

  assert.deepEqual(expected.map((copy) => copy.versions.length), [2, 0]);
  assert.deepEqual(await archivedCopies(), expected);
  assert.deepEqual(await semanticRemovalIds(), expected.map((copy) => copy.translationId));
});

test('a refused id delete archives nothing and queues nothing', async () => {
  const { rows } = await seedTranslationStatuses();
  await assert.rejects(bulkDeleteTranslations(rows.map((row) => row.id), 'tester'), { name: 'ValidationError' });
  assert.deepEqual(await archivedCopies(), []);
  assert.deepEqual(await semanticRemovalIds(), []);
});

test('when the archive cannot be written, neither path deletes a row or queues a job', async () => {
  const { file, rows } = await seedTranslationStatuses(['pending', 'ai_translated']);
  await db.execute(sql`alter table translation_archive add constraint refuse_all check (false)`);
  try {
    await assert.rejects(bulkDeleteTranslations(rows.map((row) => row.id), 'tester'), { name: 'DatabaseError' });
    await assert.rejects(confirmedScopeDelete({ editedBy: 'tester', fileId: file.id }), { name: 'DatabaseError' });
  } finally {
    await db.execute(sql`alter table translation_archive drop constraint refuse_all`);
  }
  assert.deepEqual(await remainingStatuses(file.id), ['ai_translated', 'pending']);
  assert.deepEqual(await semanticRemovalIds(), []);
});

test('scope delete archives the version of an edit it had to wait for', async () => {
  const { file, rows } = await seedTranslationStatuses(['ai_translated']);
  let deletion!: Promise<unknown>;
  await db.transaction(async (tx) => {
    await tx.update(translations).set({ vietnameseText: 'Bản sửa sau cùng', version: 2 }).where(eq(translations.id, rows[0].id));
    await tx.insert(translationVersions).values({
      translationId: rows[0].id,
      version: 1,
      vietnameseText: 'Bản sửa sau cùng',
      editedBy: 'seed-editor',
    });
    deletion = confirmedScopeDelete({ editedBy: 'tester', fileId: file.id });
    // Commit only when the delete waits for this row.
    let waiting = 0;
    for (let attempt = 0; attempt < 200 && waiting === 0; attempt += 1) {
      await setTimeout(25);
      const [locks] = await db.execute<{ waiting: number }>(sql`select count(*)::int as waiting from pg_locks where not granted`);
      waiting = locks.waiting;
    }
    assert.equal(waiting, 1);
  });
  await deletion;

  const [copy] = await archivedCopies();
  assert.equal(copy.translation.vietnamese_text, 'Bản sửa sau cùng');
  assert.deepEqual(copy.versions.map((version) => version.vietnamese_text), ['Bản sửa sau cùng']);
});

// W8-03b: before it, the first call of this test deleted the two unprotected rows.
test('scope delete without the token of the same scope deletes nothing', async () => {
  const { file } = await seedTranslationStatuses();
  const scope = { editedBy: 'tester', fileId: file.id };
  const refused = { name: 'ConfirmationRequiredError', statusCode: 409 };
  const { confirmationToken, ...counted } = await confirmBulkDeleteByFilter(scope);
  assert.deepEqual(counted, { deletableCount: 2, skippedProtected: 2 });

  await assert.rejects(bulkDeleteWorkspaceStringsByFilter(scope), refused);
  await assert.rejects(bulkDeleteWorkspaceStringsByFilter({ ...scope, includeApproved: true }), refused);
  await assert.rejects(bulkDeleteWorkspaceStringsByFilter({ ...scope, includeApproved: true, confirmationToken }), refused);

  assert.deepEqual(await remainingStatuses(file.id), ['ai_translated', 'approved', 'human_edited', 'pending']);
  assert.deepEqual(await archivedCopies(), []);
  assert.deepEqual(await semanticRemovalIds(), []);
});

for (const swapped of [false, true]) {
  test(`scope delete is refused when ${swapped ? 'as many other rows are' : 'another row is'} in the scope after the confirmation`, async () => {
    const { file, rows } = await seedTranslationStatuses(['pending', 'ai_translated', 'approved']);
    const scope = { editedBy: 'tester', fileId: file.id };
    const { confirmationToken } = await confirmBulkDeleteByFilter(scope);
    await db.update(translations).set({ status: 'pending' }).where(eq(translations.id, rows[2].id));
    if (swapped) await db.update(translations).set({ status: 'approved' }).where(eq(translations.id, rows[0].id));

    await assert.rejects(bulkDeleteWorkspaceStringsByFilter({ ...scope, confirmationToken }), {
      name: 'ConfirmationRequiredError',
      message: /changed after the confirmation/,
    });

    assert.equal((await remainingStatuses(file.id)).length, 3);
    assert.deepEqual(await archivedCopies(), []);
    assert.deepEqual(await semanticRemovalIds(), []);
  });
}
