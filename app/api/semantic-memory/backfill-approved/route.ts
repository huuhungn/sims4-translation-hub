import { z } from 'zod';
import { fail, ok, parseJson } from '@/app/api/_lib/api-response';
import { scheduleSemanticBackfillForApprovedTranslations } from '@/services/semantic-memory.service';

export const dynamic = 'force-dynamic';

const backfillSchema = z.object({
  limit: z.number().int().min(1).max(500).optional(),
});

export async function POST(request: Request) {
  try {
    const body = await parseJson(request, backfillSchema);
    return ok(await scheduleSemanticBackfillForApprovedTranslations({ limit: body.limit }), { status: 202 });
  } catch (error) {
    return fail(error);
  }
}
