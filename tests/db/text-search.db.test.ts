// Text search on seed rows: the dictionary, the workspace list and the translation memory find what was typed,
// wildcards included.
import assert from 'node:assert/strict';
import test from 'node:test';
import { db } from '@/db';
import { and, asc, eq } from 'drizzle-orm';
import { lot51StringSources, projectFiles, semanticTranslationMemory, translations } from '@/db/schema';
import { searchDictionary } from '@/services/dictionary.service';
import { listSemanticMemoryRecords } from '@/services/semantic-memory.service';
import { countWorkspaceStrings, listWorkspaceStrings } from '@/services/workspace.service';
import { resolveWorkspaceAssignment } from '@/services/workspace/assignment';
import {
  buildVanillaSourceFileJoin,
  buildVanillaSourceWhereClause,
  buildVanillaTargetJoinForSource,
  buildWorkspaceApprovedSearchWhere,
  findSearchSourceIds,
} from '@/services/workspace/filters-sql';
import { registerTestDatabaseHooks } from './harness';
import { seedProject, seedProjectFile, seedTranslations } from './seed';

registerTestDatabaseHooks();

const texts = async (q?: string) => (await searchDictionary({ q })).items.map((item) => item.text);

test('dictionary search: literal wildcards, decomposed Vietnamese, keys, and the filter lists', async () => {
  const rows = [
    { instanceId: '0x0000A001', pack: 'EP01', lang: 'English', value: 'Donate 1000 now' },
    { instanceId: '0x0000A002', pack: 'EP01', lang: 'English', value: 'Give 100% to family' },
    { instanceId: '0x0000A003', pack: 'BASE_GAME', lang: 'Vietnamese', value: 'Cả gia đình' },
    { instanceId: '0x0000A004', pack: 'GP02', lang: 'English', value: 'snake_case' },
  ];
  await db.insert(lot51StringSources).values(
    rows.map((row) => ({ ...row, instanceIdShort: row.instanceId.slice(-8), contentHash: row.instanceId, sourceHash: row.instanceId }))
  );

  assert.deepEqual(await texts('100%'), ['Give 100% to family']);
  assert.deepEqual(await texts('e_c'), ['snake_case']);
  // As a wildcard, `_` would match "family".
  assert.deepEqual(await texts('a_i'), []);
  assert.deepEqual(await texts('gia đình'.normalize('NFD')), ['Cả gia đình']);
  assert.deepEqual(await texts('FAMILY'), ['Give 100% to family']);
  // A key is found with and without 0x, whole or in part.
  assert.deepEqual(await texts('0x0000A003'), ['Cả gia đình']);
  assert.deepEqual(await texts('0000a004'), ['snake_case']);
  assert.equal((await texts('A00')).length, 4);

  // The filter lists cover the whole dictionary, not the matches.
  const result = await searchDictionary({ q: 'snake' });
  assert.equal(result.total, 1);
  assert.deepEqual([...result.availableFilters.locales].sort(), ['English', 'Vietnamese']);
  assert.deepEqual([...result.availableFilters.packs].sort(), ['BASE_GAME', 'EP01', 'GP02']);
});

test('dictionary search counts matches up to a limit and says so', async () => {
  await db.insert(lot51StringSources).values(
    ['Cans', 'Fans', 'Mans', 'Pans', 'Dogs'].map((value, index) => ({
      instanceId: `0x0000B00${index}`, instanceIdShort: `0000B00${index}`, pack: 'EP01', lang: 'English', value,
      contentHash: value, sourceHash: value,
    }))
  );
  const counted = async (options: Parameters<typeof searchDictionary>[0]) => {
    const { items, total, totalCapped, totalPages, hasMore } = await searchDictionary(options);
    return [items.length, total, totalCapped, totalPages, hasMore];
  };

  assert.deepEqual(await counted({ q: 'ans', limit: 2, countLimit: 3 }), [2, 3, true, 2, true]);
  assert.deepEqual(await counted({ q: 'ans', limit: 2, page: 2, countLimit: 3 }), [2, 3, true, 2, false]);
  assert.deepEqual(await counted({ q: 'ans', limit: 2, countLimit: 4 }), [2, 4, false, 2, true]);
  // Without a search text the whole table is counted: that is fast.
  assert.deepEqual(await counted({ limit: 2, countLimit: 3 }), [2, 5, false, 3, true]);
});

test('an empty dictionary has no filters', async () => {
  const result = await searchDictionary();
  assert.deepEqual([result.total, result.availableFilters], [0, { locales: [], packs: [] }]);
});

test('workspace search: literal wildcards and decomposed Vietnamese', async () => {
  const project = await seedProject({ kind: 'mod' });
  const file = await seedProjectFile(project.id, { sourceScopeKind: 'mod_file', sourceScopeKey: 'mod-a.package' });
  const scope = { projectId: project.id, fileId: file.id, sourceScopeKind: 'mod_file' as const, sourceScopeKey: 'mod-a.package' };
  await seedTranslations([
    { ...scope, status: 'approved', englishText: 'Donate 1000 now', vietnameseText: 'Quyên góp 1000' },
    { ...scope, status: 'approved', englishText: 'Give 100%', vietnameseText: 'Dành 100% cho gia đình' },
  ]);
  const search = async (text: string) =>
    (await listWorkspaceStrings({ fileId: file.id, editorId: 'editor@test', limit: 10, search: text })).data.map((row) => row.englishText);

  assert.deepEqual(await search('100%'), ['Give 100%']);
  assert.deepEqual(await search('gia đình'.normalize('NFD')), ['Give 100%']);
  assert.deepEqual(await search('_'), []);
});

