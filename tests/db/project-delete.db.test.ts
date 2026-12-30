// Mod-project delete characterization (W3-12): `deleteProjectCascade` (services/project.service.ts, behind
// `DELETE /api/projects/[projectId]`) on a seeded mod project with two files and one translation per status, each with
// a version row, a suggestion and a semantic-memory row, next to a second mod project that must stay untouched. Today's outcome
// (approved and human_edited rows deleted too, no archive), the route success response and its refusals are recorded from unchanged code in
// tests/fixtures/project-delete.expected.json; W8-14 changes the delete, and its fixture diff is the review item.
// Regenerate the fixture (only when a reviewed behaviour change requires it):
//   UPDATE_PROJECT_DELETE_FIXTURE=1 npm run test:db
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { asc } from 'drizzle-orm';
import { NextRequest } from 'next/server';
import { db } from '@/db';
import {
  auditLog,
  projectFiles,
  projectSourceStrings,
  projects,
  semanticTranslationMemory,
  translationSuggestions,
  translations,
  translationVersions,
} from '@/db/schema';
import { DELETE } from '@/app/api/projects/[projectId]/route';
import { deleteProjectCascade } from '@/services/project.service';
import { signedInHeaders } from '../_lib/signed-in';
import { registerTestDatabaseHooks } from './harness';
import { recordQueuedJobs } from './queue-recorder';
import { seedProject, seedProjectFile, seedTranslations } from './seed';
import { SEED_EDITED_AT, SEED_EDITED_BY } from './seed-translation-statuses';
import { TRANSLATION_STATUSES } from '@/types';

registerTestDatabaseHooks();

const FIXTURE = 'tests/fixtures/project-delete.expected.json';
const UPDATE = process.env.UPDATE_PROJECT_DELETE_FIXTURE === '1';
const MISSING_PROJECT_ID = '00000000-0000-4000-8000-000000000000';

/**
 * One project with two files, one source string per file and one translation per status (spread over both files),
 * each translation with a version, suggestion and memory row.
 */
async function seedProjectRows(label: string, kind: 'mod' | 'vanilla') {
  const project = await seedProject({ kind, key: `${label}-key`, name: `Project ${label}` });
  const seedFile = (n: number) =>
    seedProjectFile(project.id, {
      slug: `${label}-file-${n}`,
      title: `File ${label} ${n}`,
      sourceScopeKind: 'mod_file',
      sourceScopeKey: `${label}-scope-${n}`,
    });
  // In turn, so the file ids follow the slugs.
  const files = [await seedFile(1), await seedFile(2)];
  await db.insert(projectSourceStrings).values(
    [1, 2].map((n) => ({
      projectId: project.id,
      fileId: files[n - 1].id,
      instanceId: `0x${label}000${n}`,
      instanceIdShort: `${label}000${n}`,
      sourceLocale: 'en',
      text: `Source ${label} ${n}`,
      contentHash: `hash-${label}-${n}`,
      sourceScopeKind: 'mod_file' as const,
      sourceScopeKey: files[n - 1].sourceScopeKey,
    })),
  );
  const rows = await seedTranslations(
    TRANSLATION_STATUSES.map((status, i) => ({
      projectId: project.id,
      fileId: files[i % 2].id,
      instanceId: `0x${label}-${status}`,
      englishText: `English ${label} ${status}`,
      sourceScopeKind: 'mod_file' as const,
      sourceScopeKey: files[i % 2].sourceScopeKey,
      status,
      vietnameseText: `Bản dịch ${label} ${status}`,
      lastEditedBy: SEED_EDITED_BY,
      lastEditedAt: SEED_EDITED_AT,
    })),
  );
  await db.insert(translationVersions).values(
    rows.map((row) => ({
      translationId: row.id,
      version: row.version,
      vietnameseText: row.vietnameseText!,
      editedBy: SEED_EDITED_BY,
      createdAt: SEED_EDITED_AT,
    })),
  );
  await db.insert(translationSuggestions).values(
    rows.map((row) => ({ translationId: row.id, suggestedText: `Gợi ý ${label} ${row.status}`, source: 'ai' as const })),
  );
  await db.insert(semanticTranslationMemory).values(
    rows.map((row) => ({
      translationId: row.id,
      instanceId: row.instanceId,
      englishText: row.englishText,
      vietnameseText: row.vietnameseText!,
      projectId: project.id,
      fileId: row.fileId,
      projectKind: kind,
      // Set explicitly: the fresh migration replay has no default here (W0-08b gap), live has 'BASE_GAME'.
      sourceScopeKind: 'mod_file' as const,
      sourceScopeKey: row.sourceScopeKey,
      embeddingModel: 'test-model',
      sourceHash: `hash-${label}-${row.status}`,
    })),
  );
  return { project, files };
}

