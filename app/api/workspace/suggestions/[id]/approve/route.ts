import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok } from '@/lib/api-response';
import { approveTranslationSuggestion } from '@/services/translation-suggestions.service';
import { getWorkspaceStringById } from '@/services/workspace.service';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  id: z.coerce.number().int(),
});

function getEditorId(request: NextRequest): string {
  return request.headers.get('x-editor-id')?.trim() || 'admin@sims4.local';
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const result = await approveTranslationSuggestion({
      suggestionId: params.id,
      approvedBy: getEditorId(request),
    });
    const workspaceRow = await getWorkspaceStringById(`target:${result.translationId}`, {
      editorId: getEditorId(request),
    });

    return ok({ ...result, workspaceRow });
  } catch (error) {
    return fail(error);
  }
}
