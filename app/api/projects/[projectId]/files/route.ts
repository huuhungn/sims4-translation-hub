import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createProjectFile, listProjectFiles } from '@/services/project.service';
import { PROJECT_SOURCE_FORMATS, SOURCE_SCOPE_KINDS } from '@/types';
import { formatErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  projectId: z.string().uuid(),
});

const createProjectFileSchema = z.object({
  slug: z.string().trim().min(1),
  title: z.string().trim().min(1),
  sourceFormat: z.enum(PROJECT_SOURCE_FORMATS),
  sourceScopeKind: z.enum(SOURCE_SCOPE_KINDS),
  sourceScopeKey: z.string().trim().min(1),
  checksum: z.string().trim().optional().nullable(),
});

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ projectId: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const files = await listProjectFiles(params.projectId);
    return NextResponse.json({ success: true, data: files });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ projectId: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const input = createProjectFileSchema.parse(await request.json());
    const file = await createProjectFile({
      projectId: params.projectId,
      ...input,
    });
    return NextResponse.json({ success: true, data: file });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
