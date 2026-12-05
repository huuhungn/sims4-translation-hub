import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  createGlossaryEntry,
  listGlossaryEntries,
} from '@/services/glossary.service';
import { formatErrorResponse } from '@/lib/errors';
import { glossaryMatchingFieldsSchema, glossaryStatusSchema } from '@/lib/glossary-status';
import { optionalBooleanQuerySchema } from '@/lib/query-params';

export const dynamic = 'force-dynamic';

const glossaryListSchema = z.object({
  projectId: z.string().uuid().optional(),
  query: z.string().trim().optional(),
  isLocked: optionalBooleanQuerySchema,
  status: glossaryStatusSchema.optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(200).optional(),
});

const glossaryCreateSchema = z.object({
  projectId: z.string().uuid().optional(),
  englishTerm: z.string().trim().min(1),
  vietnameseTerm: z.string().trim().min(1),
  rulesContext: z.string().trim().optional(),
  isLocked: z.boolean().optional(),
  ...glossaryMatchingFieldsSchema,
});

function getEditorId(request: NextRequest): string {
  return request.headers.get('x-editor-id')?.trim() || 'admin@sims4.local';
}

export async function GET(request: NextRequest) {
  try {
    const parsed = glossaryListSchema.parse({
      projectId: request.nextUrl.searchParams.get('projectId') || undefined,
      query: request.nextUrl.searchParams.get('query') || undefined,
      isLocked: request.nextUrl.searchParams.get('isLocked') || undefined,
      status: request.nextUrl.searchParams.get('status') || undefined,
      page: request.nextUrl.searchParams.get('page') || undefined,
      pageSize: request.nextUrl.searchParams.get('pageSize') || undefined,
    });

    const result = await listGlossaryEntries(parsed);
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const parsed = glossaryCreateSchema.parse(body);
    const createdBy = getEditorId(request);
    const entry = await createGlossaryEntry(parsed, createdBy);

    return NextResponse.json({ success: true, data: entry }, { status: 201 });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
