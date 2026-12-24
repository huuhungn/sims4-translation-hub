import { compareProtectedSyntax, extractProtectedSyntax, syntaxKey } from './protected-syntax';

/** The first tag of the English text, in its order, that the draft does not have yet; null when the tags already match. */
export function getNextMissingTag(sourceText: string, draft: string): string | null {
  if (compareProtectedSyntax(sourceText, draft).matches) return null;
  const left = extractProtectedSyntax(draft).map(syntaxKey);
  for (const item of extractProtectedSyntax(sourceText)) {
    const index = left.indexOf(syntaxKey(item));
    if (index >= 0) {
      left.splice(index, 1);
      continue;
    }
    // A pronoun token may be written as a gender branch of the same Sim instead.
    const pronounSlot = /^\{(\d+)\.SimPronoun/i.exec(item.text)?.[1];
    if (pronounSlot && left.some((key) => key.startsWith(`placeholder:{M${pronounSlot}.`))) continue;
    return item.text;
  }
  return null;
}
