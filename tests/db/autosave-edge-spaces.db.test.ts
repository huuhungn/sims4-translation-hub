// autosaveWorkspaceString keeps the edge spaces of the live English source, not of the english_text snapshot,
// which still holds the text of the row's first import after a game patch changed the source.
import assert from 'node:assert/strict';
import test from 'node:test';
import { eq } from 'drizzle-orm';
import { db } from '@/db';
import { lot51StringSources, translations } from '@/db/schema';
import { autosaveWorkspaceString } from '@/services/workspace.service';
import { registerTestDatabaseHooks } from './harness';
import { seedProject, seedProjectFile, seedTranslations } from './seed';

registerTestDatabaseHooks();

const EDITOR = 'editor@test';

async function seedRow(sourceValue: string | null, englishText: string) {
  const project = await seedProject();
  const file = await seedProjectFile(project.id);
  const [source] = sourceValue === null
    ? [undefined]
    : await db
        .insert(lot51StringSources)
        .values({
          instanceId: '0x00000000AB12CD34',
          instanceIdShort: 'AB12CD34',
          value: sourceValue,
          pack: 'BASE_GAME',
          lang: 'English',
          contentHash: 'hash-edge',
          sourceHash: 'source-edge',
        })
        .returning();
  const [row] = await seedTranslations([
    { projectId: project.id, fileId: file.id, dlcTag: 'BASE_GAME', status: 'approved', englishText, sourceId: source?.id },
  ]);
  return row;
}

const savedText = async (id: number) =>
  (await db.select({ text: translations.vietnameseText }).from(translations).where(eq(translations.id, id)))[0].text;

test('edge spaces follow the live source when the english_text snapshot has none', async () => {
  const row = await seedRow(' [Recovered]', '[Recovered]');
  await autosaveWorkspaceString(row.id, ' [Đã Khôi Phục]', EDITOR);
  assert.equal(await savedText(row.id), ' [Đã Khôi Phục]');
});

test('edge spaces the live source no longer has are trimmed', async () => {
  const row = await seedRow('Rancher', 'Rancher ');
  await autosaveWorkspaceString(row.id, 'Chủ Trang Trại ', EDITOR);
  assert.equal(await savedText(row.id), 'Chủ Trang Trại');
});

test('a row without a source still uses its english_text', async () => {
  const row = await seedRow(null, 'Rancher ');
  await autosaveWorkspaceString(row.id, 'Chủ Trang Trại ', EDITOR);
  assert.equal(await savedText(row.id), 'Chủ Trang Trại ');
});
