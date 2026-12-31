// Characterizes every writer of services/semantic-memory.service.ts on seed rows: what is indexed, what is deleted,
// what stays, and the audit entry. The embedding server is a local stub.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { asc, eq } from 'drizzle-orm';
import { db } from '@/db';
import { auditLog, projectSourceStrings, semanticTranslationMemory, translations } from '@/db/schema';
import { EMBEDDING_VECTOR_DIMENSIONS } from '@/lib/embedding-config';
import {
  bulkDeleteSemanticMemoryByTestScopePrefix,
  bulkDeleteSemanticMemoryRecords,
  deleteSemanticMemoryRecord,
  removeSemanticMemoryByTranslationId,
  syncSemanticMemoryForTranslation,
} from '@/services/semantic-memory.service';
import { registerTestDatabaseHooks } from './harness';
import { seedProject, seedProjectFile, seedTranslations, spend } from './seed';

// The runner sets SKIP_ENV_VALIDATION, so lib/env.ts hands back raw process.env and the service reads it at call time.
process.env.OLLAMA_EMBED_MODEL = 'stub-embed';
process.env.OLLAMA_TIMEOUT_MS = '10000';

const embedded: string[] = [];
let embeddingStatus = 200;
const server = createServer((request, response) => {
  let body = '';
  request.on('data', (chunk) => (body += chunk));
  request.on('end', () => {
    embedded.push(JSON.parse(body).input);
    response.statusCode = embeddingStatus;
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ embeddings: [Array(EMBEDDING_VECTOR_DIMENSIONS).fill(0.5)] }));
  });
});
before(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  process.env.OLLAMA_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

registerTestDatabaseHooks();

/** Approved translations with one memory row each. */
async function seedMemory(rows: Array<{ englishText: string; sourceScopeKey?: string; sourceLabel?: string; projectId?: string }>) {
  const seeded = await seedTranslations(rows.map((row) => ({ ...row, status: 'approved' as const })));
  spend(rows.length);
  return db
    .insert(semanticTranslationMemory)
    .values(
      seeded.map(({ id, instanceId, englishText, vietnameseText, projectId, sourceScopeKey, sourceLabel }) => ({
        translationId: id, instanceId, englishText, vietnameseText, projectId, sourceScopeKey, sourceLabel,
        embeddingModel: 'stub-embed', sourceHash: `hash-${id}`,
      }))
    )
    .returning();
}
const memoryTexts = async () =>
  (await db.select().from(semanticTranslationMemory).orderBy(asc(semanticTranslationMemory.id))).map((row) => row.englishText);
// The services read the rows without an order, so the lists are compared sorted.
const sorted = <T extends number | string>(values: T[]) => values.toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0));
const audits = async () =>
  (await db.select().from(auditLog).orderBy(asc(auditLog.id))).map(({ action, entityType, entityId, details, performedBy }) => ({
    action,
    entityType,
    entityId,
    details: Object.fromEntries(
      Object.entries(details as Record<string, unknown>).map(([key, value]) => [key, Array.isArray(value) ? sorted(value) : value])
    ),
    performedBy,
  }));

test('sync indexes an approved row once, updates it after an edit and removes it when it is not approved any more', async () => {
  const project = await seedProject();
  const file = await seedProjectFile(project.id);
  const [row] = await seedTranslations([
    { projectId: project.id, fileId: file.id, status: 'approved', englishText: ' Hello ', vietnameseText: ' Xin chào ', dlcTag: 'BASE_GAME' },
  ]);
  // The current source text differs from the English text the row was imported with: the memory holds the current one.
  spend(1);
  await db.insert(projectSourceStrings).values({
    projectId: project.id, fileId: file.id, instanceId: row.instanceId, instanceIdShort: row.instanceId.slice(-8), sourceLocale: 'English',
    text: 'Hello there', contentHash: 'source-hash', sourceScopeKind: row.sourceScopeKind, sourceScopeKey: row.sourceScopeKey,
  });
  embedded.length = 0;

  assert.deepEqual(await syncSemanticMemoryForTranslation(row.id), { action: 'indexed' });
  assert.deepEqual(await syncSemanticMemoryForTranslation(row.id), { action: 'skipped' });
  assert.deepEqual(embedded, ['Hello there']);
  const [memory] = await db.select().from(semanticTranslationMemory);
  assert.deepEqual(
    [memory.translationId, memory.englishText, memory.vietnameseText, memory.projectId, memory.fileId, memory.embeddingModel, memory.embedding?.length],
    [row.id, 'Hello there', 'Xin chào', project.id, file.id, 'stub-embed', EMBEDDING_VECTOR_DIMENSIONS]
  );

  await db.update(translations).set({ vietnameseText: 'Chào bạn' }).where(eq(translations.id, row.id));
  assert.deepEqual(await syncSemanticMemoryForTranslation(row.id), { action: 'indexed' });
  const updated = await db.select().from(semanticTranslationMemory);
  assert.deepEqual(updated.map((item) => [item.id, item.vietnameseText]), [[memory.id, 'Chào bạn']]);

  // On the translation, sync stamps the reviewed source and nothing else.
  const [translation] = await db.select().from(translations);
  assert.deepEqual(translation, {
    ...row,
    vietnameseText: 'Chào bạn',
    sourceTextAtLastReview: 'Hello there',
    sourceContentHashAtLastEdit: 'source-hash',
    updatedAt: translation.updatedAt,
  });

  await db.update(translations).set({ status: 'needs_review' }).where(eq(translations.id, row.id));
  assert.deepEqual(await syncSemanticMemoryForTranslation(row.id), { action: 'removed' });
  assert.deepEqual(await memoryTexts(), []);
  assert.deepEqual(await syncSemanticMemoryForTranslation(999), { action: 'removed' });
});