test('vanilla workspace search: the id lookup keeps the rows of the full condition, whichever column matches', async () => {
  const project = await seedProject();
  const file = await seedProjectFile(project.id, { sourceScopeKey: 'BASE_GAME' });
  // One row per searched column: a column missing from the lookup drops its row.
  const plain = { status: 'approved' as const, englishText: 'Plain', vietnameseText: 'Thường' };
  const cases = [
    { value: 'Moonstone ring' },
    { target: { ...plain, stringKey: 'key_moonstone' } },
    { target: { ...plain, englishText: 'Old MOONSTONE text' } },
    { target: { ...plain, vietnameseText: 'Đá moonstone' } },
    { target: { ...plain, aiSuggestion: 'moonstone gợi ý' } },
    { target: { ...plain, candidates: ['Một', 'moonstone'] } },
    { instanceId: '0xMOONSTONE' },
    // Never listed: no match, another language, and a match only in a translation to another locale.
    { value: 'Sunstone' },
    { value: 'Moonstone Ring', lang: 'French' },
    { target: { ...plain, targetLocale: 'Thai', vietnameseText: 'moonstone' } },
    // The approved list also searches the translation's own instance id.
    { target: { ...plain, instanceId: '0xMOONSTONE2' } },
  ];
  const sources = await db.insert(lot51StringSources).values(cases.map((item, index) => ({
    instanceId: item.instanceId ?? `0x0000C00${index}`, instanceIdShort: `0000C00${index}`, pack: 'BASE_GAME',
    lang: item.lang ?? 'English', value: item.value ?? 'Plain', contentHash: `c${index}`, sourceHash: `s${index}`,
  }))).returning();
  const inFile = { projectId: project.id, fileId: file.id };
  await seedTranslations([
    ...cases.flatMap(({ target }, index) => (target ? [{ ...inFile, sourceId: sources[index].id, instanceId: sources[index].instanceId, ...target }] : [])),
    // Approved rows are listed from the translation side, also without a source.
    { ...inFile, ...plain, instanceId: '0x0000C0AA', vietnameseText: 'moonstone không nguồn' },
  ]);

  const resolvedScope = await resolveWorkspaceAssignment({ fileId: file.id });
  const ids = (rows: Array<{ sourceId: string | null }>) => rows.map((row) => row.sourceId);
  const expectedHits: Record<string, [number, number]> = {
    moonstone: [7, 7], MoonStone: [7, 7], 'đá moon': [1, 1], stone: [8, 7], 'nguồn': [0, 1], nothing: [0, 0],
    // No lookup for these: too short, and hex digits only.
    mo: [7, 7], c00: [10, 5],
  };
  for (const [search, [all, approved]] of Object.entries(expectedHits)) {
    const full = await db.select({ sourceId: lot51StringSources.id }).from(lot51StringSources)
      .innerJoin(projectFiles, buildVanillaSourceFileJoin(resolvedScope))
      .leftJoin(translations, buildVanillaTargetJoinForSource(resolvedScope))
      .where(buildVanillaSourceWhereClause({ resolvedScope, sourceLangs: ['English'], search }))
      .orderBy(asc(lot51StringSources.pack), asc(lot51StringSources.instanceId), asc(lot51StringSources.id));
    const listed = await listWorkspaceStrings({ fileId: file.id, limit: 50, search });
    assert.deepEqual(ids(listed.data), ids(full), search);
    assert.deepEqual(ids((await listWorkspaceStrings({ fileId: file.id, limit: 50, search, deferCounts: true })).data), ids(full), search);
    assert.deepEqual([full.length, listed.filteredTotal], [all, all], search);
    assert.equal((await countWorkspaceStrings({ fileId: file.id, search })).filteredTotal, all, search);

    const fullApproved = await db.select({ sourceId: translations.sourceId }).from(translations)
      .leftJoin(lot51StringSources, eq(translations.sourceId, lot51StringSources.id))
      .where(and(eq(translations.targetLocale, 'Vietnamese'), buildWorkspaceApprovedSearchWhere(search)))
      .orderBy(asc(translations.sourceScopeKey), asc(translations.instanceId), asc(translations.id));
    const listedApproved = await listWorkspaceStrings({ fileId: file.id, limit: 50, status: 'approved', search });
    assert.deepEqual(ids(listedApproved.data), ids(fullApproved), search);
    assert.deepEqual([fullApproved.length, listedApproved.filteredTotal], [approved, approved], search);
  }

  assert.deepEqual(await findSearchSourceIds('nothing'), []);
  assert.equal(await findSearchSourceIds('mo'), null);
  assert.equal(await findSearchSourceIds('c00'), null);
  assert.equal(await findSearchSourceIds('moonstone', db, 3), null);
});

test('translation memory search: literal wildcards and decomposed Vietnamese', async () => {
  const rows = await seedTranslations([
    { status: 'approved', englishText: 'Donate 1000 now', vietnameseText: 'Quyên góp 1000' },
    { status: 'approved', englishText: 'Give 100%', vietnameseText: 'Dành 100% cho gia đình' },
  ]);
  await db.insert(semanticTranslationMemory).values(
    rows.map(({ id, instanceId, englishText, vietnameseText }) => ({
      translationId: id, instanceId, englishText, vietnameseText, embeddingModel: 'none', sourceHash: `hash-${id}`,
    }))
  );
  const search = async (q: string) => {
    const { data, total } = await listSemanticMemoryRecords({ q });
    assert.equal(total, data.length);
    return data.map((row) => row.englishText);
  };

  assert.deepEqual(await search('100%'), ['Give 100%']);
  assert.deepEqual(await search('gia đình'.normalize('NFD')), ['Give 100%']);
  assert.deepEqual(await search('_'), []);
  assert.deepEqual(await search('donate'), ['Donate 1000 now']);
});
