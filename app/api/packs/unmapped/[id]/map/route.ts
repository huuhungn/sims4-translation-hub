import { z } from 'zod';
import { fail, ok } from '@/app/api/_lib/api-response';
import { SIMS_PACK_TYPES } from '@/services/pack-sync.service';
import { mapUnmappedDlc } from '@/services/unmapped-dlc.service';

const mapSchema = z.object({
  packCode: z.string().trim().min(1),
  name: z.string().trim().optional(),
  releaseDate: z.string().trim().optional(),
  packType: z.enum(SIMS_PACK_TYPES).optional(),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id: idParam } = await context.params;
    const id = parseInt(idParam, 10);
    if (isNaN(id)) throw new Error('Invalid ID');

    const body = await request.json();
    const input = mapSchema.parse(body);

    return ok(await mapUnmappedDlc(id, input));
  } catch (error) {
    return fail(error);
  }
}
