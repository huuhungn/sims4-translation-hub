import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { searchDictionary } from '@/services/dictionary.service';
import { formatErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';

const querySchema = z.object({
  q: z.string().trim().max(300).optional(),
  pack: z.string().trim().max(80).optional(),
  locale: z.string().trim().max(24).optional(),
  packs: z.string().trim().optional(),
  locales: z.string().trim().optional(),
  limit: z.coerce.number().int().min(1).max(1000).optional(),
  page: z.coerce.number().int().min(1).optional(),
});

function collectValues(searchParams: URLSearchParams, key: string): string[] {
  const bracketed = searchParams.getAll(`${key}[]`).map((value) => value.trim()).filter(Boolean);
  if (bracketed.length > 0) {
    return bracketed;
  }

  const values = searchParams.getAll(key).map((value) => value.trim()).filter(Boolean);
  if (values.length === 1 && values[0].includes(',')) {
    return values[0]
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
  }

  return values;
}

export async function GET(request: NextRequest) {
  try {
    const query = querySchema.parse({
      q: request.nextUrl.searchParams.get('q') ?? undefined,
      pack: request.nextUrl.searchParams.get('pack') ?? undefined,
      locale: request.nextUrl.searchParams.get('locale') ?? undefined,
      packs: request.nextUrl.searchParams.get('packs') ?? undefined,
      locales: request.nextUrl.searchParams.get('locales') ?? undefined,
      limit: request.nextUrl.searchParams.get('limit') ?? undefined,
      page: request.nextUrl.searchParams.get('page') ?? undefined,
    });

    const packs = collectValues(request.nextUrl.searchParams, 'packs');
    const locales = collectValues(request.nextUrl.searchParams, 'locales');

    if (query.pack) {
      packs.push(query.pack);
    }

    if (query.locale) {
      locales.push(query.locale);
    }

    const result = await searchDictionary({
      q: query.q,
      page: query.page,
      limit: query.limit,
      packs: [...new Set(packs)],
      locales: [...new Set(locales)],
    });

    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
