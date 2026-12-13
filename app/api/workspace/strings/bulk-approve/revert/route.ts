import { NextRequest, NextResponse } from 'next/server';
import { revertBulkApproval } from '@/services/workspace.service';
import { bulkApprovalUndoSchema } from '@/lib/bulk-approval-undo';
import { formatErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';

function getEditorId(request: NextRequest): string {
  return request.headers.get('x-editor-id')?.trim() || 'admin@sims4.local';
}

export async function POST(request: NextRequest) {
  try {
    const body = bulkApprovalUndoSchema.parse(await request.json());
    const result = await revertBulkApproval(body.entries, getEditorId(request));
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