async function readTables() {
  return {
    projects: await db.select().from(projects).orderBy(asc(projects.key)),
    projectFiles: await db.select().from(projectFiles).orderBy(asc(projectFiles.slug)),
    projectSourceStrings: await db.select().from(projectSourceStrings).orderBy(asc(projectSourceStrings.instanceId)),
    translations: await db.select().from(translations).orderBy(asc(translations.id)),
    translationVersions: await db.select().from(translationVersions).orderBy(asc(translationVersions.id)),
    translationSuggestions: await db.select().from(translationSuggestions).orderBy(asc(translationSuggestions.id)),
    semanticTranslationMemory: await db.select().from(semanticTranslationMemory).orderBy(asc(semanticTranslationMemory.id)),
    auditLog: await db.select().from(auditLog).orderBy(asc(auditLog.id)),
  };
}

const ISO_TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SEEDED_TIME = SEED_EDITED_AT.toISOString();

// Stable form for the fixture: the seeded time stays, any other time becomes '<now>', seeded ids get names and any
// other uuid (source strings) becomes '<uuid>'.
function normalize(value: unknown, ids: Map<string, string>): unknown {
  if (value instanceof Date) value = value.toISOString();
  if (typeof value === 'string') {
    if (ids.has(value)) return ids.get(value);
    if (UUID.test(value)) return '<uuid>';
    return value.replace(ISO_TIME, (time) => (time === SEEDED_TIME ? time : '<now>'));
  }
  if (Array.isArray(value)) return value.map((item) => normalize(item, ids));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, normalize(item, ids)]));
  }
  return value;
}

/** Per table, how many rows each project holds (translation statuses for `translations`). */
async function countsByProject(names: Map<string, string>) {
  const tables = await readTables();
  const name = (projectId: string | null) => (projectId && names.get(projectId)) ?? `${projectId}`;
  const tally = (rows: Array<{ projectId: string | null }>) => {
    const counts: Record<string, number> = {};
    for (const row of rows) counts[name(row.projectId)] = (counts[name(row.projectId)] ?? 0) + 1;
    return counts;
  };
  const projectOfTranslation = new Map(tables.translations.map((row) => [row.id, row.projectId]));
  const viaTranslation = (rows: Array<{ translationId: number }>) =>
    tally(rows.map((row) => ({ projectId: projectOfTranslation.get(row.translationId) ?? null })));
  const statuses: Record<string, string[]> = {};
  for (const row of tables.translations) (statuses[name(row.projectId)] ??= []).push(row.status);
  return {
    projects: tally(tables.projects.map((row) => ({ projectId: row.id }))),
    projectFiles: tally(tables.projectFiles),
    projectSourceStrings: tally(tables.projectSourceStrings),
    translationStatuses: statuses,
    translationVersions: viaTranslation(tables.translationVersions),
    translationSuggestions: viaTranslation(tables.translationSuggestions),
    semanticTranslationMemory: tally(tables.semanticTranslationMemory),
  };
}

async function callDelete(projectId: string) {
  const response = await DELETE(
    new NextRequest(`http://localhost/api/projects/${projectId}`, { method: 'DELETE', headers: { ...(await signedInHeaders()), 'x-editor-id': 'tester' } }),
    { params: Promise.resolve({ projectId }) },
  );
  return { status: response.status, body: await response.text() };
}

