import { NextResponse } from 'next/server';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/db';
import { translationSuggestions, translations } from '@/db/schema';
import { formatErrorResponse, ValidationError } from '@/lib/errors';
import { resolveDefaultWorkspaceAssignment } from '@/services/translation.service';
import { DEFAULT_PACK_TAG, normalizePackTag } from '@/lib/sims-reference';

export const dynamic = 'force-dynamic';

const lookupBodySchema = z.object({
  items: z.array(
    z.object({
      instanceId: z.string().trim().min(1),
      dlcTag: z.string().trim().optional(),
    })
  ).min(1).max(10000),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = lookupBodySchema.safeParse(body);

    if (!parsed.success) {
      throw new ValidationError('Payload must include a non-empty instanceIds string array.');
    }

    const items = parsed.data.items
      .map((item) => ({
        instanceId: item.instanceId.trim(),
        dlcTag: normalizePackTag(item.dlcTag) || DEFAULT_PACK_TAG,
      }))
      .filter((item) => item.instanceId.length > 0);
    if (items.length === 0) {
      throw new ValidationError('No valid lookup items were provided.');
    }

    const assignment = await resolveDefaultWorkspaceAssignment();
    const instanceIds = [...new Set(items.map((item) => item.instanceId))];
    const dlcTags = [...new Set(items.map((item) => item.dlcTag))];
    const rows = await db
      .select({
        instanceId: translations.instanceId,
        dlcTag: translations.dlcTag,
        candidateCount: sql<number>`count(${translationSuggestions.id})`,
      })
      .from(translations)
      .leftJoin(
        translationSuggestions,
        eq(translationSuggestions.translationId, translations.id)
      )
      .where(
        and(
          eq(translations.fileId, assignment.fileId),
          inArray(translations.instanceId, instanceIds),
          inArray(translations.dlcTag, dlcTags)
        )
      )
      .groupBy(translations.instanceId, translations.dlcTag);

    const candidateCounts: Record<string, number> = {};
    for (const row of rows) {
      candidateCounts[`${row.instanceId}|${row.dlcTag}`] = Number.isFinite(row.candidateCount)
        ? row.candidateCount
        : 0;
    }

    return NextResponse.json({
      success: true,
      data: {
        candidateCounts,
      },
    });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
