// Cross-pack consistency check for approved translations: the same English text (normalised in SQL by the
// service) approved with 2+ different Vietnamese texts. The idea mirrors Weblate's "Inconsistent" check;
// this is an independent implementation. The "reused" check below is its reverse.

import { stripProtectedSyntax } from '@/domain/text/protected-syntax';

export const APPROVED_CONSISTENCY_MAX_GROUPS = 200;
export const APPROVED_CONSISTENCY_MAX_IDS = 50;
export const APPROVED_REUSED_MIN_WORDS = 3;

export type ApprovedConsistencyCheck = 'inconsistent' | 'reused';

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
  /** Reused check only: the text without case and spacing differences, which identifies the variant in a dismissal. */
  normalizedText?: string;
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

// Stored strings also hold line breaks as the two characters backslash and n.
const spaceLineBreaks = (text: string) => text.replace(/\\r\\n|\\n|\\r/g, ' ');
const normalizeSource = (text: string) => spaceLineBreaks(text).replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * The reverse check: one approved Vietnamese text used for 2+ different English sources. It reuses the group shape with
 * the two languages swapped: `key` and `englishText` hold the Vietnamese text, `variants[].vietnameseText` the English
 * sources. Sources that differ only in case or spacing are one variant, and a target under 3 words never forms a group,
 * because a short label may rightly serve several sources.
 */
export function buildApprovedReusedGroups(
  rows: ApprovedConsistencyVariantRow[],
  maxGroups: number = APPROVED_CONSISTENCY_MAX_GROUPS
): ApprovedConsistencyGroup[] {
  const spellings = new Map<string, string>();
  const merged = rows
    .filter((row) => spaceLineBreaks(stripProtectedSyntax(row.key)).split(/\s+/).filter(Boolean).length >= APPROVED_REUSED_MIN_WORDS)
    // Sorted, so the spelling that stands for a source does not depend on row order.
    .sort((a, b) => Number(a.vietnameseText > b.vietnameseText) - Number(a.vietnameseText < b.vietnameseText))
    .map((row) => {
      const source = JSON.stringify([row.key, normalizeSource(row.vietnameseText)]);
      if (!spellings.has(source)) spellings.set(source, row.vietnameseText);
      return { ...row, vietnameseText: spellings.get(source)! };
    });
  return buildApprovedConsistencyGroups(merged, maxGroups).map((group) => ({
    ...group,
    variants: group.variants.map((variant) => ({ ...variant, normalizedText: normalizeSource(variant.vietnameseText) })),
  }));
}

/** Identity of a group's current set of distinct Vietnamese variants; order and counts do not matter. */
export function approvedConsistencyFingerprint(group: ApprovedConsistencyGroup): string {
  return JSON.stringify(group.variants.map((variant) => variant.normalizedText ?? variant.vietnameseText).sort());
}

export const APPROVED_CONSISTENCY_MAX_DISMISSALS = 5000;
export const APPROVED_CONSISTENCY_DISMISSAL_ID_PATTERN = /^[0-9a-f]{14}:[0-9a-f]{14}$/;

// cyrb53 by bryc (public domain): deterministic 53-bit string hash, same result in the browser and Node.
function cyrb53Hex(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

/** Fixed-length dismissal id: hash of the group key plus hash of its variant fingerprint. */
export function approvedConsistencyDismissalId(group: ApprovedConsistencyGroup): string {
  return `${cyrb53Hex(group.key)}:${cyrb53Hex(approvedConsistencyFingerprint(group))}`;
}

/** Keeps only well-formed ids from untrusted stored data (e.g. the old map format yields none), newest last, capped. */
export function parseDismissalIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((id): id is string => typeof id === 'string' && APPROVED_CONSISTENCY_DISMISSAL_ID_PATTERN.test(id))
    .slice(-APPROVED_CONSISTENCY_MAX_DISMISSALS);
}

/** Adds an id as the newest entry and drops the oldest beyond the cap. */
export function appendDismissalId(ids: string[], id: string): string[] {
  return [...ids.filter((existing) => existing !== id), id].slice(-APPROVED_CONSISTENCY_MAX_DISMISSALS);
}

/**
 * Lists with the stored dismissals. A rejected list (HTTP 400) would lock the panel, so the dismissals are
 * reset once through `onReset` and the listing is fetched again without them. Other errors propagate.
 */
export async function listWithDismissalReset<T>(
  dismissals: string[],
  fetchListing: (dismissals: string[]) => Promise<T>,
  onReset: () => void
): Promise<T> {
  try {
    return await fetchListing(dismissals);
  } catch (error) {
    if (dismissals.length === 0 || (error as { status?: number }).status !== 400) throw error;
    onReset();
    return fetchListing([]);
  }
}

/** Splits groups by a reviewer's dismissal ids; a changed variant set gives a new id and shows the group again. */
export function partitionDismissedGroups(
  groups: ApprovedConsistencyGroup[],
  dismissedIds: ReadonlySet<string> | string[]
): { visible: ApprovedConsistencyGroup[]; dismissed: ApprovedConsistencyGroup[] } {
  const ids = new Set(dismissedIds);
  const result = { visible: [] as ApprovedConsistencyGroup[], dismissed: [] as ApprovedConsistencyGroup[] };
  for (const group of groups) {
    result[ids.has(approvedConsistencyDismissalId(group)) ? 'dismissed' : 'visible'].push(group);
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
