import { z } from 'zod';
import { fail, ok, parseJson } from '@/app/api/_lib/api-response';
import { getRagQualityReport, runRagQualityEvaluation } from '@/services/rag-retrieval.service';

export const dynamic = 'force-dynamic';

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

const runSchema = z.object({
  limit: z.number().int().min(1).max(200).optional(),
  persist: z.boolean().optional().default(true),
});

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const parsed = querySchema.parse({
      limit: url.searchParams.get('limit') ?? undefined,
    });

    return ok(await getRagQualityReport(parsed.limit ?? 50));
  } catch (error) {
    return fail(error);
  }
}

export async function POST(request: Request) {
  try {
    const body = await parseJson(request, runSchema);
    return ok(await runRagQualityEvaluation(body));
  } catch (error) {
    return fail(error);
  }
}