test('sync without a text, a model or a working embedding server', async () => {
  const [memory] = await seedMemory([{ englishText: 'One' }]);
  const { translationId } = memory;

  // A failed embedding is an error and keeps the old memory row.
  embeddingStatus = 500;
  try {
    await assert.rejects(syncSemanticMemoryForTranslation(translationId), { name: 'DatabaseError' });
  } finally {
    embeddingStatus = 200;
  }
  assert.deepEqual(await db.select().from(semanticTranslationMemory), [memory]);

  // Without a model the source snapshot is stamped, the memory row stays as it was.
  process.env.OLLAMA_EMBED_MODEL = '';
  try {
    await db.update(translations).set({ sourceTextAtLastReview: null });
    assert.deepEqual(await syncSemanticMemoryForTranslation(translationId), { action: 'skipped' });
  } finally {
    process.env.OLLAMA_EMBED_MODEL = 'stub-embed';
  }
  assert.deepEqual(await db.select().from(semanticTranslationMemory), [memory]);
  assert.equal((await db.select().from(translations))[0].sourceTextAtLastReview, 'One');

  await db.update(translations).set({ vietnameseText: '  ' });
  assert.deepEqual(await syncSemanticMemoryForTranslation(translationId), { action: 'removed' });
  assert.deepEqual(await memoryTexts(), []);
});

test('remove by translation id deletes that row only', async () => {
  const [first] = await seedMemory([{ englishText: 'One' }, { englishText: 'Two' }]);
  await removeSemanticMemoryByTranslationId(first.translationId);
  assert.deepEqual(await memoryTexts(), ['Two']);
  assert.deepEqual(await audits(), []);
});

test('deleting one record writes an audit entry; an unknown id fails and writes nothing', async () => {
  const [first] = await seedMemory([{ englishText: 'One' }, { englishText: 'Two' }]);
  assert.deepEqual(await deleteSemanticMemoryRecord({ memoryId: first.id, deletedBy: 'admin@test' }), {
    id: first.id,
    translationId: first.translationId,
    englishText: 'One',
    vietnameseText: first.vietnameseText,
  });
  const entry = {
    action: 'workspace.memory.delete',
    entityType: 'semantic_translation_memory',
    entityId: first.id,
    details: { translationId: first.translationId, englishText: 'One' },
    performedBy: 'admin@test',
  };
  assert.deepEqual(await audits(), [entry]);
  await assert.rejects(deleteSemanticMemoryRecord({ memoryId: 999, deletedBy: 'admin@test' }), { name: 'NotFoundError' });
  assert.deepEqual(await memoryTexts(), ['Two']);
  assert.deepEqual(await audits(), [entry]);
});

test('bulk delete removes the known ids once and ignores the rest', async () => {
  const [first, second] = await seedMemory([{ englishText: 'One' }, { englishText: 'Two' }, { englishText: 'Three' }]);
  const result = await bulkDeleteSemanticMemoryRecords({ memoryIds: [first.id, first.id, second.id, 999, 0, -1], deletedBy: 'admin@test' });
  assert.deepEqual({ ...result, deletedIds: sorted(result.deletedIds) }, { deletedIds: [first.id, second.id], deletedCount: 2 });
  assert.deepEqual(await memoryTexts(), ['Three']);
  assert.deepEqual(await audits(), [
    {
      action: 'workspace.memory.bulk_delete',
      entityType: 'semantic_translation_memory',
      entityId: null,
      details: { deletedIds: [first.id, second.id], deletedCount: 2, translationIds: [first.translationId, second.translationId] },
      performedBy: 'admin@test',
    },
  ]);

  assert.deepEqual(await bulkDeleteSemanticMemoryRecords({ memoryIds: [999], deletedBy: 'admin@test' }), { deletedIds: [], deletedCount: 0 });
  assert.equal((await audits()).length, 1);
});

test('the test-scope cleanup takes the prefix literally: its underscore is not a wildcard', async () => {
  const testProject = await seedProject({ name: 'E2E_project' });
  const project = await seedProject({ name: 'E2Ex project' });
  const seeded = await seedMemory([
    { englishText: 'by project', projectId: testProject.id },
    { englishText: 'by scope', sourceScopeKey: 'E2E_scope' },
    { englishText: 'by label', sourceLabel: 'E2E_label' },
    { englishText: 'keep project', projectId: project.id },
    { englishText: 'keep scope', sourceScopeKey: 'E2Exscope' },
    { englishText: 'keep label', sourceLabel: 'my E2E_label' },
  ]);
  const result = await bulkDeleteSemanticMemoryByTestScopePrefix({ scopePrefix: 'E2E_', deletedBy: 'admin@test' });
  const deleted = seeded.slice(0, 3);
  const deletedIds = deleted.map((row) => row.id);
  assert.deepEqual({ ...result, deletedIds: sorted(result.deletedIds) }, { deletedIds, deletedCount: 3, scopePrefix: 'E2E_' });
  assert.deepEqual(await memoryTexts(), ['keep project', 'keep scope', 'keep label']);
  assert.deepEqual(await audits(), [
    {
      action: 'workspace.memory.bulk_delete_test_scope',
      entityType: 'semantic_translation_memory',
      entityId: null,
      details: {
        deletedIds,
        deletedCount: 3,
        scopePrefix: 'E2E_',
        translationIds: deleted.map((row) => row.translationId),
        projectNames: ['E2E_project'],
        sourceScopeKeys: sorted(['BASE_GAME', 'E2E_scope']),
      },
      performedBy: 'admin@test',
    },
  ]);
});
