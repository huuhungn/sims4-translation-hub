import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { syncWorkspaceFromDictionary } from '@/services/workspace.service';
import { formatErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';

const syncSchema = z.object({
  fileId: z.string().uuid().optional(),
});

export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();
    const parsed = syncSchema.parse(rawBody ? JSON.parse(rawBody) : {});
    const result = await syncWorkspaceFromDictionary(parsed.fileId);

    return NextResponse.json({
      success: true,
      data: result,
    });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
