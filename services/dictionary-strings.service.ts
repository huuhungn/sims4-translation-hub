import { and, count, eq, inArray, or, sql } from 'drizzle-orm';
import { db } from '@/db';
import { lot51StringSources, translations } from '@/db/schema';
import { ValidationError } from '@/lib/errors';
import { normalizeLocaleName, normalizePackTag } from '@/lib/sims-reference';

export type DeleteDictionaryStringsInput =
  | { deleteAll: true }
  | { deleteAll?: false; rows: Array<{ instanceId: string; dlcTag: string; locale?: string }> };

export async function getDictionaryStats(): Promise<{ totalRecords: number }> {
  const [row] = await db.select({ count: count() }).from(lot51StringSources);

  return {
    totalRecords: Number(row?.count ?? 0),
  };
}

/** Deletes source strings after detaching the translations that point to them. */
export async function deleteDictionaryStrings(
  parsed: DeleteDictionaryStringsInput
): Promise<{ deletedCount: number; deleteAll: boolean }> {
  if ('deleteAll' in parsed && parsed.deleteAll) {
    const [{ total }] = await db.select({ total: count() }).from(lot51StringSources);
    const now = new Date();

    await db.transaction(async (tx) => {
      await tx
        .update(translations)
        .set({
          sourceId: null,
          sourceContentHashAtLastEdit: null,
          updatedAt: now,
        })
        .where(sql`${translations.sourceId} is not null`);

      await tx.delete(lot51StringSources);
    });

    return {
      deletedCount: Number(total ?? 0),
      deleteAll: true,
    };
  }

  const normalizedRows = parsed.rows.map((row) => ({
    instanceId: row.instanceId,
    dlcTag: normalizePackTag(row.dlcTag),
    locale: row.locale ? normalizeLocaleName(row.locale) : undefined,
  }));

  const conditions = normalizedRows.map((row) =>
    row.locale
      ? and(
          eq(lot51StringSources.instanceId, row.instanceId),
          eq(lot51StringSources.pack, row.dlcTag),
          eq(lot51StringSources.lang, row.locale)
        )!
      : and(
          eq(lot51StringSources.instanceId, row.instanceId),
          eq(lot51StringSources.pack, row.dlcTag)
        )!
  );

  if (conditions.length === 0) {
    throw new ValidationError('No dictionary rows were provided for deletion.');
  }

  const rowsToDelete = await db
    .select({ id: lot51StringSources.id })
    .from(lot51StringSources)
    .where(conditions.length === 1 ? conditions[0] : or(...conditions));

  const deleteIds = rowsToDelete.map((row) => row.id);
  if (deleteIds.length > 0) {
    const now = new Date();
    await db.transaction(async (tx) => {
      await tx
        .update(translations)
        .set({
          sourceId: null,
          sourceContentHashAtLastEdit: null,
          updatedAt: now,
        })
        .where(inArray(translations.sourceId, deleteIds));

      await tx.delete(lot51StringSources).where(inArray(lot51StringSources.id, deleteIds));
    });
  }

  return {
    deletedCount: deleteIds.length,
    deleteAll: false,
  };
}
