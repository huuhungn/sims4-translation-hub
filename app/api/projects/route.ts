import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createProject, listProjects } from '@/services/project.service';
import { PROJECT_KINDS } from '@/types';
import { formatErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';

const createProjectSchema = z.object({
  key: z.string().trim().min(1),
  name: z.string().trim().min(1),
  kind: z.enum(PROJECT_KINDS),
  namespace: z.string().trim().optional().nullable(),
  author: z.string().trim().optional().nullable(),
  upstreamUrl: z.string().trim().optional().nullable(),
  description: z.string().trim().optional().nullable(),
  sourceLocale: z.string().trim().optional(),
  targetLocale: z.string().trim().optional(),
});

export async function GET(request: NextRequest) {
  try {
    const kind = request.nextUrl.searchParams.get('kind');
    const includeArchived = request.nextUrl.searchParams.get('includeArchived') === 'true';
    const projects = await listProjects({
      kind: kind && PROJECT_KINDS.includes(kind as (typeof PROJECT_KINDS)[number])
        ? (kind as (typeof PROJECT_KINDS)[number])
        : undefined,
      includeArchived,
    });
    return NextResponse.json({ success: true, data: projects });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}

export async function POST(request: NextRequest) {
  try {
    const input = createProjectSchema.parse(await request.json());
    const project = await createProject(input);
    return NextResponse.json({ success: true, data: project });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
