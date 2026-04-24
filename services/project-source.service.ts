import { createHash } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import { projectFiles, projectSourceStrings, projects } from '@/db/schema';
import { DatabaseError, NotFoundError, ValidationError } from '@/lib/errors';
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
        instanceId: projectSourceStrings.instanceId,
        contentHash: projectSourceStrings.contentHash,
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

    const now = new Date();
    const rows = input.records.map((record) => {
      const contentHash = computeContentHash(record.englishText);
      const current = existingByInstanceId.get(record.instanceId);
      if (!current) {
        insertedCount += 1;
      } else if (current.contentHash !== contentHash) {
        updatedCount += 1;
      } else {
        updatedCount += 1;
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
          updatedAt: sql`excluded.updated_at`,
        },
      });

    const projectedResults = await Promise.all(
      input.records.map((record) =>
        upsertProjectSourceProjection({
          instanceId: record.instanceId,
          englishText: record.englishText,
          projectId: input.projectId,
          fileId: input.fileId,
          sourceScopeKind: file.sourceScopeKind,
          sourceScopeKey: file.sourceScopeKey,
          sourceLabel: file.title,
        })
      )
    );

    return {
      receivedCount: input.records.length,
      insertedCount,
      updatedCount,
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
