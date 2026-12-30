import { desc, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { sourceImportRuns } from '@/db/schema';

/** The newest import runs, of the given source kinds or of all when the list is empty. */
export async function listSourceImportRuns(sourceKinds: string[], limit: number) {
  const selection = {
    id: sourceImportRuns.id,
    sourceKind: sourceImportRuns.sourceKind,
    mode: sourceImportRuns.mode,
    scopeKey: sourceImportRuns.scopeKey,
    projectId: sourceImportRuns.projectId,
    fileId: sourceImportRuns.fileId,
    pack: sourceImportRuns.pack,
    locale: sourceImportRuns.locale,
    receivedCount: sourceImportRuns.receivedCount,
    processedCount: sourceImportRuns.processedCount,
    insertedCount: sourceImportRuns.insertedCount,
    changedCount: sourceImportRuns.changedCount,
    unchangedCount: sourceImportRuns.unchangedCount,
    missingCount: sourceImportRuns.missingCount,
    staleTranslationsCount: sourceImportRuns.staleTranslationsCount,
    orphanCount: sourceImportRuns.orphanCount,
    pendingVectorRefresh: sourceImportRuns.pendingVectorRefresh,
    summary: sourceImportRuns.summary,
    createdAt: sourceImportRuns.createdAt,
    updatedAt: sourceImportRuns.updatedAt,
  };

  return sourceKinds.length > 0
    ? await db
        .select(selection)
        .from(sourceImportRuns)
        .where(inArray(sourceImportRuns.sourceKind, sourceKinds))
        .orderBy(desc(sourceImportRuns.createdAt))
        .limit(limit)
    : await db
        .select(selection)
        .from(sourceImportRuns)
        .orderBy(desc(sourceImportRuns.createdAt))
        .limit(limit);
}
