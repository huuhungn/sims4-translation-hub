import { NextRequest, NextResponse } from 'next/server';
import { revertBulkApproval } from '@/services/workspace.service';
import { bulkApprovalUndoSchema } from '@/lib/bulk-approval-undo';
import { formatErrorResponse } from '@/lib/errors';
import { resolveRequestActor } from '@/lib/request-actor';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const body = bulkApprovalUndoSchema.parse(await request.json());
    const result = await revertBulkApproval(body.entries, await resolveRequestActor(request));
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
