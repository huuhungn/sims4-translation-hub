import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok } from '@/app/api/_lib/api-response';
import { listWikiRuns } from '@/services/wiki-run-list.service';

export const dynamic = 'force-dynamic';

const limitSchema = z.coerce.number().int().min(1).max(100).default(20);
const includeSupersededSchema = z.enum(['1', 'true', 'yes']);

export async function GET(request: NextRequest) {
  try {
    const limit = limitSchema.parse(request.nextUrl.searchParams.get('limit') ?? undefined);
    const includeSupersededParam = request.nextUrl.searchParams.get('includeSuperseded');
    const includeSuperseded = includeSupersededParam !== null &&
      includeSupersededSchema.safeParse(includeSupersededParam).success;

    return ok(await listWikiRuns(limit, includeSuperseded));
  } catch (error) {
    return fail(error);
  }
}
