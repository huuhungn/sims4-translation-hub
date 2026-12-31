import { z } from 'zod';
import { fail, ok } from '@/app/api/_lib/api-response';
import { AppError } from '@/lib/errors';
import { clearOpsJobHistory } from '@/services/ops.service';

export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  statuses: z.array(z.enum(['completed', 'failed', 'waiting', 'delayed'])).optional(),
  kind: z
    .enum([
      'evaluation',
      'batch_translate',
      'bulk_ai',
      'single_ai_generation',
      'semantic_index',
      'dictionary_reference_index',
      'knowledge_sync',
    ])
    .optional(),
  graceMs: z.coerce.number().int().min(0).optional(),
  limit: z.coerce.number().int().min(1).max(50000).optional(),
});

export async function POST(request: Request) {
  try {
    const rawBody = await request.text();
    const body = rawBody.trim().length > 0 ? JSON.parse(rawBody) : {};
    const input = bodySchema.parse(body);

    return ok(await clearOpsJobHistory(input));
  } catch (error) {
    if (error instanceof SyntaxError) {
      return fail(new AppError('Request body must be valid JSON.', 400, 'INVALID_JSON'));
    }

    return fail(error);
  }
}
