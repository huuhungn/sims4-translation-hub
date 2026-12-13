/**
 * One command for a release package: export every pack with approved rows, write the .package (and its -TEST
 * variant), read each file back from disk, compare it key by key with the hub, and print a report.
 * Read-only for the database. Exits 1 when a package is missing a key, carries an unapproved key or a wrong text.
 *
 *   npm run export:package -- --out D:/dev-cold/sims4-export-20261214
 *   npm run export:package -- --out <dir> --variant normal --files <file-uuid>,<file-uuid>
 *
 * Options:
 *   --out <dir>          output folder (created when missing); required
 *   --variant <v>        both (default), normal or test
 *   --files <ids>        comma-separated project file ids; default: every file with an approved row
 *   --force              overwrite a package file that already exists
 * Reads .env from the current folder like the other ops scripts (the app config needs ADMIN_PASSWORD and friends);
 * DATABASE_URL defaults to the manual Docker Compose hub (localhost:5433).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadLocalEnvFile } from '../../lib/load-local-env';
import { compareWithExpected, hexKey, readPackageStbls, type ReadbackComparison } from './package-readback';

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
  samples: { missing: string[]; mismatch: string[]; notApproved: string[] };
  ok: boolean;
}

async function main() {
  const { values } = parseArgs({
    options: {
      out: { type: 'string' },
      variant: { type: 'string', default: 'both' },
      files: { type: 'string' },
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

  const fileIds = values.files
    ? values.files.split(',').map((id) => id.trim()).filter(Boolean)
    : (
        (await db.execute(
          sql`select distinct file_id from translations where status = 'approved' and file_id is not null order by file_id`
        )) as unknown as { file_id: string }[]
      ).map((row) => row.file_id);
  console.log(`${LOG} packs to export: ${fileIds.length}`);

  // Expected content, queried here rather than taken from the exporter: approved, non-empty rows whose source is
  // still active (the exporter's rule). Approved rows on a retired source are counted, not expected.
  const rows = (await db.execute(sql`
    select t.instance_id, t.vietnamese_text,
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
    where t.status = 'approved'
      and t.file_id in (${sql.join(fileIds.map((id) => sql`${id}::uuid`), sql`, `)})
      and btrim(t.vietnamese_text) <> ''
  `)) as unknown as { instance_id: string; vietnamese_text: string; active: boolean }[];
  const expected = new Map<number, Set<string>>();
  let retiredRows = 0;
  for (const row of rows) {
    if (!row.active) {
      retiredRows += 1;
      continue;
    }
    const key = parseStblKey(row.instance_id);
    const texts = expected.get(key) ?? new Set<string>();
    texts.add(normalizeStblText(row.vietnamese_text));
    expected.set(key, texts);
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
    const comparison = compareWithExpected(readPackageStbls(onDisk), expected, testMode);
    const sample = (keys: number[]) => keys.slice(0, 5).map(hexKey);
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
      samples: {
        missing: sample(comparison.missing),
        mismatch: sample(comparison.mismatch),
        notApproved: sample(comparison.notApproved),
      },
      ok:
        comparison.missing.length === 0 &&
        comparison.mismatch.length === 0 &&
        comparison.notApproved.length === 0 &&
        comparison.tables === bundle.packCount,
    };
    reports.push(report);
    writeFileSync(`${target}.report.json`, `${JSON.stringify({ ...report, retiredApprovedRows: retiredRows }, null, 2)}\n`);

    console.log(`${LOG} ${path.basename(target)}`);
    console.log(`  size ${report.bytes} B  sha256 ${report.sha256}`);
    console.log(`  packs ${report.packs} (tables read back ${report.tables})  records ${report.records}  warnings ${report.warnings}  skipped ${report.skippedPacks.length}`);
    console.log(`  keys in package ${report.packageKeys}  approved keys ${report.expectedKeys}  approved rows on retired sources ${retiredRows}`);
    console.log(`  missing ${report.missing}  mismatch ${report.mismatch}  not approved ${report.notApproved}${testMode ? `  unmarked ${report.unmarked}` : ''}`);
    for (const [label, keys] of Object.entries(report.samples)) {
      if (keys.length) console.log(`  ${label}: ${keys.join(' ')}`);
    }
    console.log(`  ${report.ok ? 'OK' : 'FAILED'}  report ${target}.report.json`);
  }

  return reports.every((report) => report.ok);
}

main().then(
  (ok) => process.exit(ok ? 0 : 1),
  (error) => {
    console.error(`${LOG} failed:`, error instanceof Error ? error.message : error);
    process.exit(1);
  }
);
