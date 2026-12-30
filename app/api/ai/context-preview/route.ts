import { z } from 'zod';
import { fail } from '@/lib/api-response';
import { getAiContextPreview } from '@/services/ai-context-preview.service';

export const dynamic = 'force-dynamic';

const querySchema = z.object({
  translationId: z.coerce.number().int().positive().optional(),
});

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const parsed = querySchema.parse({
      translationId: url.searchParams.get('translationId') ?? undefined,
    });

    return await getAiContextPreview(parsed);
  } catch (error) {
    return fail(error);
  }
}
