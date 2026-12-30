import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail } from '@/lib/api-response';
import { getWikiRunDetail } from '@/services/wiki-run-detail.service';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  id: z.string().uuid(),
});

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const params = paramsSchema.parse(await context.params);
    const titleQuery = request.nextUrl.searchParams.get('title')?.trim() ?? '';

    return await getWikiRunDetail(params, titleQuery);
  } catch (error) {
    return fail(error);
  }
}
