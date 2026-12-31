import { z } from 'zod';
import { fail, ok } from '@/app/api/_lib/api-response';
import { syncSimsPacks } from '@/services/pack-sync.service';

export const dynamic = 'force-dynamic';

const syncSchema = z.object({
  dryRun: z.boolean().optional(),
  previewOnly: z.boolean().optional(),
  includeSteam: z.boolean().optional(),
  includeEaStore: z.boolean().optional(),
  includeModdersReference: z.boolean().optional(),
});

export async function POST(request: Request) {
  try {
    const rawBody = await request.text();
    const body = rawBody ? syncSchema.parse(JSON.parse(rawBody)) : {};
    const result = await syncSimsPacks(body);
    return ok(result);
  } catch (error) {
    return fail(error);
  }
}
