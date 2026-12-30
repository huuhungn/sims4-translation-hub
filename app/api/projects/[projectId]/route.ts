import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { formatErrorResponse } from '@/lib/errors';
import { resolveRequestActor } from '@/lib/request-actor';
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

const deleteProjectSchema = z.object({
  // From POST ./delete-confirmation. Without a valid one the delete answers 409 and removes nothing.
  confirmationToken: z.string().max(500).optional(),
});

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ projectId: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const input = updateProjectSchema.parse(await request.json());
    const result = await updateProject(params.projectId, {
      ...input,
      updatedBy: await resolveRequestActor(request),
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
    // No body means no token: the service refuses it.
    const { confirmationToken } = deleteProjectSchema.parse(await request.json().catch(() => ({})));
    const result = await deleteProjectCascade({
      projectId: params.projectId,
      confirmationToken,
      deletedBy: await resolveRequestActor(request),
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
