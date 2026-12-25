import { and, asc, count, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { lot51StringSources } from '@/db/schema';
import { DatabaseError, NotFoundError, ValidationError } from '@/lib/errors';
import { DEFAULT_LOCALE_NAME, getLocaleQueryValues } from '@/lib/sims-reference';
import { resolveWorkspaceAssignment, type WorkspaceAssignment } from '@/services/workspace/assignment';
import type { ResolvedWorkspaceScope } from '@/types';

export interface WorkspaceDictionarySyncResult {
  syncedCount: number;
  insertedCount: number;
  updatedCount: number;
  workspaceRowCount: number;
  scopeTotalAfterSync: number;
  resolvedScope: ResolvedWorkspaceScope;
  assignment: WorkspaceAssignment;
}

export async function syncWorkspaceFromDictionary(fileId?: string): Promise<WorkspaceDictionarySyncResult> {
  const assignment = await resolveWorkspaceAssignment({ fileId });

  if (assignment.workspaceKind !== 'vanilla' || assignment.sourceScopeKind !== 'pack') {
    throw new ValidationError('Dictionary sync is only supported for vanilla pack-scoped workspace files.');
  }

  try {
    const englishQueryValues = getLocaleQueryValues(DEFAULT_LOCALE_NAME);
    const sourceRows = await db
      .select({
        instanceId: lot51StringSources.instanceId,
        value: lot51StringSources.value,
        pack: lot51StringSources.pack,
        lang: lot51StringSources.lang,
      })
      .from(lot51StringSources)
      .where(
        and(
          inArray(lot51StringSources.lang, englishQueryValues),
          eq(lot51StringSources.pack, assignment.sourceScopeKey)
        )
      )
      .orderBy(asc(lot51StringSources.instanceId), asc(lot51StringSources.pack));

    console.log('[WorkspaceSync] Starting vanilla dictionary sync', {
      projectId: assignment.projectId,
      fileId: assignment.fileId,
      fileSlug: assignment.fileSlug,
      fileTitle: assignment.fileTitle,
      englishSourceCount: sourceRows.length,
    });

    const [workspaceCountRow] = await db
      .select({
        total: count(),
      })
      .from(lot51StringSources)
      .where(
        and(
          inArray(lot51StringSources.lang, englishQueryValues),
          eq(lot51StringSources.pack, assignment.sourceScopeKey)
        )
      );
    const workspaceRowCount = Number(workspaceCountRow?.total ?? 0);

    console.log('[WorkspaceSync] Completed vanilla dictionary sync', {
      projectId: assignment.projectId,
      fileId: assignment.fileId,
      fileSlug: assignment.fileSlug,
      fileTitle: assignment.fileTitle,
      englishSourceCount: sourceRows.length,
      insertedCount: 0,
      updatedCount: 0,
      workspaceRowCount,
    });

    return {
      syncedCount: sourceRows.length,
      insertedCount: 0,
      updatedCount: 0,
      workspaceRowCount,
      scopeTotalAfterSync: workspaceRowCount,
      resolvedScope: assignment,
      assignment,
    };
  } catch (error) {
    if (error instanceof NotFoundError || error instanceof ValidationError) {
      throw error;
    }

    throw new DatabaseError('Failed to sync workspace rows from dictionary sources', error);
  }
}
