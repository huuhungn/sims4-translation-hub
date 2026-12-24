/**
 * ILIKE pattern that finds the typed text itself: `%`, `_` and `\` are ordinary characters, and the text is NFC like the
 * stored Vietnamese text (a name pasted from a Mac or a PDF is often NFD and matched nothing).
 */
export function containsPattern(text: string): string {
  return `%${text.normalize('NFC').replace(/[\\%_]/g, '\\$&')}%`;
}

/** pg_trgm needs 3 characters: a shorter search that matches little reads the whole dictionary (3.4 million rows). */
export const MIN_DICTIONARY_QUERY_LENGTH = 3;

/** True for a typed text of 1-2 characters. No text at all is not "too short": that lists everything. */
export function isTooShortToSearch(text: string | undefined): boolean {
  const length = [...(text ?? '').trim().normalize('NFC')].length;
  return length > 0 && length < MIN_DICTIONARY_QUERY_LENGTH;
}
