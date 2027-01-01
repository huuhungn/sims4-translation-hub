import { and, count, desc, eq, ne, sql } from 'drizzle-orm';
import { db } from '@/db';
import { lot51SyncRuns, projects, semanticTranslationMemory, translations } from '@/db/schema';
import { DatabaseError } from '@/lib/errors';
import { getOpsQueueHealth } from '@/services/ops.service';

export async function getDashboardMetrics() {
  try {
    const [
      [{ activeProjects }],
      [{ totalTranslations }],
      [{ approvedTranslations }],
      [{ translatedStrings }],
      [{ totalVectorMemories }],
      [{ staleTranslations }],
      recentUploadRuns,
      projectProgressRows,
      queueHealth,
    ] = await Promise.all([
      db
        .select({ activeProjects: count() })
        .from(projects)
        .where(and(eq(projects.kind, 'mod'), eq(projects.isArchived, false))),
      db.select({ totalTranslations: count() }).from(translations),
      db.select({ approvedTranslations: count() }).from(translations).where(eq(translations.status, 'approved')),
      db
        .select({ translatedStrings: count() })
        .from(translations)
        .where(ne(sql`trim(${translations.vietnameseText})`, '')),
      db.select({ totalVectorMemories: count() }).from(semanticTranslationMemory),
      db.select({ staleTranslations: count() }).from(translations).where(eq(translations.status, 'needs_review')),
      db
        .select({
          id: lot51SyncRuns.id,
          status: lot51SyncRuns.status,
          insertedCount: lot51SyncRuns.insertedCount,
          updatedCount: lot51SyncRuns.updatedCount,
          failedJobs: lot51SyncRuns.failedJobs,
          startedAt: lot51SyncRuns.startedAt,
          finishedAt: lot51SyncRuns.finishedAt,
        })
        .from(lot51SyncRuns)
        .orderBy(desc(lot51SyncRuns.startedAt))
        .limit(5),
      db
        .select({
          projectId: projects.id,
          projectName: projects.name,
          total: count(translations.id),
          approved: sql<number>`count(*) filter (where ${translations.status} = 'approved')`,
        })
        .from(projects)
        .leftJoin(translations, eq(translations.projectId, projects.id))
        .where(and(eq(projects.kind, 'mod'), eq(projects.isArchived, false)))
        .groupBy(projects.id, projects.name)
        .orderBy(desc(sql<number>`count(${translations.id})`))
        .limit(5),
      // The queue lives in Redis: without it the numbers of the database are still worth showing. A lost connection
      // queues the commands for ever instead of failing, so the wait has an end.
      Promise.race([
        getOpsQueueHealth(),
        new Promise<never>((_, reject) => setTimeout(reject, 3000, new Error('no answer from Redis in 3 s')).unref()),
      ]).catch((error: unknown) => {
        console.warn('[dashboard] Queue health is unavailable:', error);
        return null;
      }),
    ]);

    const progressPercent =
      totalTranslations > 0 ? Math.round((approvedTranslations / totalTranslations) * 100) : 0;

    return {
      activeProjects,
      totalTranslations,
      approvedTranslations,
      translatedStrings,
      totalVectorMemories,
      staleTranslations,
      progressPercent,
      queueHealth,
      recentUploadRuns,
      projectProgress: projectProgressRows.map((row) => ({
        projectId: row.projectId,
        projectName: row.projectName,
        total: Number(row.total ?? 0),
        approved: Number(row.approved ?? 0),
        progressPercent: Number(row.total ?? 0) > 0 ? Math.round((Number(row.approved ?? 0) / Number(row.total)) * 100) : 0,
      })),
    };
  } catch (error) {
    throw new DatabaseError('Failed to load dashboard metrics', error);
  }
}
