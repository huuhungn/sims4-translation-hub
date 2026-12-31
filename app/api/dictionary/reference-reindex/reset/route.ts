import { z } from 'zod';
import { fail, ok, parseJson } from '@/app/api/_lib/api-response';
import { resetDictionaryReferenceVectorIndex } from '@/services/dictionary-reference-memory.service';

export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  scope: z.enum(['selected', 'run', 'pack', 'locale', 'model', 'all']),
  confirmation: z.string().trim().optional(),
  sourceIds: z.array(z.string().uuid()).max(1000).optional(),
  runId: z.string().trim().min(1).optional(),
  pack: z.string().trim().min(1).optional(),
  locale: z.string().trim().min(1).optional(),
  model: z.string().trim().min(1).optional(),
});

export async function POST(request: Request) {
  try {
    const body = await parseJson(request, bodySchema);
    return ok(await resetDictionaryReferenceVectorIndex(body));
  } catch (error) {
    return fail(error);
  }
}
