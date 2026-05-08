import { NextRequest } from 'next/server';
import { z } from 'zod';
import { getWorkspaceStringById, unapproveWorkspaceString } from '@/services/workspace.service';
import { fail, ok } from '@/lib/api-response';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  id: z.coerce.number().int().positive(),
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
    const updated = await unapproveWorkspaceString(params.id, getEditorId(request));
    const workspaceRow = await getWorkspaceStringById(`target:${updated.id}`, {
      editorId: getEditorId(request),
    });
    return ok({ ...updated, workspaceRow });
  } catch (error) {
    return fail(error);
  }
}
