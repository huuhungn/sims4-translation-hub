import { compareProtectedSyntax, extractProtectedSyntax, syntaxKey, withoutEnglishOnlyModifiers } from './protected-syntax';

/** The first tag of the English text, in its order, that the draft does not have yet; null when none is missing. */
export function getNextMissingTag(sourceText: string, draft: string): string | null {
  if (compareProtectedSyntax(sourceText, draft).missing.length === 0) return null;
  const left = extractProtectedSyntax(draft).map(syntaxKey);
  const missing: string[] = [];
  for (const item of extractProtectedSyntax(sourceText)) {
    const index = left.indexOf(syntaxKey(item));
    if (index >= 0) {
      left.splice(index, 1);
      continue;
    }
    // A pronoun token may be written as a gender branch of the same Sim instead.
    const pronounSlot = /^\{(\d+)\.SimPronoun/i.exec(item.text)?.[1];
    if (pronounSlot && left.some((key) => key.startsWith(`placeholder:{M${pronounSlot}.`))) continue;
    missing.push(withoutEnglishOnlyModifiers(item.text));
  }
  // A verb form ({S0.is}{P0.are}) may be left out in Vietnamese, so number branches come after the tags that must be there.
  return missing.find((text) => !/^\{[SP]\d*\./i.test(text)) ?? missing[0] ?? null;
}
