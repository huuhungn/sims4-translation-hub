import path from 'node:path';
import { and, asc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { projectFiles, translations } from '@/db/schema';
import { buildModOverride, checkModOverride, englishTables, overrideFilename } from '@/domain/stbl/mod-override';
import { readStbl, stripTestMarker, type StblResource } from '@/domain/stbl/package-readback';
import { writePronounsAsBranches } from '@/domain/stbl/pronoun-branches';
import { DatabaseError, NotFoundError, ValidationError } from '@/lib/errors';
import { buildStblInstance, writeStblPackage } from '@/lib/package-writer';
import { preflightStblEntries, type StblPreflightResult } from '@/lib/stbl-preflight';
import { writeStbl } from '@/lib/stbl-writer';
import { markTestStringIfFits } from '@/lib/test-package-marker';
import { getLoadedGameVersion } from '@/services/game-string-context.service';
import { currentSourceTextAtReviewSql } from '@/services/source-snapshot.service';

export interface WorkspaceStblExportResult {
  filename: string;
  projectId: string;
  fileSlug: string;
  recordCount: number;
  binary: Uint8Array;
  preflight: StblPreflightResult;
}

export interface WorkspacePackPreflight extends StblPreflightResult {
  fileId: string;
  fileSlug: string;
  title: string;
  exportableCount: number;
}

export interface WorkspaceMultiPackPreflight {
  packs: WorkspacePackPreflight[];
  errorCount: number;
  warningCount: number;
}

export interface WorkspacePackageBundleResult {
  filename: string;
  recordCount: number;
  packCount: number;
  skippedPacks: string[];
  warningCount: number;
  binary: Uint8Array;
}

function sanitizeExportFilename(value: string): string {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  return normalized || 'translated_strings';
}

async function loadStblExportRows(fileId: string) {
  const [file] = await db
    .select({
      id: projectFiles.id,
      projectId: projectFiles.projectId,
      slug: projectFiles.slug,
      title: projectFiles.title,
    })
    .from(projectFiles)
    .where(eq(projectFiles.id, fileId))
    .limit(1);

  if (!file) {
    throw new NotFoundError('Workspace file', fileId);
  }

  const rows = await db
    .select({
      instanceId: translations.instanceId,
      vietnameseText: translations.vietnameseText,
      // Preflight compares with the current source: english_text keeps the text from the last edit, so it goes stale
      // when the source changes (a source that gained a <font> tag would flag the matching translation).
      sourceText: currentSourceTextAtReviewSql(),
    })
    .from(translations)
    .where(
      and(
        eq(translations.fileId, fileId),
        eq(translations.status, 'approved'),
        sql`(
          (
            ${translations.sourceId} is not null
            and exists (
              select 1
              from "lot51_string_sources" lss
              where lss."id" = ${translations.sourceId}
                and coalesce(lss."source_lifecycle", 'active') = 'active'
            )
          )
          or (
            ${translations.sourceId} is null
            and exists (
              select 1
              from "project_source_strings" pss
              where pss."file_id" = ${translations.fileId}
                and pss."instance_id" = ${translations.instanceId}
                and pss."source_scope_kind" = ${translations.sourceScopeKind}
                and pss."source_scope_key" = ${translations.sourceScopeKey}
                and coalesce(pss."source_lifecycle", 'active') = 'active'
            )
          )
        )`
      )
    )
    // Duplicate keys: the later row overwrites, so order ties by recency to make the newest approved row win.
    .orderBy(asc(translations.instanceId), asc(translations.updatedAt), asc(translations.id));

  return { file, rows };
}

async function buildStblExport(fileId: string) {
  const { file, rows } = await loadStblExportRows(fileId);
  const preflight = preflightStblEntries(
    rows.map((row) => ({
      instanceId: row.instanceId,
      sourceText: row.sourceText ?? undefined,
      targetText: row.vietnameseText,
    }))
  );
  const exportableRows = rows.filter((row) => row.vietnameseText.trim().length > 0);

  return { file, preflight, exportableRows };
}

function buildPackageInstance(projectId: string, fileSlug: string): bigint {
  return buildStblInstance(`sims4-translation-hub:${projectId}:${fileSlug}`);
}

// Test mode runs after preflight so it never changes preflight results; the marker is applied once, here.
function toStblEntries(rows: Array<{ instanceId: string; vietnameseText: string }>, testMode: boolean) {
  return rows.map((row) => {
    const text = writePronounsAsBranches(row.vietnameseText);
    return { instance_id: row.instanceId, text: testMode ? markTestStringIfFits(row.instanceId, text) : text };
  });
}

const TEST_FILENAME_SUFFIX = '-TEST';

/** "_20261212_g1.130.60.1030": export date (Vietnam time) and the game build the hub's string contexts came from. */
async function exportFilenameStamp(): Promise<string> {
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date()).replace(/-/g, '');
  const version = await getLoadedGameVersion().catch(() => null);
  return `_${date}${version ? `_g${version}` : ''}`;
}

