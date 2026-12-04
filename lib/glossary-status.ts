import { z } from 'zod';

export const GLOSSARY_STATUSES = ['accepted', 'excluded'] as const;
export type GlossaryStatus = (typeof GLOSSARY_STATUSES)[number];

export const glossaryStatusSchema = z.enum(GLOSSARY_STATUSES);

/**
 * Lower-cased English terms that have glossary rows but none of them accepted.
 * Excluded terms stay in the table as a record and must not be enforced anywhere.
 */
export function getFullyExcludedTerms(
  rows: ReadonlyArray<{ englishTerm: string; status: GlossaryStatus }>
): Set<string> {
  const accepted = new Set<string>();
  const excluded = new Set<string>();
  for (const row of rows) {
    (row.status === 'excluded' ? excluded : accepted).add(row.englishTerm.toLowerCase());
  }
  return new Set([...excluded].filter((term) => !accepted.has(term)));
}
