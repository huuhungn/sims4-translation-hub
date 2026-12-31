import { z } from 'zod';
import { fail, ok, parseJson } from '@/app/api/_lib/api-response';
import { retryDictionaryReferenceIndexFailures } from '@/services/dictionary-reference-memory.service';

export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  sourceIds: z.array(z.string().uuid()).max(500).optional(),
  runId: z.string().trim().min(1).optional(),
  locale: z.string().trim().min(1).optional(),
  pack: z.string().trim().min(1).optional(),
  errorCode: z.string().trim().min(1).optional(),
  retryable: z.boolean().optional(),
  limit: z.number().int().min(1).max(500).optional(),
});

export async function POST(request: Request) {
  try {
    const body = await parseJson(request, bodySchema);
    return ok(await retryDictionaryReferenceIndexFailures(body));
  } catch (error) {
    return fail(error);
  }
}
