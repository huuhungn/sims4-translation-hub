import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  autosaveWorkspaceString,
  deleteWorkspaceString,
  getWorkspaceStringById,
} from '@/services/workspace.service';
import { formatErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  id: z.string().min(1),
});

const autosaveSchema = z.object({
  vietnameseText: z.string().trim().min(1),
  projectId: z.string().uuid().optional(),
  fileId: z.string().uuid().optional(),
});

function getEditorId(request: NextRequest): string {
  return request.headers.get('x-editor-id')?.trim() || 'admin@sims4.local';
}

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const item = await getWorkspaceStringById(params.id, {
      projectId: _request.nextUrl.searchParams.get('projectId') || undefined,
      fileId: _request.nextUrl.searchParams.get('fileId') || undefined,
    });
    return NextResponse.json({ success: true, data: item });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const body = autosaveSchema.parse(await request.json());
    const updated = await autosaveWorkspaceString(params.id, body.vietnameseText, getEditorId(request), {
      projectId: body.projectId,
      fileId: body.fileId,
    });
    return NextResponse.json({ success: true, data: updated });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const parsedId = Number(params.id.startsWith('target:') ? params.id.slice('target:'.length) : params.id);
    if (!Number.isInteger(parsedId) || parsedId <= 0) {
      return NextResponse.json(
        { success: false, error: { message: 'Only existing target translations can be deleted.' } },
        { status: 400 }
      );
    }
    const deleted = await deleteWorkspaceString(parsedId, getEditorId(request));
    return NextResponse.json({ success: true, data: deleted });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
