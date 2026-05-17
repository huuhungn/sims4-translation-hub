import { createHash, randomUUID } from 'node:crypto';
import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import { auditLog, projectFiles, projectSourceStrings, projects, sourceImportRuns, translations } from '@/db/schema';
import { DatabaseError, NotFoundError, ValidationError } from '@/lib/errors';
import { scheduleSemanticRemoval } from './semantic-memory.service';
import { upsertProjectSourceProjection } from './translation.service';

export interface ProjectSourceImportRecord {
  instanceId: string;
  instanceIdShort: string;
  englishText: string;
}

export interface ProjectSourceImportResult {
  receivedCount: number;
  insertedCount: number;
  updatedCount: number;
  changedCount: number;
  unchangedCount: number;
  missingCount: number;
  staleTranslationsCount: number;
  projectedCount: number;
  file: {
    id: string;
    projectId: string;
    title: string;
    sourceScopeKind: 'pack' | 'mod_file';
    sourceScopeKey: string;
  };
}

function computeContentHash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

async function markProjectTranslationsStale(input: {
  projectId: string;
  fileId: string;
  sourceScopeKind: 'pack' | 'mod_file';
  sourceScopeKey: string;
  instanceIds: string[];
  reason: string;
  auditAction: string;
}): Promise<number> {
  const instanceIds = [...new Set(input.instanceIds)].filter(Boolean);
  if (instanceIds.length === 0) {
    return 0;
  }

  const affected = await db
    .select({
      id: translations.id,
      status: translations.status,
      instanceId: translations.instanceId,
      dlcTag: translations.dlcTag,
    })
    .from(translations)
    .where(
      and(
        eq(translations.projectId, input.projectId),
        eq(translations.fileId, input.fileId),
        eq(translations.sourceScopeKind, input.sourceScopeKind),
        eq(translations.sourceScopeKey, input.sourceScopeKey),
        inArray(translations.instanceId, instanceIds)
      )
    );

  if (affected.length === 0) {
    return 0;
  }

  const now = new Date();
  const affectedIds = affected.map((row) => row.id);
  const approvedIds = affected.filter((row) => row.status === 'approved').map((row) => row.id);

  await db.transaction(async (tx) => {
    await tx
      .update(translations)
      .set({
        evaluationReason: input.reason,
        updatedAt: now,
      })
      .where(inArray(translations.id, affectedIds));

    await tx.insert(auditLog).values(
      affected.map((row) => ({
        action: input.auditAction,
        entityType: 'translations',
        entityId: row.id,
        details: {
          instanceId: row.instanceId,
          dlcTag: row.dlcTag,
          previousStatus: row.status,
          newStatus: row.status,
          reason: input.reason,
          preservedScores: true,
        },
        performedBy: 'system',
        createdAt: now,
      }))
    );
  });

  await Promise.all(approvedIds.map((translationId) => scheduleSemanticRemoval(translationId)));
  return affectedIds.length;
}

async function getProjectFileWithProject(fileId: string, projectId: string) {
  const [file] = await db
    .select({
      id: projectFiles.id,
      projectId: projectFiles.projectId,
      title: projectFiles.title,
      sourceScopeKind: projectFiles.sourceScopeKind,
      sourceScopeKey: projectFiles.sourceScopeKey,
      sourceFormat: projectFiles.sourceFormat,
      projectKind: projects.kind,
      sourceLocale: projects.sourceLocale,
    })
    .from(projectFiles)
    .innerJoin(projects, eq(projectFiles.projectId, projects.id))
    .where(and(eq(projectFiles.id, fileId), eq(projectFiles.projectId, projectId)))
    .limit(1);

  if (!file) {
    throw new NotFoundError('Project file', fileId);
  }

  return file;
}

