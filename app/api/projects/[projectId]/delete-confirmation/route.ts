import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { formatErrorResponse } from '@/lib/errors';
import { resolveRequestActor } from '@/lib/request-actor';
import { confirmProjectDelete } from '@/services/project.service';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  projectId: z.string().uuid(),
});

/** Deletes nothing: counts the translations a project delete would remove and issues the token that delete needs. */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ projectId: string }> }
) {
  try {
    const { projectId } = paramsSchema.parse(await context.params);
    const data = await confirmProjectDelete({ projectId, deletedBy: await resolveRequestActor(request) });
    return NextResponse.json({ success: true, data });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
