import { z } from 'zod';
import { fail, ok, parseJson } from '@/app/api/_lib/api-response';
import { clearDictionaryReferenceIndexFailures } from '@/services/dictionary-reference-memory.service';

export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  sourceIds: z.array(z.string().uuid()).max(1000).optional(),
  runId: z.string().trim().min(1).optional(),
  locale: z.string().trim().min(1).optional(),
  pack: z.string().trim().min(1).optional(),
  errorCode: z.string().trim().min(1).optional(),
  retryable: z.boolean().optional(),
});

export async function POST(request: Request) {
  try {
    const body = await parseJson(request, bodySchema);
    return ok(await clearDictionaryReferenceIndexFailures(body));
  } catch (error) {
    return fail(error);
  }
}
