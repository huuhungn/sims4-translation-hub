import { z } from 'zod';
import { fail, ok } from '@/app/api/_lib/api-response';
import { listDictionaryReferenceIndexFailures } from '@/services/dictionary-reference-memory.service';

export const dynamic = 'force-dynamic';

const querySchema = z.object({
  sourceIds: z.string().trim().optional(),
  runId: z.string().trim().optional(),
  locale: z.string().trim().optional(),
  pack: z.string().trim().optional(),
  errorCode: z.string().trim().optional(),
  retryable: z
    .string()
    .trim()
    .optional()
    .transform((value) => {
      if (value === undefined || value === '') return undefined;
      if (value === 'true') return true;
      if (value === 'false') return false;
      return undefined;
    }),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const query = querySchema.parse(Object.fromEntries(url.searchParams.entries()));
    return ok(
      await listDictionaryReferenceIndexFailures({
        sourceIds: query.sourceIds?.split(',').map((sourceId) => sourceId.trim()).filter(Boolean),
        runId: query.runId,
        locale: query.locale,
        pack: query.pack,
        errorCode: query.errorCode,
        retryable: query.retryable,
        limit: query.limit,
      })
    );
  } catch (error) {
    return fail(error);
  }
}
