import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok } from '@/lib/api-response';
import { getCommunityTmMatches } from '@/services/community-tm.service';
import { getWorkspaceStringById } from '@/services/workspace.service';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  id: z.string().min(1),
});

function getEditorId(request: NextRequest): string {
  return request.headers.get('x-editor-id')?.trim() || 'admin@sims4.local';
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const item = await getWorkspaceStringById(params.id, {
      projectId: request.nextUrl.searchParams.get('projectId') || undefined,
      fileId: request.nextUrl.searchParams.get('fileId') || undefined,
      editorId: getEditorId(request),
      includeSemanticContext: true,
    });

    return ok({
      vectorContext: item.vectorContext,
      glossaryMatches: item.glossaryMatches,
      translationMemory: item.translationMemory,
      communityReference: await getCommunityTmMatches(item.sourceText),
    });
  } catch (error) {
    return fail(error);
  }
}
