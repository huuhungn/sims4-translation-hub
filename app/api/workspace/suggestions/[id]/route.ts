import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok, parseJson } from '@/lib/api-response';
import { deleteTranslationSuggestion, updateTranslationSuggestion } from '@/services/translation-suggestions.service';
import { getWorkspaceStringById } from '@/services/workspace.service';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  id: z.coerce.number().int(),
});

const updateSuggestionSchema = z.object({
  suggestedText: z.string().refine((value) => /\S/u.test(value), 'suggestedText cannot be empty'),
});

function getEditorId(request: NextRequest): string {
  return request.headers.get('x-editor-id')?.trim() || 'admin@sims4.local';
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const body = await parseJson(request, updateSuggestionSchema);
    const result = await updateTranslationSuggestion({
      suggestionId: params.id,
      suggestedText: body.suggestedText,
      updatedBy: getEditorId(request),
    });

    return ok(result);
  } catch (error) {
    return fail(error);
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const result = await deleteTranslationSuggestion({
      suggestionId: params.id,
      deletedBy: getEditorId(request),
    });
    const workspaceRow = await getWorkspaceStringById(`target:${result.translationId}`, {
      editorId: getEditorId(request),
    });

    return ok({
      ...result,
      workspaceRow,
      displayStatus: workspaceRow.displayStatus,
      suggestionCount: workspaceRow.suggestionCount,
      humanDraftSuggestionId: workspaceRow.humanDraftSuggestionId,
      humanDraftText: workspaceRow.humanDraftText,
      hasSuggestions: workspaceRow.hasSuggestions,
    });
  } catch (error) {
    return fail(error);
  }
}
