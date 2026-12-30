import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { approveWorkspaceString } from '@/services/workspace.service';
import { formatErrorResponse } from '@/lib/errors';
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
    const updated = await approveWorkspaceString(params.id, await resolveRequestActor(request));
    return NextResponse.json({ success: true, data: updated });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