// The read keeps a path literal for the text-assert ratchet; this keeps it on the same file as the write.
assert.equal(FIXTURE, 'tests/fixtures/project-delete.expected.json');
const fixture = UPDATE ? undefined : JSON.parse(readFileSync('tests/fixtures/project-delete.expected.json', 'utf8'));
const recorded: Record<string, unknown> = {};
const CASES = ['delete', 'deleteThroughRoute', 'refuseMissingProject', 'refuseVanillaProject'];

after(() => {
  if (!UPDATE) return;
  // A filtered run would drop the cases that did not run from the fixture.
  const missing = CASES.filter((name) => !(name in recorded));
  if (missing.length) throw new Error(`fixture not written, cases not run: ${missing.join(', ')}`);
  writeFileSync(FIXTURE, `${JSON.stringify({ wave: 'W3-12', ...Object.fromEntries(CASES.map((name) => [name, recorded[name]])) }, null, 2)}\n`);
});

function check(name: string, outcome: unknown, ids: Map<string, string>) {
  // Through JSON, as the fixture is.
  recorded[name] = JSON.parse(JSON.stringify(normalize(outcome, ids)));
  if (!UPDATE) assert.deepEqual(recorded[name], fixture[name]);
}

test('deleteProjectCascade removes every row of the mod project, approved and human_edited included, and only that project', async () => {
  const doomed = await seedProjectRows('doomed', 'mod');
  const kept = await seedProjectRows('kept', 'mod');
  const names = new Map([[doomed.project.id, '<project-doomed>'], [kept.project.id, '<project-kept>']]);
  const ids = new Map([
    ...names,
    ...[doomed, kept].flatMap(({ files }, p) => files.map((file, f) => [file.id, `<file-${p ? 'kept' : 'doomed'}-${f + 1}>`] as const)),
  ]);
  const before = await countsByProject(names);
  const keptBefore = await readTables();

  const returns = await deleteProjectCascade({ projectId: doomed.project.id, deletedBy: 'tester' });

  const tables = await readTables();
  check('delete', {
    returns,
    countsBefore: before,
    countsAfter: await countsByProject(names),
    rowsLeft: { ...tables, auditLog: undefined },
    auditLog: tables.auditLog,
    queuedJobs: await recordQueuedJobs(),
  }, ids);
  // Rows left are unchanged byte for byte (which rows are left is pinned by countsAfter).
  for (const table of Object.keys(keptBefore) as Array<keyof typeof keptBefore>) {
    if (table === 'auditLog') continue;
    const left = new Set(tables[table].map((row) => row.id));
    assert.deepEqual(tables[table], keptBefore[table].filter((row) => left.has(row.id)), `${table} rows left changed`);
  }
  assert.deepEqual((await countsByProject(names)).translationStatuses, { '<project-kept>': [...TRANSLATION_STATUSES] });
});

// The route's success bytes, so a later change to the DELETE contract (W8-14 confirmation token) diffs against them.
test('DELETE deletes a mod project and returns the cascade summary', async () => {
  const doomed = await seedProjectRows('route', 'mod');
  const response = await callDelete(doomed.project.id);
  assert.equal((await readTables()).projects.length, 0);
  check('deleteThroughRoute', { ...response, body: response.body.replaceAll(doomed.project.id, '<project-route>') }, new Map());
});

test('DELETE refuses a missing project with 404 and deletes nothing', async () => {
  const kept = await seedProjectRows('kept', 'mod');
  const before = await readTables();
  const response = await callDelete(MISSING_PROJECT_ID);
  assert.deepEqual(await readTables(), before);
  check('refuseMissingProject', response, new Map([[kept.project.id, '<project-kept>']]));
});

test('DELETE refuses a non-mod project with 400 and deletes nothing', async () => {
  const vanilla = await seedProjectRows('vanilla', 'vanilla');
  const before = await readTables();
  const response = await callDelete(vanilla.project.id);
  assert.deepEqual(await readTables(), before);
  check('refuseVanillaProject', response, new Map([[vanilla.project.id, '<project-vanilla>']]));
});
