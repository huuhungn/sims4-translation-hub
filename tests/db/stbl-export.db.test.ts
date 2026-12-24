// STBL export characterization (W3-04): which rows the DB-backed export picks, read back from the bytes it writes.
// Approved-only, source lifecycle, empty-drop, duplicate keys, test mode, package and bundle instances and a mod
// override are recorded from today's code in tests/fixtures/stbl/expected-export.json, so any change is a review item.
// Regenerate the fixture (only when a reviewed behaviour change requires it):
//   UPDATE_STBL_EXPORT_FIXTURE=1 npm run test:db
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { db } from '@/db';
import { lot51StringSources, projectSourceStrings } from '@/db/schema';
import { writeStblPackage } from '@/lib/package-writer';
import { writeStbl } from '@/lib/stbl-writer';
import { hexKey, readPackageStbls, readStbl } from '@/scripts/release/package-readback';
import {
  exportWorkspaceModOverride,
  exportWorkspacePackage,
  exportWorkspacePackageBundle,
  exportWorkspaceStbl,
  preflightWorkspaceStbl,
} from '@/services/workspace.service';
import { registerTestDatabaseHooks } from './harness';
import { seedProject, seedProjectFile, seedTranslations, spend } from './seed';

registerTestDatabaseHooks();

const FIXTURE = 'tests/fixtures/stbl/expected-export.json';
const UPDATE = process.env.UPDATE_STBL_EXPORT_FIXTURE === '1';
// The path stays a literal: tests/text-assert-ratchet.test.ts counts a read through a variable as a production read.
const expected: Record<string, unknown> = JSON.parse(readFileSync('tests/fixtures/stbl/expected-export.json', 'utf8'));
const recorded: Record<string, unknown> = {};

// Fixed ids, so the package instance (a hash of project id and file slug) is pinned in the fixture.
const PROJECT_ID = '00000000-0000-4000-8000-000000000304';
const key = (n: number) => hexKey(n);

function check(name: string, actual: unknown) {
  recorded[name] = actual;
  if (!UPDATE) assert.deepEqual(actual, expected[name], name);
}

after(() => {
  if (UPDATE) {
    // Merge, so a filtered or partly failed run keeps the keys it did not record; drop a removed key by hand.
    writeFileSync(FIXTURE, `${JSON.stringify({ ...expected, ...recorded }, null, 2)}\n`);
    return;
  }
  assert.deepEqual(Object.keys(recorded).sort(), Object.keys(expected).sort(), 'fixture keys');
});

const strings = (map: Map<number, string>) => Object.fromEntries([...map].map(([k, text]) => [hexKey(k), text]));

function resources(binary: Uint8Array) {
  return readPackageStbls(binary).map((resource) => ({
    type: hexKey(resource.type),
    group: resource.group,
    instance: `0x${resource.instance.toString(16).toUpperCase().padStart(16, '0')}`,
    strings: strings(resource.strings),
  }));
}

// "_20261216" (export date) and "_g<version>" change from run to run.
const stableFilename = (filename: string) => filename.replace(/_\d{8}(_g[^-]+?)?(?=(-TEST)?\.package$)/, '_<stamp>');

async function errorOf(run: () => Promise<unknown>) {
  try {
    await run();
  } catch (error) {
    return { name: (error as Error).name, message: (error as Error).message };
  }
  throw new Error('Missing expected rejection');
}

type FileRow = Awaited<ReturnType<typeof seedProjectFile>>;

async function seedSources(
  file: FileRow,
  rows: Array<{ instanceId: string; text: string; scopeKey?: string; lifecycle?: string }>,
) {
  spend(rows.length);
  await db.insert(projectSourceStrings).values(
    rows.map((row) => ({
      projectId: file.projectId,
      fileId: file.id,
      instanceId: row.instanceId,
      instanceIdShort: row.instanceId.slice(-8),
      sourceLocale: 'English',
      text: row.text,
      contentHash: `hash-${row.instanceId}-${row.scopeKey ?? file.sourceScopeKey}`,
      sourceScopeKind: file.sourceScopeKind,
      sourceScopeKey: row.scopeKey ?? file.sourceScopeKey,
      sourceLifecycle: row.lifecycle ?? 'active',
    })),
  );
}

async function seedLot51(instanceId: string, value: string, lifecycle: string) {
  spend(1);
  const [row] = await db
    .insert(lot51StringSources)
    .values({
      instanceId,
      instanceIdShort: instanceId.slice(-8),
      value,
      pack: 'BASE_GAME',
      lang: 'English',
      contentHash: `hash-${instanceId}`,
      sourceHash: `source-${instanceId}`,
      sourceLifecycle: lifecycle,
    })
    .returning();
  return row;
}

