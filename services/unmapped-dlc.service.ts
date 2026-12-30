import { desc, eq, sql } from 'drizzle-orm';
import { SIMS_PACK_REGISTRY_BY_CODE } from '@/data/sims-packs.registry';
import { db } from '@/db';
import { simsPacks, simsUnmappedDlcs, type SimsPackType } from '@/db/schema';
import { NotFoundError, ValidationError } from '@/lib/errors';

export type MapUnmappedDlcInput = {
  packCode: string;
  name?: string;
  releaseDate?: string;
  packType?: SimsPackType;
};

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export async function listUnmappedDlcs() {
  const rows = await db
    .select()
    .from(simsUnmappedDlcs)
    .orderBy(desc(simsUnmappedDlcs.releaseDate), desc(simsUnmappedDlcs.lastSeenAt));
  return rows;
}

export async function deleteUnmappedDlc(id: number): Promise<{ deletedId: number }> {
  const [deleted] = await db
    .delete(simsUnmappedDlcs)
    .where(eq(simsUnmappedDlcs.id, id))
    .returning();

  if (!deleted) throw new NotFoundError('Unmapped DLC', id);

  return { deletedId: deleted.id };
}

/** Turns an unmapped DLC into a pack that the sync treats as manual. */
export async function mapUnmappedDlc(
  id: number,
  { packCode, name, releaseDate, packType }: MapUnmappedDlcInput
): Promise<{ success: true; mappedTo: string }> {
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

  return { success: true, mappedTo: packCode };
}
