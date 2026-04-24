import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { formatErrorResponse } from '@/lib/errors';
import { deleteTranslationSuggestion } from '@/services/translation-suggestions.service';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  id: z.coerce.number().int().positive(),
});

function getEditorId(request: NextRequest): string {
  return request.headers.get('x-editor-id')?.trim() || 'admin@sims4.local';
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

    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
