// Community TM import against the TEST database: key-only files get their English from the translations rows.
import assert from 'node:assert/strict';
import test from 'node:test';
import { asc } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { POST } from '@/app/api/community-tm/import/route';
import { db } from '@/db';
import { translationMemory, translations } from '@/db/schema';
import { registerTestDatabaseHooks } from './harness';
import { seedProject, seedProjectFile, seedTranslations } from './seed';

registerTestDatabaseHooks();

async function importFile(name: string, content: string) {
  const body = new FormData();
  body.set('file', new File([content], name));
  const response = await POST(new NextRequest('http://localhost/api/community-tm/import', { method: 'POST', body }));
  assert.equal(response.status, 200);
  return (await response.json()).data;
}

const studioJson = (texts: Record<string, string>) =>
  JSON.stringify({ Entries: Object.entries(texts).map(([Key, Value]) => ({ Key, Value })) });

const storedPairs = () =>
  db
    .select({
      en: translationMemory.englishTerm,
      vi: translationMemory.vietnameseTerm,
      category: translationMemory.category,
      isApproved: translationMemory.isApproved,
    })
    .from(translationMemory)
    .orderBy(asc(translationMemory.englishTerm));

test('key-only entries join by key; unmatched, ambiguous and untranslated keys count as skipped', async () => {
  const project = await seedProject();
  const first = await seedProjectFile(project.id);
  const second = await seedProjectFile(project.id, { sourceScopeKey: 'EP01' });
  const row = (fileId: string, instanceId: string, englishText: string) => ({ projectId: project.id, fileId, instanceId, englishText });
  await seedTranslations([
    row(first.id, '0x0000000A', 'Buy the House'),
    // Two rows, one text: only the line ending differs.
    row(first.id, '0x0000000B', 'Line one\r\nLine two'),
    row(second.id, '0x0000000B', 'Line one\nLine two'),
    // Two rows, two texts.
    row(first.id, '0x0000000C', 'Open'),
    row(second.id, '0x0000000C', 'Open Now'),
    row(first.id, '0x0000000D', 'Plumbob'),
    row(first.id, '0x0000000E', 'Too Long'),
  ]);
  const before = await db.select().from(translations).orderBy(asc(translations.id));

  const file = studioJson({
    '0x0000000A': 'Mua nhà',
    '0x0000000B': 'Dòng một\\nDòng hai',
    '0x0000000C': 'Mở',
    '0x0000000D': 'Plumbob',
    '0x0000000E': 'x'.repeat(2000),
    '0x0000000F': 'Không có dòng nào',
    '0x00000010': '',
  });
  assert.deepEqual(await importFile('Mod.json', file), { parsed: 7, inserted: 2, skipped: 5 });
  const expected = [
    { en: 'Buy the House', vi: 'Mua nhà', category: 'community:Mod.json', isApproved: false },
    { en: 'Line one\nLine two', vi: 'Dòng một\nDòng hai', category: 'community:Mod.json', isApproved: false },
  ];
  assert.deepEqual(await storedPairs(), expected);

  // The same strings as XML add nothing new, and the import never touches the translations.
  const xml =
    '<StblData><TextStringDefinitions><TextStringDefinition InstanceID="0x0000000A" TextString="Mua nhà"/></TextStringDefinitions></StblData>';
  assert.deepEqual(await importFile('Mod.xml', xml), { parsed: 1, inserted: 0, skipped: 1 });
  assert.deepEqual(await storedPairs(), expected);
  assert.deepEqual(await db.select().from(translations).orderBy(asc(translations.id)), before);
});

test('a file with its own English does not need a translations row', async () => {
  const xml =
    '<STBLXMLResources><Content><Table><String id="0000000a"><Source>A Chair</Source><Dest>Ghế</Dest></String></Table></Content></STBLXMLResources>';
  assert.deepEqual(await importFile('Old.xml', xml), { parsed: 1, inserted: 1, skipped: 0 });
  assert.deepEqual(await storedPairs(), [{ en: 'A Chair', vi: 'Ghế', category: 'community:Old.xml', isApproved: false }]);
});