export async function importProjectSourceStrings(input: {
  projectId: string;
  fileId: string;
  records: ProjectSourceImportRecord[];
  sourceLocale?: string;
}): Promise<ProjectSourceImportResult> {
  if (input.records.length === 0) {
    throw new ValidationError('No valid source string records were parsed from the uploaded file.');
  }

  const file = await getProjectFileWithProject(input.fileId, input.projectId);
  const sourceLocale = input.sourceLocale?.trim() || file.sourceLocale || 'en';

  try {
    const uniqueInstanceIds = [...new Set(input.records.map((record) => record.instanceId))];
    const existing = await db
      .select({
        id: projectSourceStrings.id,
        instanceId: projectSourceStrings.instanceId,
        contentHash: projectSourceStrings.contentHash,
        lastChangedAt: projectSourceStrings.lastChangedAt,
      })
      .from(projectSourceStrings)
      .where(
        and(
          eq(projectSourceStrings.fileId, input.fileId),
          eq(projectSourceStrings.sourceLocale, sourceLocale),
          inArray(projectSourceStrings.instanceId, uniqueInstanceIds)
        )
      );

    const existingByInstanceId = new Map(existing.map((row) => [row.instanceId, row]));
    let insertedCount = 0;
    let updatedCount = 0;
    let changedCount = 0;
    let unchangedCount = 0;
    let missingCount = 0;
    let staleTranslationsCount = 0;
    const changedInstanceIds: string[] = [];

    const now = new Date();
    const importRunId = randomUUID();

    await db.insert(sourceImportRuns).values({
      id: importRunId,
      sourceKind: 'project',
      mode: 'merge_mark_missing',
      scopeKey: `project:${input.projectId}:${input.fileId}:${sourceLocale}`,
      projectId: input.projectId,
      fileId: input.fileId,
      locale: sourceLocale,
      receivedCount: input.records.length,
      processedCount: input.records.length,
      summary: {
        sourceScopeKind: file.sourceScopeKind,
        sourceScopeKey: file.sourceScopeKey,
      },
      createdAt: now,
      updatedAt: now,
    });

    const rows = input.records.map((record) => {
      const contentHash = computeContentHash(record.englishText);
      const current = existingByInstanceId.get(record.instanceId);
      let lastImportState: 'new' | 'changed' | 'unchanged';
      if (!current) {
        insertedCount += 1;
        lastImportState = 'new';
      } else if (current.contentHash !== contentHash) {
        updatedCount += 1;
        changedCount += 1;
        changedInstanceIds.push(record.instanceId);
        lastImportState = 'changed';
      } else {
        updatedCount += 1;
        unchangedCount += 1;
        lastImportState = 'unchanged';
      }

      return {
        projectId: input.projectId,
        fileId: input.fileId,
        instanceId: record.instanceId,
        instanceIdShort: record.instanceIdShort,
        sourceLocale,
        text: record.englishText,
        contentHash,
        sourceScopeKind: file.sourceScopeKind,
        sourceScopeKey: file.sourceScopeKey,
        sourceLifecycle: 'active',
        missingSince: null,
        lastImportRunId: importRunId,
        lastImportState,
        lastChangedAt: lastImportState === 'unchanged' ? current?.lastChangedAt ?? null : now,
        updatedAt: now,
      };
    });

    await db
      .insert(projectSourceStrings)
      .values(rows)
      .onConflictDoUpdate({
        target: [
          projectSourceStrings.fileId,
          projectSourceStrings.instanceId,
          projectSourceStrings.sourceScopeKey,
          projectSourceStrings.sourceLocale,
        ],
        set: {
          instanceIdShort: sql`excluded.instance_id_short`,
          text: sql`excluded.text`,
          contentHash: sql`excluded.content_hash`,
          sourceLifecycle: 'active',
          missingSince: null,
          lastImportRunId: sql`excluded.last_import_run_id`,
          lastImportState: sql`excluded.last_import_state`,
          lastChangedAt: sql`case
            when excluded.last_import_state in ('new', 'changed') then excluded.last_changed_at
            else ${projectSourceStrings.lastChangedAt}
          end`,
          updatedAt: sql`excluded.updated_at`,
        },
      });

    const missingRows = await db
      .update(projectSourceStrings)
      .set({
        sourceLifecycle: 'missing',
        missingSince: now,
        lastImportState: 'missing',
        updatedAt: now,
      })
      .where(
        and(
          eq(projectSourceStrings.projectId, input.projectId),
          eq(projectSourceStrings.fileId, input.fileId),
          eq(projectSourceStrings.sourceLocale, sourceLocale),
          eq(projectSourceStrings.sourceScopeKind, file.sourceScopeKind),
          eq(projectSourceStrings.sourceScopeKey, file.sourceScopeKey),
          eq(projectSourceStrings.sourceLifecycle, 'active'),
          notInArray(projectSourceStrings.instanceId, uniqueInstanceIds)
        )
      )
      .returning({
        instanceId: projectSourceStrings.instanceId,
      });
    missingCount = missingRows.length;

    const projectedResults = await Promise.all(
      input.records.map((record) =>
        upsertProjectSourceProjection({
          instanceId: record.instanceId,
          englishText: record.englishText,
          sourceContentHash: computeContentHash(record.englishText),
          projectId: input.projectId,
          fileId: input.fileId,
          sourceScopeKind: file.sourceScopeKind,
          sourceScopeKey: file.sourceScopeKey,
          sourceLabel: file.title,
        })
      )
    );

    staleTranslationsCount += await markProjectTranslationsStale({
      projectId: input.projectId,
      fileId: input.fileId,
      sourceScopeKind: file.sourceScopeKind,
      sourceScopeKey: file.sourceScopeKey,
      instanceIds: changedInstanceIds,
      reason: 'Project English source changed; translation requires review.',
      auditAction: 'translation.project_source_changed',
    });
    staleTranslationsCount += await markProjectTranslationsStale({
      projectId: input.projectId,
      fileId: input.fileId,
      sourceScopeKind: file.sourceScopeKind,
      sourceScopeKey: file.sourceScopeKey,
      instanceIds: missingRows.map((row) => row.instanceId),
      reason: 'Project source string is missing from the latest upload; translation is kept for history but excluded from default export.',
      auditAction: 'translation.project_source_missing',
    });

    await db
      .update(sourceImportRuns)
      .set({
        insertedCount,
        changedCount,
        unchangedCount,
        missingCount,
        staleTranslationsCount,
        updatedAt: now,
      })
      .where(eq(sourceImportRuns.id, importRunId));

    return {
      receivedCount: input.records.length,
      insertedCount,
      updatedCount,
      changedCount,
      unchangedCount,
      missingCount,
      staleTranslationsCount,
      projectedCount: projectedResults.length,
      file: {
        id: file.id,
        projectId: file.projectId,
        title: file.title,
        sourceScopeKind: file.sourceScopeKind,
        sourceScopeKey: file.sourceScopeKey,
      },
    };
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) throw error;
    throw new DatabaseError('Failed to import project source strings', error);
  }
}
