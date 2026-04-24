import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { formatErrorResponse } from '@/lib/errors';
import { deleteProjectCascade, updateProject } from '@/services/project.service';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  projectId: z.string().uuid(),
});

const updateProjectSchema = z.object({
  name: z.string().trim().min(1),
  author: z.string().trim().optional().nullable(),
  key: z.string().trim().min(1),
  namespace: z.string().trim().optional().nullable(),
});

function getActor(request: NextRequest): string {
  return request.headers.get('x-editor-id')?.trim() || 'admin@sims4.local';
}

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ projectId: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const input = updateProjectSchema.parse(await request.json());
    const result = await updateProject(params.projectId, {
      ...input,
      updatedBy: getActor(request),
    });

    return NextResponse.json({
      success: true,
      data: result,
    });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ projectId: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const result = await deleteProjectCascade({
      projectId: params.projectId,
      deletedBy: getActor(request),
    });

    return NextResponse.json({
      success: true,
      data: result,
    });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
