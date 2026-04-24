import { and, count, eq, ne, sql } from 'drizzle-orm';
import { db } from '@/db';
import { projects, semanticTranslationMemory, translations } from '@/db/schema';
import { DatabaseError } from '@/lib/errors';

export async function getDashboardMetrics() {
  try {
    const [
      [{ activeProjects }],
      [{ totalTranslations }],
      [{ approvedTranslations }],
      [{ translatedStrings }],
      [{ totalVectorMemories }],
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
    ]);

    const progressPercent =
      totalTranslations > 0 ? Math.round((approvedTranslations / totalTranslations) * 100) : 0;

    return {
      activeProjects,
      totalTranslations,
      approvedTranslations,
      translatedStrings,
      totalVectorMemories,
      progressPercent,
    };
  } catch (error) {
    throw new DatabaseError('Failed to load dashboard metrics', error);
  }
}
