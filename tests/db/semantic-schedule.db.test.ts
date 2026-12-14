// Sample DB test: seeds go to the TEST database, and a semantic-schedule call is recorded from the test Redis.
import assert from 'node:assert/strict';
import test from 'node:test';
import { count } from 'drizzle-orm';
import { db } from '@/db';
import { translations } from '@/db/schema';
import { scheduleSemanticSync } from '@/services/semantic-memory.service';
import { registerTestDatabaseHooks } from './harness';
import { recordQueuedJobs } from './queue-recorder';
import { seedProject, seedProjectFile, seedTranslations } from './seed';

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

test('each test starts with empty tables and empty queues', async () => {
  const [{ value }] = await db.select({ value: count() }).from(translations);
  assert.equal(value, 0);
  assert.deepEqual(await recordQueuedJobs(), []);
});
