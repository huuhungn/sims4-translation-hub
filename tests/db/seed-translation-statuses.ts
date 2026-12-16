// Protection-matrix seeds: one project, one file and one translation per status. The protected columns get fixed
// values, so "kept byte for byte" is a real comparison and not two `now()` calls that happen to match.
import type { TranslationStatus } from '@/types';
import { seedProject, seedProjectFile, seedTranslations } from './seed';

export const SEEDED_STATUSES = ['pending', 'ai_translated', 'approved', 'human_edited'] as const satisfies readonly TranslationStatus[];
export const PROTECTED_STATUSES: readonly TranslationStatus[] = ['approved', 'human_edited'];
export const SEED_EDITED_BY = 'seed-editor';
export const SEED_EDITED_AT = new Date('2026-01-02T03:04:05.000Z');

export async function seedTranslationStatuses(statuses: readonly TranslationStatus[] = SEEDED_STATUSES) {
  const project = await seedProject();
  const file = await seedProjectFile(project.id);
  const rows = await seedTranslations(
    statuses.map((status) => ({
      projectId: project.id,
      fileId: file.id,
      dlcTag: 'BASE_GAME',
      sourceScopeKind: 'pack' as const,
      status,
      vietnameseText: `Bản dịch ${status}`,
      candidates: [`Ứng viên A ${status}`, `Ứng viên B ${status}`],
      lastEditedBy: SEED_EDITED_BY,
      lastEditedAt: SEED_EDITED_AT,
    })),
  );
  return { project, file, rows };
}
