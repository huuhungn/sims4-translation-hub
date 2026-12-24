import { extractProtectedSyntax } from './protected-syntax';

// The words inside a gender branch are translated, so {M0.him} and {M0.anh} are the same tag.
const tagKey = (text: string) =>
  text
    .toLowerCase()
    .replace('|xxupper}', '}')
    .replace(/^\{([mf]\d*)\.[^]*$/, '$1');

/** The first tag of the English text, in its order, that the draft does not have yet. */
export function getNextMissingTag(sourceText: string, draft: string): string | null {
  const left = extractProtectedSyntax(draft).map((item) => tagKey(item.text));
  for (const { text } of extractProtectedSyntax(sourceText)) {
    const index = left.indexOf(tagKey(text));
    if (index >= 0) {
      left.splice(index, 1);
      continue;
    }
    // A pronoun token may be written as a gender branch of the same Sim instead.
    const pronounSlot = /^\{(\d+)\.SimPronoun/i.exec(text)?.[1];
    if (pronounSlot && left.includes(`m${pronounSlot}`)) continue;
    return text;
  }
  return null;
}
