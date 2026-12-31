import { NextRequest } from 'next/server';
import { z } from 'zod';
import { getWorkspaceStringById, unapproveWorkspaceString } from '@/services/workspace.service';
import { fail, ok } from '@/app/api/_lib/api-response';
import { resolveRequestActor } from '@/lib/request-actor';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  id: z.coerce.number().int().positive(),
});

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const actor = await resolveRequestActor(request);
    const updated = await unapproveWorkspaceString(params.id, actor);
    const workspaceRow = await getWorkspaceStringById(`target:${updated.id}`, {
      editorId: actor,
    });
    return ok({ ...updated, workspaceRow });
  } catch (error) {
    return fail(error);
  }
}
