import { NextRequest } from 'next/server';
import { z } from 'zod';
import {
  autosaveWorkspaceString,
  deleteWorkspaceString,
  getWorkspaceStringById,
} from '@/services/workspace.service';
import { fail, ok, parseJson } from '@/app/api/_lib/api-response';
import { ValidationError } from '@/lib/errors';
import { resolveRequestActor } from '@/lib/request-actor';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  id: z.string().min(1),
});

const autosaveSchema = z.object({
  vietnameseText: z.string().refine((value) => value.trim().length > 0, {
    message: 'vietnameseText cannot be empty',
  }),
  projectId: z.string().uuid().optional(),
  fileId: z.string().uuid().optional(),
  sourceId: z.string().uuid().optional(),
  targetLocale: z.literal('Vietnamese').optional(),
  expectedText: z.string().optional(),
});

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const item = await getWorkspaceStringById(params.id, {
      projectId: _request.nextUrl.searchParams.get('projectId') || undefined,
      fileId: _request.nextUrl.searchParams.get('fileId') || undefined,
      editorId: await resolveRequestActor(_request),
    });
    return ok(item);
  } catch (error) {
    return fail(error);
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const body = await parseJson(request, autosaveSchema);
    const updated = await autosaveWorkspaceString(params.id, body.vietnameseText, await resolveRequestActor(request), {
      projectId: body.projectId,
      fileId: body.fileId,
      expectedText: body.expectedText,
    });
    return ok(updated);
  } catch (error) {
    return fail(error);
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
      throw new ValidationError('Only existing target translations can be deleted.');
    }
    const deleted = await deleteWorkspaceString(parsedId, await resolveRequestActor(request));
    return ok(deleted);
  } catch (error) {
    return fail(error);
  }
}
