import { z } from 'zod';
import { isValidExcludePhrases } from './glossary-matching';

export const GLOSSARY_STATUSES = ['accepted', 'excluded'] as const;
export type GlossaryStatus = (typeof GLOSSARY_STATUSES)[number];

export const glossaryStatusSchema = z.enum(GLOSSARY_STATUSES);

/** Matching-rule fields shared by the glossary create and update request bodies. */
export const glossaryMatchingFieldsSchema = {
  acceptVariants: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
  sourceVariants: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
  excludePattern: z
    .string()
    .trim()
    .max(200)
    .refine(isValidExcludePhrases, 'excludePattern must be up to 20 phrases (max 60 characters each) separated by |')
    .nullable()
    .optional(),
  caseSensitive: z.boolean().optional(),
  ambiguous: z.boolean().optional(),
};

export function normalizeGlossaryTermKey(englishTerm: string): string {
  return englishTerm.trim().toLowerCase();
}

/**
 * Per project: normalized English terms that have glossary rows but none of them accepted.
 * Excluded terms stay in the table as a record and must not be enforced anywhere.
 */
export function getExcludedTermsByProject(
  rows: ReadonlyArray<{ projectId: string; englishTerm: string; status: GlossaryStatus }>
): Map<string, Set<string>> {
  const byProject = new Map<string, { accepted: Set<string>; excluded: Set<string> }>();
  for (const row of rows) {
    const entry = byProject.get(row.projectId) ?? { accepted: new Set<string>(), excluded: new Set<string>() };
    entry[row.status === 'excluded' ? 'excluded' : 'accepted'].add(normalizeGlossaryTermKey(row.englishTerm));
    byProject.set(row.projectId, entry);
  }

  const result = new Map<string, Set<string>>();
  for (const [projectId, { accepted, excluded }] of byProject) {
    const terms = new Set([...excluded].filter((term) => !accepted.has(term)));
    if (terms.size > 0) result.set(projectId, terms);
  }
  return result;
}

/** The reason only describes an exclusion: accepting clears it, an omitted reason keeps the stored one. */
export function resolveExcludedReason(
  nextStatus: GlossaryStatus,
  requested: string | null | undefined,
  existing: string | null
): string | null {
  if (nextStatus === 'accepted') return null;
  if (requested === undefined) return existing;
  return requested?.trim() || null;
}
