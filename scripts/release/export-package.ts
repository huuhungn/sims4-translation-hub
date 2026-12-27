/**
 * One command for a release package: export every pack with approved rows, write the .package (and its -TEST
 * variant), read each file back from disk, compare it key by key with the hub, and print a report.
 * Read-only for the database. Exits 1 when a package is missing a key, carries an unapproved key or a wrong text,
 * or has one key in two tables with different texts.
 *
 *   npm run export:package -- --out D:/dev-cold/sims4-export-20261214
 *   npm run export:package -- --out <dir> --variant normal --files <file-uuid>,<file-uuid>
 *   npm run export:package -- --out <dir> --files <mod-file-uuid> --override <path/to/mod.package>
 *
 * Options:
 *   --out <dir>          output folder (created when missing); required
 *   --variant <v>        both (default), normal or test
 *   --files <ids>        comma-separated project file ids; default: every game pack with an approved row
 *                        (mod files are left out: they ship as overrides, see --override)
 *   --override <file>    the mod's own .package: writes "!<mod>.vi-VN.l10n.package", which replaces the mod's English
 *                        tables in place (scripts/release/mod-override.ts); needs --files with that one mod file
 *   --force              overwrite a package file that already exists
 * Reads .env from the current folder like the other ops scripts (the app config needs ADMIN_PASSWORD and friends);
 * DATABASE_URL defaults to the manual Docker Compose hub (localhost:5433).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadLocalEnvFile } from '../../lib/env-loader';
import { compareWithExpected, findKeyConflicts, readPackageStbls, type ExpectedPack, type ReadbackComparison } from './package-readback';

loadLocalEnvFile();
process.env.DATABASE_URL ||= 'postgresql://postgres:postgres@localhost:5433/sims4_translation_hub';

const LOG = '[export-package]';

interface VariantReport extends Omit<ReadbackComparison, 'missing' | 'mismatch' | 'notApproved'> {
  file: string;
  bytes: number;
  sha256: string;
  records: number;
  packs: number;
  warnings: number;
  skippedPacks: string[];
  missing: number;
  mismatch: number;
  notApproved: number;
  keyConflicts: number;
  samples: { missing: string[]; mismatch: string[]; notApproved: string[]; keyConflicts: string[] };
  ok: boolean;
}

async function main() {
  const { values } = parseArgs({
    options: {
      out: { type: 'string' },
      variant: { type: 'string', default: 'both' },
      files: { type: 'string' },
      override: { type: 'string' },
      force: { type: 'boolean', default: false },
    },
  });
  if (!values.out) throw new Error('--out <dir> is required.');
  if (!['both', 'normal', 'test'].includes(values.variant!)) throw new Error('--variant must be both, normal or test.');
  const variants = values.variant === 'both' ? [false, true] : [values.variant === 'test'];
  const outDir = path.resolve(values.out);
  mkdirSync(outDir, { recursive: true });

  // Imported after DATABASE_URL is settled: db/index.ts reads it at import time.
  const { sql } = await import('drizzle-orm');
  const { db } = await import('../../db');
  const { exportWorkspacePackageBundle } = await import('../../services/workspace.service');
  const { normalizeStblText, parseStblKey } = await import('../../lib/stbl-writer');
  const { writePronounsAsBranches } = await import('../../domain/stbl/pronoun-branches');
  const { buildStblInstance } = await import('../../lib/package-writer');

  const fileIds = values.files
    ? values.files.split(',').map((id) => id.trim()).filter(Boolean)
    : (
        (await db.execute(
          sql`select distinct t.file_id from translations t join project_files f on f.id = t.file_id
              where t.status = 'approved' and f.source_scope_kind = 'pack' order by t.file_id`
        )) as unknown as { file_id: string }[]
      ).map((row) => row.file_id);
  if (fileIds.length === 0) throw new Error('No project file has an approved row; nothing to export.');
  if (values.override && fileIds.length !== 1) throw new Error('--override needs --files with exactly one mod file.');
  console.log(`${LOG} packs to export: ${fileIds.length}`);

  // Expected content, queried here rather than taken from the exporter: per pack, approved non-empty rows whose
  // source is still active (the exporter's rule), the newest row winning on a duplicate key. Approved rows on a
  // retired source are counted, not expected.
  const ids = sql.join(fileIds.map((id) => sql`${id}::uuid`), sql`, `);
  const files = (await db.execute(
    sql`select id, project_id, slug, source_scope_kind from project_files where id in (${ids})`
  )) as unknown as { id: string; project_id: string; slug: string; source_scope_kind: string }[];
  const modFiles = files.filter((file) => file.source_scope_kind === 'mod_file').map((file) => file.slug);
  // A mod's keys are already in the mod's own table; a second table with the same keys leaves the winner to chance.
  if (modFiles.length > 0 && !values.override) {
    throw new Error(`Mod files (${modFiles.join(', ')}) ship as overrides: pass --override <mod .package>.`);
  }
  if (values.override && modFiles.length !== 1) throw new Error('--override applies to a mod file only.');
  const rows = (await db.execute(sql`
    select t.file_id, t.instance_id, t.vietnamese_text,
      case
        when t.source_id is not null then exists (
          select 1 from lot51_string_sources s
          where s.id = t.source_id and coalesce(s.source_lifecycle, 'active') = 'active')
        else exists (
          select 1 from project_source_strings p
          where p.file_id = t.file_id and p.instance_id = t.instance_id
            and p.source_scope_kind = t.source_scope_kind and p.source_scope_key = t.source_scope_key
            and coalesce(p.source_lifecycle, 'active') = 'active')
      end as active
    from translations t
    where t.status = 'approved' and t.file_id in (${ids})
    order by t.updated_at, t.id
  `)) as unknown as { file_id: string; instance_id: string; vietnamese_text: string; active: boolean }[];
  const packByFile = new Map<string, ExpectedPack & { instance: bigint }>();
  for (const file of files) {
    // Same stable name as the exporter's package instance (services/workspace/export.service.ts buildPackageInstance).
    const instance = buildStblInstance(`sims4-translation-hub:${file.project_id}:${file.slug}`);
    packByFile.set(file.id, { name: file.slug, instance, strings: new Map() });
  }
  let retiredRows = 0;
  for (const row of rows) {
    if (row.vietnamese_text.trim().length === 0) continue;
    if (!row.active) {
      retiredRows += 1;
      continue;
    }
    const text = normalizeStblText(writePronounsAsBranches(row.vietnamese_text));
    packByFile.get(row.file_id)?.strings.set(parseStblKey(row.instance_id), text);
  }
  const expected = new Map<bigint, ExpectedPack>();
  for (const pack of packByFile.values()) {
    if (pack.strings.size > 0) expected.set(pack.instance, pack);
  }

  if (values.override) {
    const pack = [...packByFile.values()][0];
    if (pack.strings.size === 0) throw new Error(`${pack.name} has no approved row; nothing to export.`);
    return exportModOverride(values.override, fileIds[0], pack.strings, variants, outDir, values.force!, exportWorkspacePackageBundle);
  }

  const reports: VariantReport[] = [];
  for (const testMode of variants) {
    const bundle = await exportWorkspacePackageBundle(fileIds, testMode);
    const target = path.join(outDir, bundle.filename);
    if (existsSync(target) && !values.force) {
      throw new Error(`${target} already exists; pass --force to overwrite or pick another --out.`);
    }
    writeFileSync(target, bundle.binary);

    const onDisk = readFileSync(target);
    const tables = readPackageStbls(onDisk);
    const comparison = compareWithExpected(tables, expected, testMode);
    const keyConflicts = findKeyConflicts(tables, expected);
    const sample = (items: string[]) => items.slice(0, 5);
    const report: VariantReport = {
      ...comparison,
      file: target,
      bytes: onDisk.length,
      sha256: createHash('sha256').update(onDisk).digest('hex'),
      records: bundle.recordCount,
      packs: bundle.packCount,
      warnings: bundle.warningCount,
      skippedPacks: bundle.skippedPacks,
      missing: comparison.missing.length,
      mismatch: comparison.mismatch.length,
      notApproved: comparison.notApproved.length,
      keyConflicts: keyConflicts.length,
      samples: {
        missing: sample(comparison.missing),
        mismatch: sample(comparison.mismatch),
        notApproved: sample(comparison.notApproved),
        keyConflicts: sample(keyConflicts),
      },
      ok:
        comparison.missing.length === 0 &&
        comparison.mismatch.length === 0 &&
        comparison.notApproved.length === 0 &&
        keyConflicts.length === 0 &&
        comparison.missingTables.length === 0 &&
        comparison.unknownTables.length === 0 &&
        comparison.tables === bundle.packCount,
    };
    reports.push(report);
    writeFileSync(`${target}.report.json`, `${JSON.stringify({ ...report, retiredApprovedRows: retiredRows }, null, 2)}\n`);

    console.log(`${LOG} ${path.basename(target)}`);
    console.log(`  size ${report.bytes} B  sha256 ${report.sha256}`);
    console.log(`  packs ${report.packs} (tables read back ${report.tables})  records ${report.records}  warnings ${report.warnings}  skipped ${report.skippedPacks.length}`);
    console.log(`  strings in package ${report.packageKeys}  expected ${report.expectedKeys}  approved rows on retired sources ${retiredRows}`);
    console.log(`  tables missing ${report.missingTables.length}  unknown ${report.unknownTables.length}`);
    console.log(`  missing ${report.missing}  mismatch ${report.mismatch}  not approved ${report.notApproved}  key conflicts ${report.keyConflicts}${testMode ? `  unmarked ${report.unmarked}` : ''}`);
    for (const [label, keys] of Object.entries(report.samples)) {
      if (keys.length) console.log(`  ${label}: ${keys.join(', ')}`);
    }
    console.log(`  ${report.ok ? 'OK' : 'FAILED'}  report ${target}.report.json`);
  }

  return reports.every((report) => report.ok);
}

async function exportModOverride(
  modPath: string,
  fileId: string,
  expected: Map<number, string>,
  variants: boolean[],
  outDir: string,
  force: boolean,
  exportBundle: (fileIds: string[], testMode: boolean) => Promise<{ binary: Uint8Array; recordCount: number; warningCount: number }>
): Promise<boolean> {
  const { buildModOverride, checkModOverride, englishTables, overrideFilename } = await import('./mod-override');
  const tables = englishTables(readFileSync(modPath));
  let allOk = true;
  for (const testMode of variants) {
    // The hub's own exporter decides the text (preflight, normalization, test markers); only the table layout differs.
    const bundle = await exportBundle([fileId], testMode);
    const hub = new Map(readPackageStbls(bundle.binary).flatMap((table) => [...table.strings]));
    const built = buildModOverride(tables, hub);
    const target = path.join(outDir, overrideFilename(modPath, testMode));
    if (existsSync(target) && !force) throw new Error(`${target} already exists; pass --force to overwrite or pick another --out.`);
    writeFileSync(target, built.binary);

    const onDisk = readFileSync(target);
    const check = checkModOverride(onDisk, tables, expected, testMode);
    const ok = check.ok && built.unusedKeys.length === 0;
    allOk &&= ok;
    const report = {
      file: target,
      mod: path.resolve(modPath),
      bytes: onDisk.length,
      sha256: createHash('sha256').update(onDisk).digest('hex'),
      records: bundle.recordCount,
      warnings: bundle.warningCount,
      replaced: built.replaced,
      unusedHubKeys: built.unusedKeys.map((key) => `0x${key.toString(16).toUpperCase().padStart(8, '0')}`),
      ...check,
      missing: check.missing.length,
      mismatch: check.mismatch.length,
      extra: check.extra.length,
      samples: {
        missing: check.missing.slice(0, 5),
        mismatch: check.mismatch.slice(0, 5),
        extra: check.extra.slice(0, 5),
        notInMod: check.notInMod.slice(0, 5),
      },
      ok,
    };
    writeFileSync(`${target}.report.json`, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`${LOG} ${path.basename(target)}`);
    console.log(`  size ${report.bytes} B  sha256 ${report.sha256}`);
    console.log(`  tables ${check.tables}/${tables.length}  keys ${check.keys}  translated ${check.translated}/${expected.size}  records ${report.records}  warnings ${report.warnings}`);
    console.log(`  missing ${report.missing}  mismatch ${report.mismatch}  extra ${report.extra}  approved keys not in the mod ${check.notInMod.length}  exported keys not in the mod ${report.unusedHubKeys.length}${testMode ? `  unmarked ${check.unmarked}` : ''}`);
    console.log(`  ${ok ? 'OK' : 'FAILED'}  report ${target}.report.json`);
  }
  return allOk;
}

main().then(
  (ok) => process.exit(ok ? 0 : 1),
  (error) => {
    console.error(`${LOG} failed:`, error instanceof Error ? error.message : error);
    process.exit(1);
  }
);
