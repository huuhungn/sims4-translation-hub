// Hides placeholders and tags behind numbered markers around a translation LLM call and puts them back afterwards.
// The approach follows `Pretranslation.pattern` of Pontoon (https://github.com/mozilla/pontoon, BSD-3-Clause),
// source file pontoon/pretranslation/pretranslate.py; unlike it, a damaged marker is reported instead of kept.
import {
  extractProtectedSyntax,
  hasGenderBranch,
  SIM_PRONOUN_TOKEN_PATTERN,
  TAG_NAME_PATTERN,
  VOID_TAGS,
  withoutEnglishOnlyModifiers,
} from './protected-syntax';
import { decodeSimsText } from './textUtils';

export interface MaskedSource {
  /** The decoded source with ⟦1⟧, ⟦2⟧… in place of `items`. */
  text: string;
  items: string[];
}

const MARKER_PATTERN = /⟦(\d+)⟧/g;
export const MARKER_BRACKET_PATTERN = /[⟦⟧]/;

/** Null when there is nothing to mask, or when the source itself uses the marker brackets. */
export function maskProtectedSyntax(sourceText: string): MaskedSource | null {
  // A translation leaves the English-only modifiers out, so they must not come back with the item.
  const encoded = withoutEnglishOnlyModifiers(sourceText);
  const source = decodeSimsText(encoded);
  if (MARKER_BRACKET_PATTERN.test(source)) return null;

  const items: string[] = [];
  let text = '';
  let end = 0;
  for (const item of extractProtectedSyntax(encoded)) {
    // § literals keep today's repair, the words inside a branch ({M0.he}{F0.she}) have to be translated, and a
    // {0.SimPronoun…} token may be left out or replaced by such a branch.
    if (item.kind === 'sims_literal' || hasGenderBranch(item.text) || SIM_PRONOUN_TOKEN_PATTERN.test(item.text)) continue;
    items.push(item.text);
    text += `${source.slice(end, item.index)}⟦${items.length}⟧`;
    end = item.index + item.text.length;
  }
  return items.length > 0 ? { text: text + source.slice(end), items } : null;
}

/** Null when a marker is missing, repeated or altered. */
export function unmaskProtectedSyntax(masked: MaskedSource, output: string): string | null {
  const seen = [...output.matchAll(MARKER_PATTERN)].map((match) => match[1]);
  const intact = seen.length === masked.items.length && masked.items.every((_, index) => seen.includes(String(index + 1)));
  if (!intact || MARKER_BRACKET_PATTERN.test(output.replace(MARKER_PATTERN, ''))) return null;
  return replaceMarkers(masked, output);
}

/** For text about the translation (the model's reasoning), where any number of markers is fine but none may stay. */
export function replaceMarkers(masked: MaskedSource, text: string): string {
  return text.replace(MARKER_PATTERN, (_, number) => masked.items[Number(number) - 1] ?? '').replace(/[⟦⟧]/g, '');
}

function describeItem(item: string): string {
  const tag = TAG_NAME_PATTERN.exec(item);
  if (!tag) return 'placeholder';
  const name = tag[2].toLowerCase();
  if (tag[1]) return `closing ${name} tag`;
  return VOID_TAGS.has(name) || item.endsWith('/>') ? `${name} tag` : `opening ${name} tag`;
}

export function formatMarkerRules(masked: MaskedSource): string {
  return [
    `Markers: ${masked.items.map((item, index) => `⟦${index + 1}⟧ = ${describeItem(item)}`).join('; ')}`,
    'Each marker stands for a game placeholder (such as a Sim name) or a formatting tag. Copy every marker exactly once and unchanged, at the place where it belongs in the Vietnamese sentence. Never translate, renumber, repeat or leave out a marker.',
  ].join('\n');
}
