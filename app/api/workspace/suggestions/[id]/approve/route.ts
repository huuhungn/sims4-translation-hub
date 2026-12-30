import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok } from '@/lib/api-response';
import { approveTranslationSuggestion } from '@/services/translation-suggestions.service';
import { getWorkspaceStringById } from '@/services/workspace.service';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  id: z.coerce.number().int(),
});

// The body is optional: only warning overrides send one.
const bodySchema = z.object({
  warningOverrideReason: z.string().trim().min(1).max(500).optional(),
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
    const body = bodySchema.parse(await request.json().catch(() => ({})));
    const result = await approveTranslationSuggestion({
      suggestionId: params.id,
      approvedBy: getEditorId(request),
      warningOverrideReason: body.warningOverrideReason,
      explicit: true,
    });
    const workspaceRow = await getWorkspaceStringById(`target:${result.translationId}`, {
      editorId: getEditorId(request),
    });

    return ok({ ...result, workspaceRow });
  } catch (error) {
    return fail(error);
  }
}
