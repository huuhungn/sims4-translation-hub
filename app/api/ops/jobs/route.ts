import { NextRequest } from 'next/server';
import { z } from 'zod';
import { fail, ok } from '@/app/api/_lib/api-response';
import { listOpsJobs } from '@/services/ops.service';

export const dynamic = 'force-dynamic';

const querySchema = z.object({
  status: z.enum(['waiting', 'active', 'delayed', 'completed', 'failed', 'paused']).optional(),
  kind: z.enum([
    'evaluation',
    'batch_translate',
    'bulk_ai',
    'single_ai_generation',
    'semantic_index',
    'dictionary_reference_index',
    'knowledge_sync',
  ]).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export async function GET(request: NextRequest) {
  try {
    const query = querySchema.parse({
      status: request.nextUrl.searchParams.get('status') ?? undefined,
      kind: request.nextUrl.searchParams.get('kind') ?? undefined,
      limit: request.nextUrl.searchParams.get('limit') ?? undefined,
    });

    return ok(await listOpsJobs(query));
  } catch (error) {
    return fail(error);
  }
}
