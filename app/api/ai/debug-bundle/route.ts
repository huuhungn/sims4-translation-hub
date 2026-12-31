import { z } from 'zod';
import { fail, ok } from '@/app/api/_lib/api-response';
import { getAiDebugBundle } from '@/services/ai-debug-bundle.service';

export const dynamic = 'force-dynamic';

const querySchema = z.object({
  translationId: z.coerce.number().int().positive().optional(),
  instanceId: z.string().trim().min(1).optional(),
  pack: z.string().trim().min(1).optional(),
});

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const parsed = querySchema.parse({
      translationId: url.searchParams.get('translationId') ?? undefined,
      instanceId: url.searchParams.get('instanceId') ?? undefined,
      pack: url.searchParams.get('pack') ?? undefined,
    });

    return ok(await getAiDebugBundle(parsed));
  } catch (error) {
    return fail(error);
  }
}
