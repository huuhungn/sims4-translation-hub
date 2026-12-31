// Sample DB test: seeds go to the TEST database, and a semantic-schedule call is recorded from the test Redis.
import assert from 'node:assert/strict';
import test from 'node:test';
import { count } from 'drizzle-orm';
import { db } from '@/db';
import { projectSourceStrings, translations } from '@/db/schema';
import { scheduleSemanticBackfillForApprovedTranslations, scheduleSemanticSync } from '@/services/semantic-memory.service';
import { registerTestDatabaseHooks } from './harness';
import { recordQueuedJobs } from './queue-recorder';
import { seedProject, seedProjectFile, seedTranslations, spend } from './seed';

registerTestDatabaseHooks();

test('scheduleSemanticSync enqueues one semantic-index job for the row', async () => {
  const project = await seedProject();
  const file = await seedProjectFile(project.id);
  const [row] = await seedTranslations([{ projectId: project.id, fileId: file.id, status: 'approved' }]);
  assert.equal(row.id, 1, 'RESTART IDENTITY gives every test the same ids');

  const result = await scheduleSemanticSync(row.id);
  assert.equal(result.status, 'queued');

  assert.deepEqual(await recordQueuedJobs(), [
    {
      queue: 'semantic-index',
      name: 'semantic-index',
      id: `semantic-sync-${row.id}-*`,
      data: { translationId: row.id, action: 'sync' },
    },
  ]);
});

test('the backfill skips an approved row whose source changed after its last edit', async () => {
  const project = await seedProject();
  const file = await seedProjectFile(project.id);
  const base = { projectId: project.id, fileId: file.id, status: 'approved' as const };
  const [current, changed, unlinked] = await seedTranslations([
    { ...base, sourceContentHashAtLastEdit: 'hash-1' },
    { ...base, sourceContentHashAtLastEdit: 'hash-1' },
    base,
  ]);
  spend(2);
  await db.insert(projectSourceStrings).values(
    [current, changed].map((row) => ({
      projectId: project.id, fileId: file.id, instanceId: row.instanceId, instanceIdShort: row.instanceId.slice(-8),
      sourceLocale: 'English', text: 'Goodbye', contentHash: row === changed ? 'hash-2' : 'hash-1',
      sourceScopeKind: row.sourceScopeKind, sourceScopeKey: row.sourceScopeKey,
    }))
  );

  const result = await scheduleSemanticBackfillForApprovedTranslations({ limit: 10 });
  assert.deepEqual(result.results.map((entry) => entry.translationId), [current.id, unlinked.id]);
});

test('each test starts with empty tables and empty queues', async () => {
  const [{ value }] = await db.select({ value: count() }).from(translations);
  assert.equal(value, 0);
  assert.deepEqual(await recordQueuedJobs(), []);
});
