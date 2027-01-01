// A save that names the text it was made on never overwrites a newer text: find and replace depends on it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { eq } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { PATCH } from '@/app/api/workspace/strings/[id]/route';
import { db } from '@/db';
import { translations, translationVersions } from '@/db/schema';
import { signedInHeaders } from '../_lib/signed-in';
import { registerTestDatabaseHooks } from './harness';
import { seedProject, seedProjectFile, seedTranslations } from './seed';

registerTestDatabaseHooks();

test('PATCH with expectedText saves over that text only, and answers with the stored text', async () => {
  const project = await seedProject();
  const file = await seedProjectFile(project.id);
  const [row] = await seedTranslations([
    { projectId: project.id, fileId: file.id, dlcTag: 'BASE_GAME', status: 'approved', englishText: 'Boat', vietnameseText: 'Thuyền', sourceTextAtLastReview: 'Ship' },
  ]);
  const patch = async (vietnameseText: string, expectedText: string) => {
    const request = new NextRequest('http://localhost/api/test', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', ...(await signedInHeaders()) },
      body: JSON.stringify({ vietnameseText, expectedText }),
    });
    const response = await PATCH(request, { params: Promise.resolve({ id: `target:${row.id}` }) });
    return { status: response.status, body: await response.json() };
  };
  const stored = async () => {
    const [current] = await db.select().from(translations).where(eq(translations.id, row.id));
    const versions = await db.select().from(translationVersions).where(eq(translationVersions.translationId, row.id));
    return { text: current.vietnameseText, status: current.status, reviewed: current.sourceTextAtLastReview, versions: versions.length };
  };

  const saved = await patch('Con Thuyền ', 'Thuyền');
  assert.deepEqual([saved.status, saved.body.data.vietnameseText], [200, 'Con Thuyền']);
  const afterSave = await stored();
  assert.deepEqual([afterSave.text, afterSave.status, afterSave.reviewed], ['Con Thuyền', 'approved', 'Ship'], 'a replace is no review');

  const conflict = await patch('Tàu', 'Thuyền');
  assert.deepEqual([conflict.status, conflict.body.error.code], [409, 'CONFLICT']);
  assert.deepEqual(await stored(), afterSave);
});
