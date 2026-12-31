// A changed source updates `english_text`, so drafts and scores are made for the current text (#370).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { db } from '@/db';
import { translations } from '@/db/schema';
import { ingestSourceDictionaryPayload } from '@/services/dictionary.service';
import { importProjectSourceStrings } from '@/services/project-source.service';
import { listTranslationsForBatchTranslation } from '@/services/translation.service';
import { registerTestDatabaseHooks } from './harness';
import { seedProject, seedProjectFile } from './seed';
import { englishText, seedIngestRows } from './seed-dictionary-ingest';

registerTestDatabaseHooks();
process.env.DICTIONARY_REFERENCE_VECTOR_LOCALES ??= 'English';
process.env.DICTIONARY_REFERENCE_AUTO_INDEX_ON_UPLOAD ??= '0';

const readRows = () => db.select().from(translations);

test('game source: the draft reads the new text, the row keeps its translation, status and reviewed text', async () => {
  const { sources } = await seedIngestRows([{ pack: 'BASE_GAME', status: 'approved' }]);
  const [before] = await readRows();
  await ingestSourceDictionaryPayload([
    { instance_id: sources[0].instanceId, text: 'Energy', pack: 'BASE_GAME', locale: 'English' },
  ]);

  const [draft] = await listTranslationsForBatchTranslation([before.id]);
  assert.equal(before.englishText, englishText('approved'));
  assert.equal(draft.englishText, 'Energy');
  const [after] = await readRows();
  assert.deepEqual(
    [after.vietnameseText, after.status, after.sourceTextAtLastReview, after.sourceContentHashAtLastEdit],
    [before.vietnameseText, before.status, before.sourceTextAtLastReview, before.sourceContentHashAtLastEdit]
  );
});

test('mod file source: the draft reads the new text', async () => {
  const project = await seedProject();
  const file = await seedProjectFile(project.id);
  const importText = (text: string) =>
    importProjectSourceStrings({
      projectId: project.id,
      fileId: file.id,
      records: [{ instanceId: '0x000000000000C001', instanceIdShort: '0000C001', englishText: text }],
    });
  await importText('Need Failure: Energy');
  await importText('Energy');

  const [row] = await readRows();
  const [draft] = await listTranslationsForBatchTranslation([row.id]);
  assert.equal(draft.englishText, 'Energy');
});
