// Dictionary ingest seeds (W2-05a; shared with W5-09): one English lot51 source and one vanilla-project translation per
// spec. Texts are unique per (pack, status); BASE_GAME texts carry no pack name, so the W2-05a seeds stay as they were.
// Instance ids count up from 0x000000000000A050 in spec order.
import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { db } from '@/db';
import { lot51StringSources, projectFiles } from '@/db/schema';
import { ensureDefaultWorkspaceAssignment } from '@/services/project.service';
import { TRANSLATION_STATUSES, type TranslationStatus } from '@/types';
import { seedTranslations } from './seed';
import { SEED_EDITED_AT, SEED_EDITED_BY } from './seed-translation-statuses';

export interface IngestSeedSpec {
  pack: string;
  status: TranslationStatus;
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const seedTag = (status: TranslationStatus, pack: string) => (pack === 'BASE_GAME' ? status : `${pack} ${status}`);
export const englishText = (status: TranslationStatus, pack = 'BASE_GAME') => `English source ${seedTag(status, pack)}`;

export async function seedIngestRows(
  specs: readonly IngestSeedSpec[] = TRANSLATION_STATUSES.map((status) => ({ pack: 'BASE_GAME', status })),
) {
  const sources = await db
    .insert(lot51StringSources)
    .values(
      specs.map(({ pack, status }, index) => {
        const short = (0xa050 + index).toString(16).toUpperCase().padStart(16, '0');
        return {
          instanceId: `0x${short}`,
          instanceIdShort: short,
          value: englishText(status, pack),
          pack,
          lang: 'English',
          contentHash: sha256(englishText(status, pack)),
          sourceHash: `seed-${seedTag(status, pack)}`,
        };
      }),
    )
    .returning();
  // Creates the vanilla project and one pack file per seeded pack, as the ingest itself would.
  const assignment = await ensureDefaultWorkspaceAssignment();
  const files = await db
    .select({ id: projectFiles.id, pack: projectFiles.sourceScopeKey })
    .from(projectFiles)
    .where(and(eq(projectFiles.projectId, assignment.projectId), eq(projectFiles.sourceScopeKind, 'pack')));
  const fileByPack = new Map(files.map((file) => [file.pack, file.id]));
  const rows = await seedTranslations(
    specs.map(({ pack, status }, index) => {
      const source = sources[index];
      const fileId = fileByPack.get(pack);
      if (!fileId) throw new Error(`no vanilla pack file for ${pack}`);
      return {
        projectId: assignment.projectId,
        fileId,
        sourceId: source.id,
        instanceId: source.instanceId,
        entryKey: source.instanceId,
        entryPack: pack,
        stringKey: source.instanceId,
        targetLocale: 'Vietnamese',
        dlcTag: pack,
        sourceScopeKind: 'pack' as const,
        sourceScopeKey: pack,
        englishText: source.value,
        sourceContentHashAtLastEdit: source.contentHash,
        sourceTextAtLastReview: source.value,
        status,
        vietnameseText: `Bản dịch ${seedTag(status, pack)}`,
        lastEditedBy: SEED_EDITED_BY,
        lastEditedAt: SEED_EDITED_AT,
        updatedAt: SEED_EDITED_AT,
      };
    }),
  );
  return { assignment, fileByPack, sources, rows };
}
