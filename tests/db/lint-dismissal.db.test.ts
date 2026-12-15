// Lint dismissals against the TEST database: the migration's table, the hash match, the upsert and the cascade.
import assert from 'node:assert/strict';
import test from 'node:test';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { projectSourceStrings, translationLintDismissals, translations } from '@/db/schema';
import { ValidationError } from '@/lib/errors';
import { dismissLint, listLintDismissals, restoreLint } from '@/services/lint-dismissal.service';
import { getWorkspaceStringById } from '@/services/workspace.service';
import { registerTestDatabaseHooks } from './harness';
import { seedProject, seedProjectFile, seedTranslations } from './seed';

registerTestDatabaseHooks();

const sourceText = 'The door is open.';
const targetText = 'Cánh cửa  đang mở.';

async function seedRow() {
  const project = await seedProject();
  const file = await seedProjectFile(project.id);
  const [row] = await seedTranslations([{ projectId: project.id, fileId: file.id, status: 'approved', vietnameseText: targetText }]);
  return { translationId: row.id, sourceText, targetText };
}

test('a dismissal holds for the same text, is revived by an edit to either side, and can be restored', async () => {
  const row = await seedRow();
  assert.deepEqual(await listLintDismissals(row), { forText: targetText, codes: [] });

  assert.deepEqual(await dismissLint({ ...row, code: 'double_space', editorId: 'tester', seen: row }), {
    forText: targetText,
    codes: ['double_space'],
  });
  // Dismissing twice keeps one row.
  await dismissLint({ ...row, code: 'double_space', editorId: 'tester-2', seen: row });
  const stored = await db.select().from(translationLintDismissals);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].dismissedBy, 'tester-2');

  assert.deepEqual((await listLintDismissals({ ...row, targetText: 'Cánh cửa đang mở.' })).codes, []);
  assert.deepEqual((await listLintDismissals({ ...row, sourceText: 'The door is shut.' })).codes, []);
  assert.deepEqual((await listLintDismissals(row)).codes, ['double_space']);

  assert.deepEqual((await restoreLint({ ...row, code: 'double_space' })).codes, []);
  assert.equal((await db.select().from(translationLintDismissals)).length, 0);
});

test('only a warning the text really has can be dismissed', async () => {
  const row = await seedRow();
  await assert.rejects(dismissLint({ ...row, code: 'not_nfc', editorId: 'tester', seen: row }), ValidationError);
  assert.equal((await db.select().from(translationLintDismissals)).length, 0);
});

test('a code that is a blocker cannot be dismissed even when the text has it', async () => {
  const row = await seedRow();
  for (const targetText of ['Cánh cửa \uFFFD mở.', 'Cánh cửa < mở.']) {
    const damaged = { ...row, targetText };
    const code = targetText.includes('<') ? 'stray_angle_bracket' : 'encoding_damage';
    await assert.rejects(dismissLint({ ...damaged, code, editorId: 'tester', seen: damaged }), ValidationError);
  }
  assert.equal((await db.select().from(translationLintDismissals)).length, 0);
});

test('dismissing on a new text drops the dismissals made on the old text', async () => {
  const row = await seedRow();
  await dismissLint({ ...row, code: 'double_space', editorId: 'tester', seen: row });
  const edited = { ...row, targetText: 'Cánh cửa đang mở mở.' };
  await dismissLint({ ...edited, code: 'repeated_word', editorId: 'tester', seen: edited });
  const stored = await db.select().from(translationLintDismissals);
  assert.deepEqual(stored.map((entry) => entry.code), ['repeated_word']);
});

test('a changed project source string revives the dismissal in the workspace detail', async () => {
  const project = await seedProject();
  const file = await seedProjectFile(project.id);
  const [row] = await seedTranslations([
    { projectId: project.id, fileId: file.id, status: 'approved', vietnameseText: targetText, englishText: 'Stale stored text' },
  ]);
  const projectSource = {
    projectId: project.id,
    fileId: file.id,
    instanceId: row.instanceId,
    instanceIdShort: row.instanceId.slice(-8),
    sourceLocale: 'English',
    contentHash: 'h1',
    sourceScopeKind: row.sourceScopeKind,
    sourceScopeKey: row.sourceScopeKey,
  };
  await db.insert(projectSourceStrings).values({ ...projectSource, text: sourceText });

  const detail = await getWorkspaceStringById(`target:${row.id}`);
  assert.equal(detail.sourceText, sourceText, 'the detail resolves the project source string, not the stale stored text');
  await dismissLint({
    translationId: row.id,
    sourceText: detail.sourceText,
    targetText: detail.vietnameseText,
    code: 'double_space',
    editorId: 'tester',
    seen: { sourceText: detail.sourceText, targetText: detail.vietnameseText },
  });
  assert.deepEqual((await getWorkspaceStringById(`target:${row.id}`)).lintDismissals.codes, ['double_space']);

  await db.update(projectSourceStrings).set({ text: 'The door is shut.', contentHash: 'h2' }).where(eq(projectSourceStrings.fileId, file.id));
  assert.deepEqual((await getWorkspaceStringById(`target:${row.id}`)).lintDismissals.codes, []);
});

test('a row that changed since the reviewer saw it is not dismissed', async () => {
  const row = await seedRow();
  for (const seen of [{ ...row, targetText: 'Cánh cửa đang mở.' }, { ...row, sourceText: 'The door is shut.' }]) {
    await assert.rejects(dismissLint({ ...row, code: 'double_space', editorId: 'tester', seen }), ValidationError);
  }
  assert.equal((await db.select().from(translationLintDismissals)).length, 0);
});

test('deleting the translation deletes its dismissals', async () => {
  const row = await seedRow();
  await dismissLint({ ...row, code: 'double_space', editorId: 'tester', seen: row });
  await db.delete(translations).where(eq(translations.id, row.translationId));
  assert.equal((await db.select().from(translationLintDismissals)).length, 0);
});
