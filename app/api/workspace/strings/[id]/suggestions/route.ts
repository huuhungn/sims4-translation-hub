import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok, parseJson } from '@/lib/api-response';
import {
  createTranslationSuggestion,
  listTranslationSuggestions,
} from '@/services/translation-suggestions.service';
import { ensureWorkspaceTargetForRowId } from '@/services/workspace.service';
import { TRANSLATION_SUGGESTION_SOURCES } from '@/types';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  id: z.string().min(1),
});

const createSuggestionSchema = z.object({
  suggestedText: z.string().trim().min(1),
  source: z.enum(TRANSLATION_SUGGESTION_SOURCES),
  sourceId: z.string().uuid().optional(),
  targetLocale: z.literal('Vietnamese').optional(),
});

function getEditorId(request: NextRequest): string {
  return request.headers.get('x-editor-id')?.trim() || 'admin@sims4.local';
}

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const parsedId = Number(params.id.startsWith('target:') ? params.id.slice('target:'.length) : params.id);
    const suggestions = Number.isInteger(parsedId) && parsedId > 0 ? await listTranslationSuggestions(parsedId) : [];
    return ok(suggestions);
  } catch (error) {
    return fail(error);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const body = await parseJson(request, createSuggestionSchema);
    const translationId = await ensureWorkspaceTargetForRowId(params.id, {
      projectId: request.nextUrl.searchParams.get('projectId') || undefined,
      fileId: request.nextUrl.searchParams.get('fileId') || undefined,
      editedBy: getEditorId(request),
    });
    const result = await createTranslationSuggestion({
      translationId,
      suggestedText: body.suggestedText,
      source: body.source,
      createdBy: getEditorId(request),
    });

    return ok(result);
  } catch (error) {
    return fail(error);
  }
}