test('the export takes approved rows with an active source, drops empty text and pins test mode and instances', async () => {
  const project = await seedProject({ id: PROJECT_ID, key: 'w304', name: 'W3-04' });
  const packA = await seedProjectFile(project.id, { slug: 'w304-pack-a', title: 'Pack A' });
  const packC = await seedProjectFile(project.id, { slug: 'w304-pack-c', title: 'Pack C', sourceScopeKey: 'EP01' });
  const packEmpty = await seedProjectFile(project.id, { slug: 'w304-pack-empty', title: 'Pack Empty', sourceScopeKey: 'EP02' });

  const inA = (n: number, status: 'approved' | 'pending' | 'human_edited', vietnameseText: string, extra = {}) => ({
    projectId: project.id,
    fileId: packA.id,
    instanceId: key(n),
    englishText: `English ${n}`,
    status,
    vietnameseText,
    ...extra,
  });
  const lot51Active = await seedLot51(key(0x0a), 'Go {0.SimFirstName}', 'active');
  const lot51Missing = await seedLot51(key(0x0b), 'Old source', 'missing');
  await seedTranslations([
    inA(0x01, 'approved', 'Xin chào {0.SimFirstName}', { englishText: 'Hello {0.SimFirstName}' }),
    inA(0x02, 'approved', 'Dòng một của {0.SimPronounObjective}\nDòng hai'),
    inA(0x03, 'pending', 'Chưa duyệt'),
    inA(0x04, 'human_edited', 'Người sửa, chưa duyệt'),
    inA(0x05, 'approved', 'Nguồn đã mất (missing)'),
    inA(0x06, 'approved', 'Nguồn đã gỡ (retired)'),
    inA(0x07, 'approved', 'Không có nguồn'),
    inA(0x08, 'approved', 'Nguồn ở phạm vi khác'),
    inA(0x09, 'approved', '   '),
    // english_text says "Go" but the current lot51 source has a token: preflight compares with the current source.
    inA(0x0a, 'approved', 'Đi', { englishText: 'Go', sourceId: lot51Active.id }),
    // A linked lot51 source decides alone: its project source string below is active, the lot51 row is missing.
    inA(0x0b, 'approved', 'Nguồn lot51 đã mất', { sourceId: lot51Missing.id }),
    { projectId: project.id, fileId: packC.id, instanceId: key(0x21), status: 'approved', vietnameseText: 'Gói C', sourceScopeKey: 'EP01' },
    { projectId: project.id, fileId: packEmpty.id, instanceId: key(0x31), status: 'pending', sourceScopeKey: 'EP02' },
  ]);
  await seedSources(packA, [
    { instanceId: key(0x01), text: 'Hello {0.SimFirstName}' },
    { instanceId: key(0x02), text: 'Line one of {0.SimPronounObjective}\nLine two' },
    { instanceId: key(0x03), text: 'Pending' },
    { instanceId: key(0x04), text: 'Human edited' },
    { instanceId: key(0x05), text: 'Missing source', lifecycle: 'missing' },
    { instanceId: key(0x06), text: 'Retired source', lifecycle: 'retired' },
    { instanceId: key(0x08), text: 'Other scope', scopeKey: 'EP09' },
    { instanceId: key(0x09), text: 'Empty target' },
    { instanceId: key(0x0b), text: 'Active project source' },
  ]);
  await seedSources(packC, [{ instanceId: key(0x21), text: 'Pack C' }]);
  await seedSources(packEmpty, [{ instanceId: key(0x31), text: 'Pending only' }]);

  const stbl = await exportWorkspaceStbl(packA.id);
  assert.deepEqual([...readStbl(stbl.binary).keys()], [0x01, 0x02, 0x0a]);
  check('stbl', {
    filename: stbl.filename,
    fileSlug: stbl.fileSlug,
    recordCount: stbl.recordCount,
    strings: strings(readStbl(stbl.binary)),
    preflight: stbl.preflight,
  });

  const testMode = await exportWorkspaceStbl(packA.id, true);
  assert.equal(readStbl(testMode.binary).get(0x01), '[0001] Xin chào {0.SimFirstName}');
  check('stblTestMode', {
    filename: testMode.filename,
    recordCount: testMode.recordCount,
    strings: strings(readStbl(testMode.binary)),
  });

  const pkg = await exportWorkspacePackage(packA.id);
  check('package', { filename: stableFilename(pkg.filename), recordCount: pkg.recordCount, resources: resources(pkg.binary) });

  const bundle = await exportWorkspacePackageBundle([packA.id, packEmpty.id, packC.id], true);
  assert.deepEqual(bundle.skippedPacks, ['w304-pack-empty']);
  check('bundleTestMode', {
    filename: stableFilename(bundle.filename),
    recordCount: bundle.recordCount,
    packCount: bundle.packCount,
    skippedPacks: bundle.skippedPacks,
    warningCount: bundle.warningCount,
    resources: resources(bundle.binary),
  });

  check('emptyPackStblError', await errorOf(() => exportWorkspaceStbl(packEmpty.id)));
});

