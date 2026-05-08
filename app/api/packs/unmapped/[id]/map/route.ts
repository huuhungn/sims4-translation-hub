import { z } from 'zod';
import { fail, ok } from '@/lib/api-response';
import { db } from '@/db';
import { eq } from 'drizzle-orm';
import { simsUnmappedDlcs, simsPacks, simsPackTypeEnum, type SimsPackType } from '@/db/schema';
import { NotFoundError } from '@/lib/errors';
import { SIMS_PACK_REGISTRY_BY_CODE } from '@/data/sims-packs.registry';

const mapSchema = z.object({
  packCode: z.string().min(1),
  name: z.string().optional(),
  releaseDate: z.string().optional(),
  packType: z.enum(simsPackTypeEnum.enumValues).optional(),
});

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id: idParam } = await context.params;
    const id = parseInt(idParam, 10);
    if (isNaN(id)) throw new Error('Invalid ID');

    const body = await request.json();
    const { packCode, name, releaseDate, packType } = mapSchema.parse(body);

    // 1. Get the unmapped DLC
    const [dlc] = await db
      .select()
      .from(simsUnmappedDlcs)
      .where(eq(simsUnmappedDlcs.id, id))
      .limit(1);

    if (!dlc) throw new NotFoundError('Unmapped DLC', id);

    // 2. Get the target pack details from registry if available
    const registryEntry = SIMS_PACK_REGISTRY_BY_CODE.get(packCode);
    if (!registryEntry) throw new Error(`Invalid pack code: ${packCode}`);
    const resolvedPackType: SimsPackType = packType ?? registryEntry.packType ?? 'unknown';

    // 3. Upsert into simsPacks
    // We use manual sync source to indicate it was user-mapped
    await db
      .insert(simsPacks)
      .values({
        packCode: packCode,
        name: name || dlc.name,
        slug: registryEntry?.slug || packCode.toLowerCase(),
        packType: resolvedPackType,
        steamAppId: dlc.steamAppId,
        releaseDate: releaseDate || dlc.releaseDate,
        headerImage: dlc.headerImage,
        syncSource: 'manual',
        isActive: true,
      })
      .onConflictDoUpdate({
        target: simsPacks.packCode,
        set: {
          name: name || dlc.name,
          packType: resolvedPackType,
          steamAppId: dlc.steamAppId,
          releaseDate: releaseDate || dlc.releaseDate,
          headerImage: dlc.headerImage,
          syncSource: 'manual',
          updatedAt: new Date(),
        },
      });

    // 4. Remove from unmapped
    await db
      .delete(simsUnmappedDlcs)
      .where(eq(simsUnmappedDlcs.id, id));

    return ok({ success: true, mappedTo: packCode });
  } catch (error) {
    return fail(error);
  }
}
