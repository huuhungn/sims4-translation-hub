import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { bulkUnapproveTranslations } from '@/services/workspace.service';
import { formatErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';

const bulkUnapproveSchema = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(1000),
});

function getEditorId(request: NextRequest): string {
  return request.headers.get('x-editor-id')?.trim() || 'admin@sims4.local';
}

export async function POST(request: NextRequest) {
  try {
    const body = bulkUnapproveSchema.parse(await request.json());
    const result = await bulkUnapproveTranslations(body.ids, getEditorId(request));
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
