import { z } from 'zod';
import { fail, ok } from '@/app/api/_lib/api-response';
import { requestDictionaryReferenceReindexRunStop } from '@/services/dictionary-reference-memory.service';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  runId: z.string().trim().min(1),
});

export async function POST(_request: Request, context: { params: Promise<{ runId: string }> }) {
  try {
    const params = paramsSchema.parse(await context.params);
    return ok(await requestDictionaryReferenceReindexRunStop(params.runId));
  } catch (error) {
    return fail(error);
  }
}
