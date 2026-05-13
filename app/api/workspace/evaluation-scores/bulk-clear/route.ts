import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { clearWorkspaceEvaluationScores } from '@/services/translation-suggestions.service';
import { formatErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';

const bulkClearScoresSchema = z.object({
  translationIds: z.array(z.number().int().positive()).min(1).max(1000),
});

function getEditorId(request: NextRequest): string {
  return request.headers.get('x-editor-id')?.trim() || 'admin@sims4.local';
}

export async function POST(request: NextRequest) {
  try {
    const body = bulkClearScoresSchema.parse(await request.json());
    const uniqueIds = [...new Set(body.translationIds)];
    const clearedBy = getEditorId(request);

    let totalCleared = 0;
    const clearedIds: number[] = [];

    for (const translationId of uniqueIds) {
      try {
        const result = await clearWorkspaceEvaluationScores({
          translationId,
          clearedBy,
        });
        if (result.clearedCount > 0) {
          totalCleared += result.clearedCount;
          clearedIds.push(translationId);
        }
      } catch (error) {
        console.warn(`[BulkClearScores] Skipped translation #${translationId}:`, error);
      }
    }

    return NextResponse.json({
      success: true,
      data: {
        requestedCount: uniqueIds.length,
        clearedCount: totalCleared,
        clearedTranslationCount: clearedIds.length,
        skippedCount: uniqueIds.length - clearedIds.length,
      },
    });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json(
      { success: false, error: formatted.error },
      { status: formatted.status }
    );
  }
}
