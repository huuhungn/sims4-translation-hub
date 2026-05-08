import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { formatErrorResponse } from '@/lib/errors';
import { listSemanticMemoryRecords } from '@/services/semantic-memory.service';
import { PROJECT_KINDS, SOURCE_SCOPE_KINDS } from '@/types';

export const dynamic = 'force-dynamic';

const searchSchema = z.object({
  q: z.string().trim().optional(),
  projectKind: z.enum(PROJECT_KINDS).optional(),
  projectId: z.string().uuid().optional(),
  sourceScopeKind: z.enum(SOURCE_SCOPE_KINDS).optional(),
  sourceScopeKey: z.string().trim().optional(),
  scopePrefix: z.string().trim().min(1).max(80).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(200).optional(),
  sort: z.enum(['updatedAt', 'englishText', 'vietnameseText']).optional(),
  direction: z.enum(['asc', 'desc']).optional(),
});

export async function GET(request: NextRequest) {
  try {
    const input = searchSchema.parse({
      q: request.nextUrl.searchParams.get('q') || undefined,
      projectKind: request.nextUrl.searchParams.get('projectKind') || undefined,
      projectId: request.nextUrl.searchParams.get('projectId') || undefined,
      sourceScopeKind: request.nextUrl.searchParams.get('sourceScopeKind') || undefined,
      sourceScopeKey: request.nextUrl.searchParams.get('sourceScopeKey') || undefined,
      scopePrefix: request.nextUrl.searchParams.get('scopePrefix') || undefined,
      page: request.nextUrl.searchParams.get('page') || undefined,
      pageSize: request.nextUrl.searchParams.get('pageSize') || undefined,
      sort: request.nextUrl.searchParams.get('sort') || undefined,
      direction: request.nextUrl.searchParams.get('direction') || undefined,
    });

    const result = await listSemanticMemoryRecords(input);
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
