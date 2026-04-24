import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { searchDictionary } from '@/services/dictionary.service';
import { formatErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';

const querySchema = z.object({
  q: z.string().trim().max(300).optional(),
  cursor: z.string().trim().min(1).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
});

function parseMultiValues(searchParams: URLSearchParams, key: string): string[] {
  const withBrackets = searchParams.getAll(`${key}[]`);
  if (withBrackets.length > 0) {
    return withBrackets.map((value) => value.trim()).filter((value) => value.length > 0);
  }

  const repeated = searchParams.getAll(key).map((value) => value.trim()).filter((value) => value.length > 0);
  if (repeated.length > 1) {
    return repeated;
  }

  if (repeated.length === 1 && repeated[0].includes(',')) {
    return repeated[0]
      .split(',')
      .map((value) => value.trim())
      .filter((value) => value.length > 0);
  }

  return repeated;
}

export async function GET(request: NextRequest) {
  try {
    const query = querySchema.parse({
      q: request.nextUrl.searchParams.get('q') ?? undefined,
      cursor: request.nextUrl.searchParams.get('cursor') ?? undefined,
      page: request.nextUrl.searchParams.get('page') ?? undefined,
      limit: request.nextUrl.searchParams.get('limit') ?? undefined,
    });

    const locales = parseMultiValues(request.nextUrl.searchParams, 'locales');
    const packs = parseMultiValues(request.nextUrl.searchParams, 'packs');

    const result = await searchDictionary({
      q: query.q,
      cursor: query.cursor,
      page: query.page,
      limit: query.limit,
      locales,
      packs,
    });

    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
