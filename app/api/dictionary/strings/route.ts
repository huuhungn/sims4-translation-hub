import { and, count, eq, inArray, or, sql } from 'drizzle-orm';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { db } from '@/db';
import { lot51StringSources, translations } from '@/db/schema';
import { formatErrorResponse, ValidationError } from '@/lib/errors';
import { normalizeLocaleName, normalizePackTag } from '@/lib/sims-reference';

export const dynamic = 'force-dynamic';

const deleteRowSchema = z.object({
  instanceId: z.string().trim().min(1),
  dlcTag: z.string().trim().min(1),
  locale: z.string().trim().optional(),
});

const deleteSchema = z.union([
  z.object({
    deleteAll: z.literal(true),
  }),
  z.object({
    deleteAll: z.literal(false).optional(),
    rows: z.array(deleteRowSchema).min(1),
  }),
]);

export async function DELETE(request: NextRequest) {
  try {
    const parsed = deleteSchema.parse(await request.json());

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

      return NextResponse.json({
        success: true,
        data: {
          deletedCount: Number(total ?? 0),
          deleteAll: true,
        },
      });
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

    return NextResponse.json({
      success: true,
      data: {
        deletedCount: deleteIds.length,
        deleteAll: false,
      },
    });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
