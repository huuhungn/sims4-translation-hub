import { z } from 'zod';
import { fail, ok } from '@/app/api/_lib/api-response';
import { getOpsJobDetail } from '@/services/ops.service';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  id: z.string().trim().min(1),
});

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const params = paramsSchema.parse(await context.params);
    return ok(await getOpsJobDetail(params.id));
  } catch (error) {
    return fail(error);
  }
}
