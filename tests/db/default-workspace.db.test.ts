import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { asc } from 'drizzle-orm';
import { db } from '@/db';
import { lot51StringSources, projectFiles } from '@/db/schema';
import { ingestSourceDictionaryPayload } from '@/services/dictionary.service';
import { getWorkspaceOptions } from '@/services/project.service';
import { resolveWorkspaceAssignment } from '@/services/workspace/assignment';
import { registerTestDatabaseHooks } from './harness';
import { seedIngestRows } from './seed-dictionary-ingest';

registerTestDatabaseHooks();
process.env.DICTIONARY_REFERENCE_VECTOR_LOCALES ??= 'English';
process.env.DICTIONARY_REFERENCE_AUTO_INDEX_ON_UPLOAD ??= '0';

const listPackFiles = async () =>
  (await db.select({ pack: projectFiles.sourceScopeKey }).from(projectFiles).orderBy(asc(projectFiles.sourceScopeKey))).map(
    (file) => file.pack
  );

const insertSource = (instanceId: string, pack: string, value: string) =>
  db.insert(lot51StringSources).values({
    instanceId,
    instanceIdShort: instanceId.slice(2),
    value,
    pack,
    lang: 'English',
    contentHash: createHash('sha256').update(value).digest('hex'),
    sourceHash: `default-workspace-${pack}`,
  });

test('the first read creates the default workspace, a later read changes nothing', async () => {
  const first = await resolveWorkspaceAssignment();
  assert.equal(first.projectKey, 'sims4-core');
  assert.deepEqual(await listPackFiles(), ['BASE_GAME']);

  // The full setup would find this pack and add its file.
  await insertSource('0x000000000000B000', 'FP01', 'Text of an unknown pack');
  assert.deepEqual(await resolveWorkspaceAssignment(), first);
  assert.deepEqual((await getWorkspaceOptions()).defaults.resolvedScope, first);
  assert.deepEqual(await listPackFiles(), ['BASE_GAME']);
});

test('an upload with source rows only adds the file of a new pack', async () => {
  await seedIngestRows([{ pack: 'BASE_GAME', status: 'approved' }]);
  await ingestSourceDictionaryPayload([
    { instance_id: '0x000000000000B001', text: 'New pack text', pack: 'EP01', locale: 'English' },
  ]);

  assert.deepEqual(await listPackFiles(), ['BASE_GAME', 'EP01']);
  const { defaults, filesByProject } = await getWorkspaceOptions();
  assert.equal(defaults.resolvedScope.sourceScopeKey, 'BASE_GAME');
  assert.equal(filesByProject[defaults.resolvedScope.projectId].length, 2);
});

test('repeating an interrupted upload adds the file of a pack whose rows are already stored', async () => {
  await resolveWorkspaceAssignment();
  await insertSource('0x000000000000B002', 'EP02', 'Stored text');
  await ingestSourceDictionaryPayload([
    { instance_id: '0x000000000000B002', text: 'Stored text', pack: 'EP02', locale: 'English' },
  ]);
  assert.deepEqual(await listPackFiles(), ['BASE_GAME', 'EP02']);
});
