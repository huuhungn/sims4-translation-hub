import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok, parseJson } from '@/app/api/_lib/api-response';
import { resolveRequestActor } from '@/lib/request-actor';
import {
  clearWorkspaceEvaluationScores,
  clearWorkspaceOptionEvaluationScore,
} from '@/services/translation-suggestions.service';

export const dynamic = 'force-dynamic';

const clearEvaluationScoresSchema = z.object({
  translationId: z.number().int().positive(),
  optionKey: z.string().regex(/^(suggestion|history):\d+$/).optional(),
});

export async function DELETE(request: NextRequest) {
  try {
    const body = await parseJson(request, clearEvaluationScoresSchema);
    const clearedBy = await resolveRequestActor(request);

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
