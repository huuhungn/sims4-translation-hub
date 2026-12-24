import { escapeRegExp } from './glossary-matching';

/** The text cut at each place that matches the search, ignoring case and the way accents are encoded. */
export function splitSearchHits(text: string, search: string): Array<{ text: string; hit: boolean }> {
  const needle = search.trim().normalize('NFC');
  if (!needle) return [{ text, hit: false }];
  // The captured hits stand at the odd places.
  return text
    .normalize('NFC')
    .split(new RegExp(`(${escapeRegExp(needle)})`, 'iu'))
    .map((part, index) => ({ text: part, hit: index % 2 === 1 }))
    .filter((part) => part.text !== '');
}
