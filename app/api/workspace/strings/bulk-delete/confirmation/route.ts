import { NextRequest, NextResponse } from 'next/server';
import { confirmBulkDeleteByFilter } from '@/services/workspace.service';
import { formatErrorResponse } from '@/lib/errors';
import { resolveRequestActor } from '@/lib/request-actor';
import { bulkDeleteScopeSchema } from '../scope-schema';

export const dynamic = 'force-dynamic';

/** Deletes nothing: counts what a `scope: "all"` delete would remove and issues the token that delete needs. */
export async function POST(request: NextRequest) {
  try {
    const { filters, includeApproved } = bulkDeleteScopeSchema.parse(await request.json());
    const editedBy = await resolveRequestActor(request);
    const data = await confirmBulkDeleteByFilter({ ...filters, includeApproved, editedBy });
    return NextResponse.json({ success: true, data });
  } catch (error) {
    console.error('Workspace bulk delete confirmation failed', { error });
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
