import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { listWorkspaceStrings } from '@/services/workspace.service';
import { TRANSLATION_STATUSES } from '@/types';
import { formatErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';

const searchSchema = z.object({
  projectId: z.string().uuid().optional(),
  fileId: z.string().uuid().optional(),
  packs: z.string().trim().optional(),
  status: z.enum(TRANSLATION_STATUSES).optional(),
  search: z.string().trim().max(300).optional(),
  cursor: z.coerce.number().int().positive().optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
  pageSize: z.coerce.number().int().min(1).max(1000).optional(),
});

export async function GET(request: NextRequest) {
  try {
    const parsed = searchSchema.parse({
      projectId: request.nextUrl.searchParams.get('projectId') || undefined,
      fileId: request.nextUrl.searchParams.get('fileId') || undefined,
      packs: request.nextUrl.searchParams.get('packs') ?? undefined,
      status: request.nextUrl.searchParams.get('status') || undefined,
      search: request.nextUrl.searchParams.get('search') || undefined,
      cursor: request.nextUrl.searchParams.get('cursor') || undefined,
      page: request.nextUrl.searchParams.get('page') || undefined,
      limit: request.nextUrl.searchParams.get('limit') || undefined,
      pageSize: request.nextUrl.searchParams.get('pageSize') || undefined,
    });

    const result = await listWorkspaceStrings({
      projectId: parsed.projectId,
      fileId: parsed.fileId,
      packs: parsed.packs !== undefined
        ? parsed.packs.split(',').map((pack) => pack.trim()).filter(Boolean)
        : undefined,
      status: parsed.status,
      search: parsed.search,
      cursor: parsed.cursor,
      page: parsed.page,
      limit: parsed.limit ?? parsed.pageSize,
    });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
