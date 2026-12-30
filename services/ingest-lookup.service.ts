import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/db';
import { translationSuggestions, translations } from '@/db/schema';
import { ValidationError } from '@/lib/errors';
import { DEFAULT_PACK_TAG, normalizePackTag } from '@/lib/sims-reference';
import { resolveDefaultWorkspaceAssignment } from '@/services/translation.service';

/** Candidate counts of the default workspace, keyed by `instanceId|pack`. */
export async function countIngestCandidates(
  input: Array<{ instanceId: string; dlcTag?: string }>
): Promise<Record<string, number>> {
  const items = input
    .map((item) => ({
      instanceId: item.instanceId.trim(),
      dlcTag: normalizePackTag(item.dlcTag) || DEFAULT_PACK_TAG,
    }))
    .filter((item) => item.instanceId.length > 0);
  if (items.length === 0) {
    throw new ValidationError('No valid lookup items were provided.');
  }

  const assignment = await resolveDefaultWorkspaceAssignment();
  const instanceIds = [...new Set(items.map((item) => item.instanceId))];
  const dlcTags = [...new Set(items.map((item) => item.dlcTag))];
  const rows = await db
    .select({
      instanceId: translations.instanceId,
      dlcTag: translations.dlcTag,
      candidateCount: sql<number>`count(${translationSuggestions.id})`,
    })
    .from(translations)
    .leftJoin(
      translationSuggestions,
      eq(translationSuggestions.translationId, translations.id)
    )
    .where(
      and(
        eq(translations.fileId, assignment.fileId),
        inArray(translations.instanceId, instanceIds),
        inArray(translations.dlcTag, dlcTags)
      )
    )
    .groupBy(translations.instanceId, translations.dlcTag);

  const candidateCounts: Record<string, number> = {};
  for (const row of rows) {
    candidateCounts[`${row.instanceId}|${row.dlcTag}`] = Number.isFinite(row.candidateCount)
      ? row.candidateCount
      : 0;
  }

  return candidateCounts;
}
