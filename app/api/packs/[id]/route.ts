import { z } from 'zod';
import { fail, ok, parseJson } from '@/lib/api-response';
import { simsPackTypeEnum } from '@/db/schema';
import { deleteSimsPack, updateSimsPack } from '@/services/pack-sync.service';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  id: z.coerce.number().int().positive(),
});

const updatePackSchema = z.object({
  packCode: z.string().trim().min(1).optional(),
  name: z.string().trim().min(1).optional(),
  packType: z.enum(simsPackTypeEnum.enumValues).optional(),
  releaseDate: z.string().trim().nullable().optional(),
  steamAppId: z.coerce.number().int().positive().nullable().optional(),
  headerImage: z.string().trim().nullable().optional(),
  customStoreUrl: z.string().trim().nullable().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const input = await parseJson(request, updatePackSchema);
    const result = await updateSimsPack(params.id, input);
    return ok(result);
  } catch (error) {
    return fail(error);
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const result = await deleteSimsPack(params.id);
    return ok(result);
  } catch (error) {
    return fail(error);
  }
}
