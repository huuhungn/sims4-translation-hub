/**
 * ILIKE pattern that finds the typed text itself: `%`, `_` and `\` are ordinary characters, and the text is NFC like the
 * stored Vietnamese text (a name pasted from a Mac or a PDF is often NFD and matched nothing).
 */
export function containsPattern(text: string): string {
  return `%${text.normalize('NFC').replace(/[\\%_]/g, '\\$&')}%`;
}
