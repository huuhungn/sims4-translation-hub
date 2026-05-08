import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok, parseJson } from '@/lib/api-response';
import {
  clearWorkspaceEvaluationScores,
  clearWorkspaceOptionEvaluationScore,
} from '@/services/translation-suggestions.service';

export const dynamic = 'force-dynamic';

const clearEvaluationScoresSchema = z.object({
  translationId: z.number().int().positive(),
  optionKey: z.string().regex(/^(suggestion|history):\d+$/).optional(),
});

function getEditorId(request: NextRequest): string {
  return request.headers.get('x-editor-id')?.trim() || 'admin@sims4.local';
}

export async function DELETE(request: NextRequest) {
  try {
    const body = await parseJson(request, clearEvaluationScoresSchema);
    const clearedBy = getEditorId(request);

    if (body.optionKey) {
      const result = await clearWorkspaceOptionEvaluationScore({
        translationId: body.translationId,
        optionKey: body.optionKey,
        clearedBy,
      });

      return ok({
        translationId: body.translationId,
        ...result,
      });
    }

    return ok(await clearWorkspaceEvaluationScores({
      translationId: body.translationId,
      clearedBy,
    }));
  } catch (error) {
    return fail(error);
  }
}
