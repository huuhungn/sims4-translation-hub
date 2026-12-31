import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok } from '@/app/api/_lib/api-response';
import { resolveRequestActor } from '@/lib/request-actor';
import { getCommunityTmMatches } from '@/services/community-tm.service';
import { getWorkspaceStringById } from '@/services/workspace.service';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  id: z.string().min(1),
});

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const item = await getWorkspaceStringById(params.id, {
      projectId: request.nextUrl.searchParams.get('projectId') || undefined,
      fileId: request.nextUrl.searchParams.get('fileId') || undefined,
      editorId: await resolveRequestActor(request),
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
