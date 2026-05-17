import { NextRequest, NextResponse } from 'next/server';
import { desc, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/db';
import { sourceImportRuns } from '@/db/schema';
import { fail } from '@/lib/api-response';

export const dynamic = 'force-dynamic';

const limitSchema = z.coerce.number().int().min(1).max(100).default(20);

function parseSourceKinds(request: NextRequest): string[] {
  return [
    ...new Set(
      request.nextUrl.searchParams
        .getAll('sourceKind')
        .flatMap((value) => value.split(','))
        .map((value) => value.trim())
        .filter(Boolean)
    ),
  ];
}

export async function GET(request: NextRequest) {
  try {
    const limit = limitSchema.parse(request.nextUrl.searchParams.get('limit') ?? undefined);
    const sourceKinds = parseSourceKinds(request);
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

    const runs = sourceKinds.length > 0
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

    return NextResponse.json({ success: true, data: { runs } });
  } catch (error) {
    return fail(error);
  }
}
