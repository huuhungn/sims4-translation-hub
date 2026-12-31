import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok } from '@/app/api/_lib/api-response';
import { resolveRequestActor } from '@/lib/request-actor';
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

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const body = bodySchema.parse(await request.json().catch(() => ({})));
    const actor = await resolveRequestActor(request);
    const result = await approveTranslationSuggestion({
      suggestionId: params.id,
      approvedBy: actor,
      warningOverrideReason: body.warningOverrideReason,
      explicit: true,
    });
    const workspaceRow = await getWorkspaceStringById(`target:${result.translationId}`, {
      editorId: actor,
    });

    return ok({ ...result, workspaceRow });
  } catch (error) {
    return fail(error);
  }
}
