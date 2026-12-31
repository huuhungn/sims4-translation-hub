// listWorkspaceStrings and countWorkspaceStrings on seed rows (W3-03): row ids, order, displayStatus, paging cursors
// and totals for a mod file scope (translation rows) and a vanilla pack scope (dictionary source rows), plus one
// visibility-sorted page beside the default order. The visibility score itself is covered by workspace-visibility.
import assert from 'node:assert/strict';
import test from 'node:test';
import { db } from '@/db';
import { gameStringContexts, lot51StringSources, translationSuggestions } from '@/db/schema';
import { countWorkspaceStrings, listWorkspaceStrings } from '@/services/workspace.service';
import { registerTestDatabaseHooks } from './harness';
import { seedProject, seedProjectFile, seedTranslations } from './seed';

registerTestDatabaseHooks();

const EDITOR = 'editor@test';
const hexKey = (n: number) => `0x${n.toString(16).toUpperCase().padStart(8, '0')}`;
const summary = (rows: Array<{ id: string; displayStatus: string }>) => rows.map((row) => [row.id, row.displayStatus]);
const totals = (result: { total: number; scopeTotal: number; filteredTotal: number; emptyReason: string }) => ({
  total: result.total,
  scopeTotal: result.scopeTotal,
  filteredTotal: result.filteredTotal,
  emptyReason: result.emptyReason,
});

async function seedSources(rows: Array<{ instanceId: string; pack: string; value: string; lang?: string }>) {
  return await db
    .insert(lot51StringSources)
    .values(
      rows.map((row) => ({
        lang: 'English',
        ...row,
        instanceIdShort: row.instanceId.slice(-8),
        contentHash: `hash-${row.instanceId}`,
        sourceHash: `source-${row.instanceId}`,
      })),
    )
    .returning();
}

test('mod file scope: ids, id order, displayStatus, offset pages and counts', async () => {
  const project = await seedProject({ kind: 'mod' });
  const file = await seedProjectFile(project.id, { sourceScopeKind: 'mod_file', sourceScopeKey: 'mod-a.package' });
  const otherFile = await seedProjectFile(project.id, { sourceScopeKind: 'mod_file', sourceScopeKey: 'mod-b.package' });
  const scope = { projectId: project.id, fileId: file.id, sourceScopeKind: 'mod_file' as const, sourceScopeKey: 'mod-a.package' };
  const rows = await seedTranslations([
    { ...scope, status: 'pending', vietnameseText: '', englishText: 'Sul Sul!' },
    { ...scope, status: 'ai_translated', vietnameseText: 'Chào {0.SimFirstName}', englishText: 'Hello {0.SimFirstName}' },
    { ...scope, status: 'human_edited', vietnameseText: '{M0.}Anh ấy{F0.}Cô ấy đã về', englishText: '{M0.}He{F0.}She is home' },
    { ...scope, status: 'approved', vietnameseText: 'Lô đất', englishText: 'Lot' },
    { ...scope, status: 'needs_review', vietnameseText: 'Nghề nghiệp', englishText: 'Career' },
    { ...scope, status: 'rejected', vietnameseText: 'Sai', englishText: 'Wrong' },
    { ...scope, status: 'pending', vietnameseText: '', englishText: 'Draft only' },
    { ...scope, status: 'pending', vietnameseText: '', aiSuggestion: 'Gợi ý AI', englishText: 'AI only' },
    { projectId: project.id, fileId: otherFile.id, sourceScopeKind: 'mod_file', sourceScopeKey: 'mod-b.package', status: 'approved' },
  ]);
  // A ready human suggestion makes a row without text a draft.
  await db.insert(translationSuggestions).values({ translationId: rows[6].id, suggestedText: 'Bản nháp', source: 'human', createdBy: EDITOR });
  const ids = rows.map((row) => `target:${row.id}`);

  const all = await listWorkspaceStrings({ fileId: file.id, editorId: EDITOR, limit: 10 });
  assert.deepEqual(summary(all.data), [
    [ids[0], 'not_translated'],
    [ids[1], 'ai_suggested'],
    [ids[2], 'draft'],
    [ids[3], 'approved'],
    [ids[4], 'needs_review'],
    [ids[5], 'rejected'],
    [ids[6], 'draft'],
    [ids[7], 'ai_suggested'],
  ]);
  assert.equal(all.data[6].humanDraftText, 'Bản nháp');
  assert.deepEqual(totals(all), { total: 8, scopeTotal: 8, filteredTotal: 8, emptyReason: 'none' });
  assert.deepEqual([all.nextCursor, all.hasMore, all.totalPages], [null, false, 1]);

  const first = await listWorkspaceStrings({ fileId: file.id, editorId: EDITOR, limit: 3 });
  assert.deepEqual(first.data.map((row) => row.id), ids.slice(0, 3));
  assert.deepEqual([first.nextCursor, first.hasMore, first.totalPages], ['3', true, 3]);
  const second = await listWorkspaceStrings({ fileId: file.id, editorId: EDITOR, limit: 3, cursor: first.nextCursor! });
  assert.deepEqual(second.data.map((row) => row.id), ids.slice(3, 6));
  assert.equal(second.nextCursor, '6');

  const drafts = await listWorkspaceStrings({ fileId: file.id, editorId: EDITOR, status: 'human_edited' });
  assert.deepEqual(summary(drafts.data), [[ids[2], 'draft'], [ids[6], 'draft']]);
  assert.deepEqual(totals(drafts), { total: 2, scopeTotal: 8, filteredTotal: 2, emptyReason: 'none' });

  const searched = await listWorkspaceStrings({ fileId: file.id, editorId: EDITOR, search: 'simfirstname' });
  assert.deepEqual(searched.data.map((row) => row.id), [ids[1]]);

  assert.deepEqual(totals(await countWorkspaceStrings({ fileId: file.id, status: 'approved' })), {
    total: 1,
    scopeTotal: 8,
    filteredTotal: 1,
    emptyReason: 'none',
  });
  assert.deepEqual(totals(await countWorkspaceStrings({ fileId: file.id, status: 'needs_review', search: 'zzz' })), {
    total: 0,
    scopeTotal: 8,
    filteredTotal: 0,
    emptyReason: 'filtered',
  });
  const counted = await countWorkspaceStrings({ fileId: file.id, limit: 3 });
  assert.deepEqual([counted.total, counted.totalPages, counted.pageSize], [8, 3, 3]);
});

