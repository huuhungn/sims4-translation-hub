import { z } from 'zod';
import { fail, ok, parseJson } from '@/app/api/_lib/api-response';
import { AppError } from '@/lib/errors';
import { pruneRagRetrievalTraces } from '@/services/rag-retrieval.service';

export const dynamic = 'force-dynamic';

const pruneSchema = z.object({
  olderThanDays: z.number().int().min(1).max(365).optional(),
});

export async function POST(request: Request) {
  try {
    if (process.env.SIMS4_MCP_ENABLE_WRITES !== '1') {
      throw new AppError(
        'RAG trace pruning is disabled because SIMS4_MCP_ENABLE_WRITES is not set to 1.',
        403,
        'WRITES_DISABLED'
      );
    }

    const body = await parseJson(request, pruneSchema);
    return ok(await pruneRagRetrievalTraces(body));
  } catch (error) {
    return fail(error);
  }
}
