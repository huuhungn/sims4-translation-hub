import { z } from 'zod';
import { fail, ok } from '@/lib/api-response';
import { db } from '@/db';
import { eq, sql } from 'drizzle-orm';
import { simsUnmappedDlcs, simsPacks, simsPackTypeEnum, type SimsPackType } from '@/db/schema';
import { NotFoundError, ValidationError } from '@/lib/errors';
import { SIMS_PACK_REGISTRY_BY_CODE } from '@/data/sims-packs.registry';

const mapSchema = z.object({
  packCode: z.string().trim().min(1),
  name: z.string().trim().optional(),
  releaseDate: z.string().trim().optional(),
  packType: z.enum(simsPackTypeEnum.enumValues).optional(),
});

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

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
    if (!registryEntry && !packType) {
      throw new ValidationError(`Pack code ${packCode} is not in the registry yet. Choose a pack type to create a manual mapping.`);
    }
    const resolvedName = name || registryEntry?.name || dlc.name;
    const resolvedPackType: SimsPackType = packType ?? registryEntry?.packType ?? 'unknown';
    const resolvedSlug = registryEntry?.slug || slugify(`${packCode}-${resolvedName}`);
    const now = new Date();

    // 3. Upsert into simsPacks
    // We use manual sync source to indicate it was user-mapped
    await db
      .insert(simsPacks)
      .values({
        packCode: packCode,
        name: resolvedName,
        slug: resolvedSlug,
        packType: resolvedPackType,
        steamAppId: dlc.steamAppId,
        releaseDate: releaseDate || dlc.releaseDate,
        headerImage: dlc.headerImage,
        syncSource: 'manual',
        isActive: true,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: simsPacks.packCode,
        set: {
          name: sql`case when ${simsPacks.syncSource} = 'manual' then ${simsPacks.name} else ${resolvedName} end`,
          slug: sql`case when ${simsPacks.syncSource} = 'manual' then ${simsPacks.slug} else ${resolvedSlug} end`,
          packType: resolvedPackType,
          steamAppId: sql`case when ${simsPacks.syncSource} = 'manual' then coalesce(${simsPacks.steamAppId}, ${dlc.steamAppId}) else ${dlc.steamAppId} end`,
          releaseDate: sql`case when ${simsPacks.syncSource} = 'manual' then coalesce(${simsPacks.releaseDate}, ${releaseDate || dlc.releaseDate}) else ${releaseDate || dlc.releaseDate} end`,
          headerImage: sql`case when ${simsPacks.syncSource} = 'manual' then coalesce(${simsPacks.headerImage}, ${dlc.headerImage}) else ${dlc.headerImage} end`,
          syncSource: 'manual',
          updatedAt: now,
        },
      });

    // 4. Remove from unmapped
    await db
      .delete(simsUnmappedDlcs)
      .where(eq(simsUnmappedDlcs.steamAppId, dlc.steamAppId));

    return ok({ success: true, mappedTo: packCode });
  } catch (error) {
    return fail(error);
  }
}