test('vanilla pack scope: source rows by pack and instance, source cursor, pack filter, approved rows and counts', async () => {
  const project = await seedProject();
  const baseFile = await seedProjectFile(project.id, { sourceScopeKey: 'BASE_GAME', title: 'Base Game' });
  const epFile = await seedProjectFile(project.id, { sourceScopeKey: 'EP01', title: 'Get to Work' });
  const [s3, s1, s2, e1] = await seedSources([
    { instanceId: hexKey(3), pack: 'BASE_GAME', value: 'Career' },
    { instanceId: hexKey(1), pack: 'BASE_GAME', value: 'Lot' },
    { instanceId: hexKey(2), pack: 'BASE_GAME', value: 'Hello {0.SimFirstName}' },
    { instanceId: hexKey(1), pack: 'EP01', value: 'Alien' },
  ]);
  const target = (source: typeof s1, fileId: string) => ({
    projectId: project.id,
    fileId,
    sourceId: source.id,
    instanceId: source.instanceId,
    sourceScopeKey: source.pack,
    englishText: source.value,
  });
  const [t1, t2, te] = await seedTranslations([
    { ...target(s1, baseFile.id), status: 'approved', vietnameseText: 'Lô đất', sourceContentHashAtLastEdit: s1.contentHash },
    { ...target(s2, baseFile.id), status: 'ai_translated', vietnameseText: 'Chào {0.SimFirstName}', sourceContentHashAtLastEdit: 'old-hash' },
    { ...target(e1, epFile.id), status: 'approved', vietnameseText: 'Người ngoài hành tinh' },
  ]);

  // Every pack of the project, ordered by pack, instance id, source id; a source without a target row is listed by
  // its source id.
  const all = await listWorkspaceStrings({ fileId: baseFile.id, limit: 10 });
  assert.deepEqual(summary(all.data), [
    [`target:${t1.id}`, 'approved'],
    [`target:${t2.id}`, 'ai_suggested'],
    [`source:${s3.id}`, 'not_translated'],
    [`target:${te.id}`, 'approved'],
  ]);
  assert.deepEqual(all.data.map((row) => row.sourceContentChanged), [false, true, false, false]);
  assert.deepEqual(totals(all), { total: 4, scopeTotal: 4, filteredTotal: 4, emptyReason: 'none' });

  const first = await listWorkspaceStrings({ fileId: baseFile.id, limit: 2 });
  assert.deepEqual(first.data.map((row) => row.id), [`target:${t1.id}`, `target:${t2.id}`]);
  assert.equal(first.hasMore, true);
  assert.deepEqual(JSON.parse(Buffer.from(first.nextCursor!, 'base64url').toString('utf8')), {
    pack: 'BASE_GAME',
    instanceId: hexKey(2),
    sourceId: s2.id,
  });
  const second = await listWorkspaceStrings({ fileId: baseFile.id, limit: 2, cursor: first.nextCursor! });
  assert.deepEqual(second.data.map((row) => row.id), [`source:${s3.id}`, `target:${te.id}`]);
  assert.deepEqual([second.nextCursor, second.hasMore], [null, false]);

  const ep = await listWorkspaceStrings({ fileId: baseFile.id, packs: ['EP01'] });
  assert.deepEqual(ep.data.map((row) => row.id), [`target:${te.id}`]);
  assert.deepEqual(totals(ep), { total: 1, scopeTotal: 1, filteredTotal: 1, emptyReason: 'none' });
  const none = await listWorkspaceStrings({ fileId: baseFile.id, packs: [] });
  assert.deepEqual([none.data.length, none.emptyReason], [0, 'truly_empty']);

  // The approved filter reads target rows first, ordered by source scope key, instance id, id.
  const approved = await listWorkspaceStrings({ fileId: baseFile.id, status: 'approved' });
  assert.deepEqual(summary(approved.data), [[`target:${t1.id}`, 'approved'], [`target:${te.id}`, 'approved']]);
  assert.deepEqual(totals(approved), { total: 2, scopeTotal: 2, filteredTotal: 2, emptyReason: 'none' });

  // A filtered list pages on the filtered rows by source cursor, without picking page source ids first.
  const searched = await listWorkspaceStrings({ fileId: baseFile.id, search: 'e', limit: 2 });
  assert.deepEqual(searched.data.map((row) => row.id), [`target:${t2.id}`, `source:${s3.id}`]);
  assert.deepEqual(JSON.parse(Buffer.from(searched.nextCursor!, 'base64url').toString('utf8')), {
    pack: 'BASE_GAME',
    instanceId: hexKey(3),
    sourceId: s3.id,
  });
  const searchedNext = await listWorkspaceStrings({ fileId: baseFile.id, search: 'e', limit: 2, cursor: searched.nextCursor! });
  assert.deepEqual(searchedNext.data.map((row) => row.id), [`target:${te.id}`]);
  assert.deepEqual([searchedNext.nextCursor, searchedNext.hasMore], [null, false]);

  const changed = await listWorkspaceStrings({ fileId: baseFile.id, sourceState: 'changed' });
  assert.deepEqual(changed.data.map((row) => row.id), [`target:${t2.id}`]);

  assert.deepEqual(totals(await countWorkspaceStrings({ fileId: baseFile.id })), {
    total: 4,
    scopeTotal: 4,
    filteredTotal: 4,
    emptyReason: 'none',
  });
  assert.deepEqual(totals(await countWorkspaceStrings({ fileId: baseFile.id, status: 'pending', packs: ['BASE_GAME'] })), {
    total: 1,
    scopeTotal: 3,
    filteredTotal: 1,
    emptyReason: 'none',
  });
});

