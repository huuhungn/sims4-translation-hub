import { z } from 'zod';
import { AppError } from '@/lib/errors';
import { fail, ok } from '@/app/api/_lib/api-response';
import {
  resumeDictionaryReferenceReindexRun,
} from '@/services/dictionary-reference-memory.service';
import { assertDictionaryReferenceReindexPreflight } from '@/services/rag-health.service';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  runId: z.string().trim().min(1),
});

const bodySchema = z.object({
  limit: z.number().int().min(1).max(500).optional(),
}).optional().default({});

export async function POST(request: Request, context: { params: Promise<{ runId: string }> }) {
  try {
    const params = paramsSchema.parse(await context.params);
    const rawBody = await request.text();
    const body = bodySchema.parse(rawBody.trim().length > 0 ? JSON.parse(rawBody) : {});
    const preflight = await assertDictionaryReferenceReindexPreflight();
    const scheduled = await resumeDictionaryReferenceReindexRun({
      runId: params.runId,
      limit: body.limit,
    });

    return ok({
      queued: true,
      preflight,
      ...scheduled,
    });
  } catch (error) {
    if (error instanceof SyntaxError) {
      return fail(new AppError('Request body must be valid JSON.', 400, 'INVALID_JSON'));
    }
    return fail(error);
  }
}
