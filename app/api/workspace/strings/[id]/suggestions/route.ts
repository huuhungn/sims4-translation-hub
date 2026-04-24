import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { formatErrorResponse } from '@/lib/errors';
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
    return NextResponse.json({ success: true, data: suggestions });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const body = createSuggestionSchema.parse(await request.json());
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

    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