export async function exportWorkspaceStbl(fileId: string, testMode = false): Promise<WorkspaceStblExportResult> {
  try {
    const { file, preflight, exportableRows } = await buildStblExport(fileId);

    if (preflight.errorCount > 0) {
      const details = preflight.issues
        .filter((issue) => issue.severity === 'error')
        .slice(0, 3)
        .map((issue) => `${issue.instanceId}: ${issue.message}`)
        .join(' ');
      throw new ValidationError(
        `STBL export of ${file.slug} blocked by ${preflight.errorCount} preflight error(s). ${details} Run the export with preflight=1 for the full list.`
      );
    }

    if (exportableRows.length === 0) {
      throw new ValidationError('No approved translations are available to export for this workspace file.');
    }

    return {
      filename: `${sanitizeExportFilename(file.slug || file.title)}${testMode ? TEST_FILENAME_SUFFIX : ''}.stbl`,
      projectId: file.projectId,
      fileSlug: file.slug,
      recordCount: exportableRows.length,
      binary: writeStbl(toStblEntries(exportableRows, testMode)),
      preflight,
    };
  } catch (error) {
    if (error instanceof ValidationError || error instanceof NotFoundError) {
      throw error;
    }

    throw new DatabaseError(`Failed to export STBL for workspace file '${fileId}'`, error);
  }
}

export async function exportWorkspacePackage(fileId: string, testMode = false): Promise<WorkspaceStblExportResult> {
  const exported = await exportWorkspaceStbl(fileId, testMode);

  return {
    ...exported,
    filename: exported.filename.replace(/(-TEST)?\.stbl$/, `${await exportFilenameStamp()}$1.package`),
    binary: writeStblPackage([
      { stbl: exported.binary, instance: buildPackageInstance(exported.projectId, exported.fileSlug) },
    ]),
  };
}

/**
 * A mod's translation as an override of the mod's own English tables (domain/stbl/mod-override.ts). The hub does
 * not store a mod's table group and instance, so they come from the mod's .package uploaded with the request.
 */
export async function exportWorkspaceModOverride(
  fileId: string,
  modPackage: Uint8Array,
  modFilename: string,
  testMode = false
): Promise<WorkspaceStblExportResult> {
  let tables: StblResource[];
  try {
    tables = englishTables(modPackage);
  } catch (error) {
    throw new ValidationError(`${modFilename} is not a readable .package: ${error instanceof Error ? error.message : error}`);
  }
  if (tables.length === 0) throw new ValidationError(`${modFilename} has no English string table to override.`);

  const [file] = await db
    .select({ sourceScopeKind: projectFiles.sourceScopeKind })
    .from(projectFiles)
    .where(eq(projectFiles.id, fileId))
    .limit(1);
  if (!file) throw new NotFoundError('Workspace file', fileId);
  if (file.sourceScopeKind !== 'mod_file') {
    throw new ValidationError('Only a mod file exports as an override of a mod package; export game packs as usual.');
  }

  const exported = await exportWorkspaceStbl(fileId, testMode);
  const hub = readStbl(exported.binary);
  // The override must hold the unmarked approved text; the test variant's markers are checked on top of it.
  const expected = testMode
    ? new Map([...hub].map(([key, text]) => [key, stripTestMarker(key, text)]))
    : hub;
  const built = buildModOverride(tables, hub);
  const check = checkModOverride(built.binary, tables, expected, testMode);
  if (!check.ok || built.unusedKeys.length > 0) {
    const counts = [
      `${check.tables}/${tables.length} tables`,
      `${check.missing.length} missing`,
      `${check.mismatch.length} mismatched`,
      `${check.extra.length} extra`,
      `${check.notInMod.length} approved keys not in the mod`,
      ...(testMode ? [`${check.unmarked}/${check.translated} without the test marker`] : []),
    ].join(', ');
    throw new ValidationError(
      `The override for ${modFilename} failed its readback check (${counts}). Is this the mod version the strings were imported from?`
    );
  }

  // The name only labels the download; keep it to plain characters so it is safe in a header.
  const modName =
    path.basename(modFilename, path.extname(modFilename)).replace(/[^A-Za-z0-9._ -]+/g, '_') ||
    sanitizeExportFilename(exported.fileSlug);
  return {
    ...exported,
    filename: overrideFilename(`${modName}.package`, testMode),
    recordCount: built.replaced,
    binary: built.binary,
  };
}