test('duplicate keys block the export; preflight keeps the newest row of a key and flags the older one', async () => {
  const project = await seedProject({ id: PROJECT_ID, key: 'w304', name: 'W3-04' });
  const file = await seedProjectFile(project.id, { slug: 'w304-dup', title: 'Duplicates' });
  // Same key in two scopes. The newer row is inserted first (lower id), so only updated_at puts it last. The older row
  // lacks the source token: if it were kept, preflight would also report a protected-syntax warning.
  await seedTranslations([
    { projectId: project.id, fileId: file.id, instanceId: key(0x40), sourceScopeKey: 'EP01', status: 'approved', vietnameseText: 'Mới {0.SimFirstName}', updatedAt: new Date('2026-02-01T00:00:00Z') },
    { projectId: project.id, fileId: file.id, instanceId: key(0x40), sourceScopeKey: 'BASE_GAME', status: 'approved', vietnameseText: 'Cũ', updatedAt: new Date('2026-01-01T00:00:00Z') },
    { projectId: project.id, fileId: file.id, instanceId: key(0x41), status: 'approved', vietnameseText: 'Không trùng' },
  ]);
  await seedSources(file, [
    { instanceId: key(0x40), text: 'New {0.SimFirstName}', scopeKey: 'EP01' },
    { instanceId: key(0x40), text: 'Old {0.SimFirstName}', scopeKey: 'BASE_GAME' },
    { instanceId: key(0x41), text: 'Unique' },
  ]);

  const preflight = await preflightWorkspaceStbl(file.id);
  assert.equal(preflight.errorCount, 1);
  assert.equal(preflight.warningCount, 0);
  check('duplicatePreflight', preflight);
  check('duplicateStblError', await errorOf(() => exportWorkspaceStbl(file.id)));
  check('duplicateBundleError', await errorOf(() => exportWorkspacePackageBundle([file.id])));
});

test('a mod file exports as an override of the uploaded mod package', async () => {
  const project = await seedProject({ id: PROJECT_ID, key: 'w304', name: 'W3-04' });
  const file = await seedProjectFile(project.id, {
    slug: 'w304-mod',
    title: 'Cool Mod',
    sourceScopeKind: 'mod_file',
    sourceScopeKey: 'mod:cool',
  });
  await seedTranslations(
    [
      { instanceId: key(0x0a), vietnameseText: 'Hủy' },
      { instanceId: key(0x0b), vietnameseText: 'Đi đến: {0.String}' },
    ].map((row) => ({ ...row, projectId: project.id, fileId: file.id, sourceScopeKind: 'mod_file' as const, sourceScopeKey: 'mod:cool', status: 'approved' as const })),
  );
  await seedSources(file, [
    { instanceId: key(0x0a), text: 'Cancel' },
    { instanceId: key(0x0b), text: 'Go To: {0.String}' },
  ]);
  // The mod's English table (group 0, like S4CL) with one key the hub has not translated, and a French table.
  const modStrings = [
    { instance_id: '0x0000000a', text: 'Cancel' },
    { instance_id: '0x0000000b', text: 'Go To: {0.String}' },
    { instance_id: '0x0000000c', text: 'Keep me' },
  ];
  const mod = writeStblPackage([
    { stbl: writeStbl(modStrings), instance: BigInt('0x0023d9544f0d5061'), group: 0 },
    { stbl: writeStbl(modStrings), instance: BigInt('0x0723d9544f0d5061'), group: 0x80000000 },
  ]);

  const override = await exportWorkspaceModOverride(file.id, mod, 'Cool Mod v2.package');
  check('modOverride', { filename: override.filename, recordCount: override.recordCount, resources: resources(override.binary) });

  const testMode = await exportWorkspaceModOverride(file.id, mod, 'Cool Mod v2.package', true);
  check('modOverrideTestMode', { filename: testMode.filename, recordCount: testMode.recordCount, resources: resources(testMode.binary) });
});
