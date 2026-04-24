import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { formatErrorResponse } from '@/lib/errors';
import { bulkDeleteSemanticMemoryRecords } from '@/services/semantic-memory.service';

export const dynamic = 'force-dynamic';

const bulkDeleteSchema = z.object({
  memoryIds: z.array(z.number().int().positive()).min(1).max(500),
});

function getActor(request: NextRequest): string {
  return request.headers.get('x-editor-id')?.trim() || 'admin@sims4.local';
}

export async function DELETE(request: NextRequest) {
  try {
    const input = bulkDeleteSchema.parse(await request.json());
    const result = await bulkDeleteSemanticMemoryRecords({
      memoryIds: input.memoryIds,
      deletedBy: getActor(request),
    });

    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