test('vanilla pack scope: rows under another spelling of English are listed too, other languages are not', async () => {
  const project = await seedProject();
  const file = await seedProjectFile(project.id, { sourceScopeKey: 'BASE_GAME', title: 'Base Game' });
  const scope = { projectId: project.id, fileId: file.id, limit: 10 };
  const texts = async () => (await listWorkspaceStrings({ ...scope, editorId: EDITOR })).data.map((row) => row.sourceText);

  assert.deepEqual(await texts(), []);
  await seedSources([
    { instanceId: hexKey(2), pack: 'BASE_GAME', value: 'Career' },
    { instanceId: hexKey(3), pack: 'BASE_GAME', value: 'Carriera', lang: 'Italian' },
  ]);
  assert.deepEqual(await texts(), ['Career']);
  await seedSources([{ instanceId: hexKey(1), pack: 'BASE_GAME', value: 'Lot', lang: 'english' }]);
  assert.deepEqual(await texts(), ['Lot', 'Career']);
  assert.equal((await countWorkspaceStrings(scope)).filteredTotal, 2);
});

test('vanilla pack scope: one visibility-sorted page and its offset cursor beside the default order', async () => {
  const project = await seedProject();
  const { id: fileId } = await seedProjectFile(project.id, { sourceScopeKey: 'BASE_GAME' });
  const sources = await seedSources([
    { instanceId: hexKey(1), pack: 'BASE_GAME', value: 'A long note nobody reads.' }, // no game use
    { instanceId: hexKey(2), pack: 'BASE_GAME', value: 'Ask About Career' }, // a name
    { instanceId: hexKey(3), pack: 'BASE_GAME', value: 'Foo_EP03_Bar_01' }, // internal name
    { instanceId: hexKey(4), pack: 'BASE_GAME', value: 'You are pregnant!' }, // notification text
  ]);
  for (const [stringKey, field] of [
    [hexKey(2), 'display_name'],
    [hexKey(3), 'buff_name'],
    [hexKey(4), 'notification/text'],
  ]) {
    await db.insert(gameStringContexts).values({
      stringKey,
      contexts: [{ pack: 'BASE_GAME', kind: 'tuning', class: '', type: '', name: '', field }],
      gameVersion: 'test',
    });
  }
  const id = (n: number) => `source:${sources[n].id}`;

  const page = await listWorkspaceStrings({ fileId, sort: 'visibility', limit: 2 });
  assert.deepEqual(page.data.map((row) => row.id), [id(1), id(3)]);
  assert.deepEqual([page.nextCursor, page.hasMore], ['2', true]);
  const next = await listWorkspaceStrings({ fileId, sort: 'visibility', limit: 2, cursor: page.nextCursor! });
  assert.deepEqual(next.data.map((row) => row.id), [id(0), id(2)]);
  assert.deepEqual([next.nextCursor, next.hasMore], [null, false]);

  const stored = await listWorkspaceStrings({ fileId, limit: 2 });
  assert.deepEqual(stored.data.map((row) => row.id), [id(0), id(1)]);
  assert.equal(JSON.parse(Buffer.from(stored.nextCursor!, 'base64url').toString('utf8')).instanceId, hexKey(2));
});
