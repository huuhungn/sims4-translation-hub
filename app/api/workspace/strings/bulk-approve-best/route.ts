import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
function getEditorId(request: NextRequest): string {
  return request.headers.get('x-editor-id')?.trim() || 'admin@sims4.local';
}
import { bulkApproveHighestScoredTranslations } from '@/services/translation-suggestions.service';
import { formatErrorResponse } from '@/lib/errors';

const bulkApproveBestSchema = z.object({
  ids: z.array(z.number().int().positive()),
  // Also approve over human_edited drafts; without it they are skipped.
  forceApprove: z.boolean().optional(),
});

export async function POST(request: NextRequest) {
  try {
    const body = bulkApproveBestSchema.parse(await request.json());
    const result = await bulkApproveHighestScoredTranslations(body.ids, getEditorId(request), body.forceApprove);
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    console.error('Bulk approve best evaluation API error:', error);
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