/** Combined preflight report for several pack files, one entry per pack in the given order. */
export async function preflightWorkspacePacks(fileIds: string[]): Promise<WorkspaceMultiPackPreflight> {
  try {
    const packs: WorkspacePackPreflight[] = [];
    // Sequential on purpose: each pack runs its own export query against a large table.
    for (const fileId of fileIds) {
      const { file, preflight, exportableRows } = await buildStblExport(fileId);
      packs.push({ ...preflight, fileId, fileSlug: file.slug, title: file.title, exportableCount: exportableRows.length });
    }

    return {
      packs,
      errorCount: packs.reduce((sum, pack) => sum + pack.errorCount, 0),
      warningCount: packs.reduce((sum, pack) => sum + pack.warningCount, 0),
    };
  } catch (error) {
    if (error instanceof NotFoundError) {
      throw error;
    }

    throw new DatabaseError('Failed to run STBL preflight for the selected packs', error);
  }
}

/** One .package holding one STBL resource per pack, so a single file installs every selected pack. */
export async function exportWorkspacePackageBundle(
  fileIds: string[],
  testMode = false
): Promise<WorkspacePackageBundleResult> {
  try {
    const packs = [];
    for (const fileId of fileIds) {
      packs.push(await buildStblExport(fileId));
    }

    const blocked = packs.filter((pack) => pack.preflight.errorCount > 0);
    if (blocked.length > 0) {
      const names = blocked.map((pack) => `${pack.file.slug} (${pack.preflight.errorCount})`).join(', ');
      const details = blocked
        .flatMap((pack) =>
          pack.preflight.issues
            .filter((issue) => issue.severity === 'error')
            .map((issue) => `${pack.file.slug} ${issue.instanceId}: ${issue.message}`)
        )
        .slice(0, 3)
        .join(' ');
      throw new ValidationError(
        `Package export blocked by preflight errors in ${blocked.length} pack(s): ${names}. ${details} Run the export with preflight=1 for the full report.`
      );
    }

    const exportable = packs.filter((pack) => pack.exportableRows.length > 0);
    if (exportable.length === 0) {
      throw new ValidationError('No approved translations are available to export for the selected packs.');
    }

    return {
      filename: `sims4_translation_hub_${exportable.length}_packs${await exportFilenameStamp()}${testMode ? TEST_FILENAME_SUFFIX : ''}.package`,
      recordCount: exportable.reduce((sum, pack) => sum + pack.exportableRows.length, 0),
      packCount: exportable.length,
      skippedPacks: packs.filter((pack) => pack.exportableRows.length === 0).map((pack) => pack.file.slug),
      warningCount: packs.reduce((sum, pack) => sum + pack.preflight.warningCount, 0),
      binary: writeStblPackage(
        exportable.map((pack) => ({
          stbl: writeStbl(toStblEntries(pack.exportableRows, testMode)),
          instance: buildPackageInstance(pack.file.projectId, pack.file.slug),
        }))
      ),
    };
  } catch (error) {
    if (error instanceof ValidationError || error instanceof NotFoundError) {
      throw error;
    }

    throw new DatabaseError('Failed to export a package for the selected packs', error);
  }
}

export async function preflightWorkspaceStbl(fileId: string): Promise<StblPreflightResult> {
  try {
    return (await buildStblExport(fileId)).preflight;
  } catch (error) {
    if (error instanceof NotFoundError) {
      throw error;
    }

    throw new DatabaseError(`Failed to run STBL preflight for workspace file '${fileId}'`, error);
  }
}
