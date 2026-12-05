// Cross-pack consistency check for approved translations: the same English text (normalised in SQL by the
// service) approved with 2+ different Vietnamese texts. The idea mirrors Weblate's "Inconsistent" check;
// this is an independent implementation.

export const APPROVED_CONSISTENCY_MAX_GROUPS = 200;
export const APPROVED_CONSISTENCY_MAX_IDS = 50;

/** One (normalised English key, Vietnamese text) bucket as returned by the grouping query. */
export type ApprovedConsistencyVariantRow = {
  key: string;
  englishText: string;
  vietnameseText: string;
  translationIds: number[];
  packs: string[];
};

export type ApprovedConsistencyVariant = {
  vietnameseText: string;
  count: number;
  translationIds: number[];
  packs: string[];
};

export type ApprovedConsistencyGroup = {
  key: string;
  englishText: string;
  totalCount: number;
  variants: ApprovedConsistencyVariant[];
};

/** Keeps only keys with 2+ distinct Vietnamese texts, biggest groups first, capped. */
export function buildApprovedConsistencyGroups(
  rows: ApprovedConsistencyVariantRow[],
  maxGroups: number = APPROVED_CONSISTENCY_MAX_GROUPS
): ApprovedConsistencyGroup[] {
  const byKey = new Map<string, ApprovedConsistencyGroup>();

  for (const row of rows) {
    let group = byKey.get(row.key);
    if (!group) {
      group = { key: row.key, englishText: row.englishText, totalCount: 0, variants: [] };
      byKey.set(row.key, group);
    }
    const existing = group.variants.find((variant) => variant.vietnameseText === row.vietnameseText);
    if (existing) {
      existing.count += row.translationIds.length;
      existing.translationIds.push(...row.translationIds);
      existing.packs = [...new Set([...existing.packs, ...row.packs])];
    } else {
      group.variants.push({
        vietnameseText: row.vietnameseText,
        count: row.translationIds.length,
        translationIds: [...row.translationIds],
        packs: [...new Set(row.packs)],
      });
    }
    group.totalCount += row.translationIds.length;
  }

  return [...byKey.values()]
    .filter((group) => group.variants.length > 1)
    .map((group) => ({
      ...group,
      variants: group.variants
        .map((variant) => ({
          ...variant,
          translationIds: variant.translationIds.slice(0, APPROVED_CONSISTENCY_MAX_IDS),
          packs: [...variant.packs].sort(),
        }))
        .sort((a, b) => b.count - a.count || a.vietnameseText.localeCompare(b.vietnameseText)),
    }))
    .sort((a, b) => b.totalCount - a.totalCount || a.key.localeCompare(b.key))
    .slice(0, maxGroups);
}

/** Identity of a group's current set of distinct Vietnamese variants; order and counts do not matter. */
export function approvedConsistencyFingerprint(group: ApprovedConsistencyGroup): string {
  return JSON.stringify(group.variants.map((variant) => variant.vietnameseText).sort());
}

/** Splits groups by a reviewer's dismissals (key -> fingerprint); a changed variant set shows the group again. */
export function partitionDismissedGroups(
  groups: ApprovedConsistencyGroup[],
  dismissed: Record<string, string>
): { visible: ApprovedConsistencyGroup[]; dismissed: ApprovedConsistencyGroup[] } {
  const result = { visible: [] as ApprovedConsistencyGroup[], dismissed: [] as ApprovedConsistencyGroup[] };
  for (const group of groups) {
    const isDismissed = Object.hasOwn(dismissed, group.key) && dismissed[group.key] === approvedConsistencyFingerprint(group);
    result[isDismissed ? 'dismissed' : 'visible'].push(group);
  }
  return result;
}

/** Which rows of a group must change to adopt `chosenText`; null when it is not a current variant. */
export function planApprovedConsistencyUpdate(
  rows: Array<{ id: number; vietnameseText: string }>,
  chosenText: string
): { idsToChange: number[] } | null {
  if (!rows.some((row) => row.vietnameseText === chosenText)) return null;
  return { idsToChange: rows.filter((row) => row.vietnameseText !== chosenText).map((row) => row.id) };
}
