import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { deleteSemanticMemoryRecord } from '@/services/semantic-memory.service';
import { formatErrorResponse } from '@/lib/errors';
import { resolveRequestActor } from '@/lib/request-actor';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  id: z.coerce.number().int().positive(),
});

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const deleted = await deleteSemanticMemoryRecord({
      memoryId: params.id,
      deletedBy: await resolveRequestActor(request),
    });

    return NextResponse.json({
      success: true,
      data: deleted,
    });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
