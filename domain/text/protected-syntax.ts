import { decodeSimsText } from './textUtils';

export type ProtectedSyntaxKind = 'tag' | 'placeholder' | 'token' | 'sims_literal';

export interface ProtectedSyntaxItem {
  kind: ProtectedSyntaxKind;
  text: string;
  index: number;
}

export interface ProtectedSyntaxComparison {
  matches: boolean;
  source: string[];
  candidate: string[];
  missing: string[];
  unexpected: string[];
  sourceLineBreaks: number;
  candidateLineBreaks: number;
  lineBreaks: {
    source: string[];
    candidate: string[];
  };
  tags: {
    source: string[];
    candidate: string[];
  };
  tokens: {
    source: string[];
    candidate: string[];
  };
  simsLiterals: {
    source: string[];
    candidate: string[];
  };
}

export interface ProtectedSyntaxRepairResult {
  text: string;
  changed: boolean;
  comparison: ProtectedSyntaxComparison;
}

// [PH], [simFirstName]: a bracket is a token only without spaces; [Insert a joke here] is prose players read.
// "[Redacted]" is a word players read, blacked out as a joke, so it is translated; every other space-free bracket is a token.
const PROTECTED_SYNTAX_PATTERN =
  /<\/?[a-zA-Z][^<>]*>|\{[^{}]+\}|%%|%\w+|\[(?!(?:REDACTED|[Rr]edacted)\])[^\[\]\s]+\]|§(?:[0-9][0-9,.]*|[A-Za-z!?\-+*_#])?/g;

const LINE_BREAK_UNIT_PATTERN = /\\r\\n|\\n|\\r|\r\n|\n|\r/g;
const LINE_BREAK_GROUP_PATTERN = /(?:(?:\\r\\n|\\n|\\r|\r\n|\n|\r))+/g;

interface LineBreakGroup {
  text: string;
  index: number;
  end: number;
}

const NESTED_SIM_BRANCH_PATTERN = /\{[A-Z]\d+\.\{[^{}]+\}\}/g;

function isInsideRange(index: number, ranges: Array<{ index: number; end: number }>): boolean {
  return ranges.some((range) => index >= range.index && index < range.end);
}

function normalizeTag(value: string): string {
  return value.toLowerCase();
}

function classifyProtectedSyntax(value: string): ProtectedSyntaxKind {
  if (value.startsWith('<')) return 'tag';
  if (value.startsWith('{')) return 'placeholder';
  if (value.startsWith('§')) return 'sims_literal';
  return 'token';
}

// The game shows the words inside a branch it picks by gender ({M0.he}{F0.she}{N0.they}), number ({S0.is}{P0.are})
// or setting ({T0.Mess Around}{DAE0.WooHoo}), with or without a slot ({S.Taco}{P.Tacos}), and official translations
// localize them ({M0.Er}{F0.Sie}), so only the branch letters, slot and any protected syntax inside have to match.
const GENDER_BRANCH_PATTERN = /^\{([A-Za-z]+)(\d*)\.([^{}]*)\}$/;
// Authors also write the single branch letters in lowercase ({m0.he}{f0.she}), which means the same branch.
const LOWERCASE_BRANCH_LETTERS = /^[MFNUSP]$/;
// {P0.ObjectName} is a number form of a token, not a branch with words, so its inner name must stay as is.
const BRANCH_TOKEN_FIELD_PATTERN = /^(?:Object(?:Catalog)?(?:Name|Description)|Sim(?:First|Last|Full)?Name|String|Number|Money|UnitName)(?:\|\w+)?$/;
const GENDER_BRANCH_LETTERS = new Set(['M', 'F', 'N', 'U']);
export const SIM_PRONOUN_TOKEN_PATTERN = /^\{(\d+)\.SimPronoun\w*(?:\|\w+)?\}$/;
const BRANCH_INNER_SYNTAX_PATTERN = new RegExp(`${LINE_BREAK_UNIT_PATTERN.source}|${PROTECTED_SYNTAX_PATTERN.source}`, 'g');

function matchBranch(item: ProtectedSyntaxItem): { letters: string; slot: string; inner: string } | null {
  const match = item.kind === 'placeholder' ? GENDER_BRANCH_PATTERN.exec(item.text) : null;
  if (!match) return null;
  const letters = match[1].toUpperCase();
  if (letters !== match[1] && !LOWERCASE_BRANCH_LETTERS.test(letters)) return null;
  // Only a numbered non-gender form ({P0.ObjectName}, {S3.ObjectName}) is a token; {M0.Money} or {S.String} is a branch.
  if (match[2] !== '' && !GENDER_BRANCH_LETTERS.has(letters) && BRANCH_TOKEN_FIELD_PATTERN.test(match[3])) return null;
  return { letters, slot: match[2], inner: match[3] };
}

export function hasGenderBranch(value: string): boolean {
  return extractProtectedSyntax(value).some((item) => matchBranch(item) !== null);
}

function sequence(values: ProtectedSyntaxItem[]): string[] {
  return values.map((item) => `${item.kind}:${item.kind === 'tag' ? normalizeTag(item.text) : item.text}`);
}

// EA marks a sentence-start pronoun with the |xxUpper modifier ({0.SimPronounSubjective|xxUpper}); capitalising a
// placeholder keeps its meaning, so a placeholder with or without the modifier is the same one.
const XX_UPPER_MODIFIER_PATTERN = /\|xxupper(?=\})/gi;

// Modifiers with English grammar only: |enAn prints "a"/"an" before the name, |enHouseholdNamePlural adds "s" to it.
// The game prints both in any language ("a Katrina", "Katrinas"), so a translation leaves them out.
const ENGLISH_ONLY_MODIFIER_PATTERN = /\|(?:enAn|enHouseholdNamePlural)(?=[|}])/gi;

export function withoutEnglishOnlyModifiers(value: string): string {
  return value.replace(ENGLISH_ONLY_MODIFIER_PATTERN, '');
}

function withoutFreeModifiers(value: string): string {
  return withoutEnglishOnlyModifiers(value).replace(XX_UPPER_MODIFIER_PATTERN, '');
}

/** The same for two items that stand for the same tag, whatever the words inside a branch are. */
export function syntaxKey(item: ProtectedSyntaxItem): string {
  const branch = matchBranch(item);
  if (!branch) return withoutFreeModifiers(sequence([item])[0]);
  const inner = [...branch.inner.matchAll(BRANCH_INNER_SYNTAX_PATTERN)].map((match) => match[0]);
  return `placeholder:{${branch.letters}${branch.slot}.*${withoutFreeModifiers(inner.join(''))}}`;
}

function diffSequence(left: string[], right: string[]): string[] {
  const remaining = [...right];
  const missing: string[] = [];

  for (const value of left) {
    const index = remaining.indexOf(value);
    if (index >= 0) {
      remaining.splice(index, 1);
    } else {
      missing.push(value);
    }
  }

  return missing;
}

function firstReplace(value: string, search: string, replacement: string): string {
  const index = value.indexOf(search);
  if (index < 0) return value;
  return `${value.slice(0, index)}${replacement}${value.slice(index + search.length)}`;
}

// Editor saves turn real CRLF/CR into LF, so a real break counts as LF; escaped \r\n text stays its own kind.
function extractLineBreakSequence(value: string): string[] {
  return [...decodeSimsText(value).matchAll(LINE_BREAK_UNIT_PATTERN)].map((match) =>
    match[0] === '\r\n' || match[0] === '\r' ? '\n' : match[0]
  );
}

function extractLineBreakGroups(value: string): LineBreakGroup[] {
  return [...decodeSimsText(value).matchAll(LINE_BREAK_GROUP_PATTERN)].map((match) => ({
    text: match[0],
    index: match.index ?? 0,
    end: (match.index ?? 0) + match[0].length,
  }));
}

function sequencesMatch(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

// Finds the candidate item that corresponds to sourceItems[itemIndex] by structural key and occurrence, so a
// translated gender branch still anchors line breaks.
function findCorrespondingItem(
  sourceItems: ProtectedSyntaxItem[],
  itemIndex: number,
  candidateItems: ProtectedSyntaxItem[]
): ProtectedSyntaxItem | null {
  const key = syntaxKey(sourceItems[itemIndex]);
  const occurrence = sourceItems.slice(0, itemIndex + 1).filter((item) => syntaxKey(item) === key).length;
  return candidateItems.filter((item) => syntaxKey(item) === key)[occurrence - 1] ?? null;
}

function normalizeLineBreakGroupsFromSource(sourceText: string, candidateText: string): string {
  const sourceGroups = extractLineBreakGroups(sourceText);
  if (sourceGroups.length === 0) return candidateText;

  const candidateGroups = extractLineBreakGroups(candidateText);
  if (candidateGroups.length === sourceGroups.length) {
    let repaired = candidateText;
    for (let index = candidateGroups.length - 1; index >= 0; index -= 1) {
      const candidateGroup = candidateGroups[index];
      const sourceGroup = sourceGroups[index];
      if (!candidateGroup || !sourceGroup) continue;
      if (candidateGroup.text.replace(/\r\n?/g, '\n') === sourceGroup.text.replace(/\r\n?/g, '\n')) continue;
      repaired = `${repaired.slice(0, candidateGroup.index)}${sourceGroup.text}${repaired.slice(candidateGroup.end)}`;
    }
    return repaired;
  }

  if (candidateGroups.length > 0) return candidateText;

  const sourceDecoded = decodeSimsText(sourceText);
  const sourceItems = extractProtectedSyntax(sourceText);
  const candidateItems = extractProtectedSyntax(candidateText);
  // With an omitted or moved placeholder the occurrence-based anchors are ambiguous, so do not guess where breaks go.
  if (
    candidateItems.length !== sourceItems.length ||
    candidateItems.some((item, index) => syntaxKey(item) !== syntaxKey(sourceItems[index]))
  ) {
    return candidateText;
  }
  const insertions: Array<{ index: number; text: string }> = [];

  for (const group of sourceGroups) {
    const nextItemIndex = sourceItems.findIndex((item) => item.index >= group.end);
    const nextItem = nextItemIndex >= 0 ? sourceItems[nextItemIndex] : null;

    if (nextItem && sourceDecoded.slice(group.end, nextItem.index).trim() === '') {
      const candidateItem = findCorrespondingItem(sourceItems, nextItemIndex, candidateItems);
      if (candidateItem) {
        insertions.push({ index: candidateItem.index, text: group.text });
        continue;
      }
    }

    const previousItemIndex = sourceItems.findLastIndex((item) => item.index + item.text.length <= group.index);
    const previousItem = previousItemIndex >= 0 ? sourceItems[previousItemIndex] : null;
    if (!previousItem) continue;

    const previousEnd = previousItem.index + previousItem.text.length;
    if (sourceDecoded.slice(previousEnd, group.index).trim() !== '') continue;

    const candidateItem = findCorrespondingItem(sourceItems, previousItemIndex, candidateItems);
    if (candidateItem) {
      insertions.push({ index: candidateItem.index + candidateItem.text.length, text: group.text });
    }
  }

  if (insertions.length !== sourceGroups.length) return candidateText;

  return [...insertions]
    .sort((left, right) => right.index - left.index)
    .reduce((repaired, insertion) => {
      let start = insertion.index;
      let end = insertion.index;
      while (start > 0 && /[ \t]/.test(repaired[start - 1] ?? '')) start -= 1;
      while (end < repaired.length && /[ \t]/.test(repaired[end] ?? '')) end += 1;
      return `${repaired.slice(0, start)}${insertion.text}${repaired.slice(end)}`;
    }, candidateText);
}

function makeSimsLiteralFallbacks(value: string): string[] {
  return [
    value.replaceAll('§', '?'),
    value.replaceAll('§', 'S'),
    value.replaceAll('§', '$'),
    value.replaceAll('§', '§ '),
  ].filter((fallback, index, all) => fallback !== value && all.indexOf(fallback) === index);
}

export function extractProtectedSyntax(value: string): ProtectedSyntaxItem[] {
  const decoded = decodeSimsText(value);
  const matches: ProtectedSyntaxItem[] = [];
  const nestedBranchRanges: Array<{ index: number; end: number }> = [];

  for (const match of decoded.matchAll(NESTED_SIM_BRANCH_PATTERN)) {
    const index = match.index ?? 0;
    nestedBranchRanges.push({ index, end: index + match[0].length });
    matches.push({
      kind: 'placeholder',
      text: match[0],
      index,
    });
  }

  for (const match of decoded.matchAll(PROTECTED_SYNTAX_PATTERN)) {
    const index = match.index ?? 0;
    if (isInsideRange(index, nestedBranchRanges)) continue;
    matches.push({
      kind: classifyProtectedSyntax(match[0]),
      text: match[0],
      index,
    });
  }

  return matches.sort((left, right) => left.index - right.index);
}

export function extractProtectedHtmlTags(value: string): string[] {
  return extractProtectedSyntax(value)
    .filter((item) => item.kind === 'tag')
    .map((item) => normalizeTag(item.text));
}

export function extractProtectedTokens(value: string): string[] {
  return extractProtectedSyntax(value)
    .filter((item) => item.kind === 'placeholder' || item.kind === 'token')
    .map((item) => item.text);
}

function extractSimsLiterals(value: string): string[] {
  return extractProtectedSyntax(value)
    .filter((item) => item.kind === 'sims_literal')
    .map((item) => item.text);
}

export function stripProtectedSyntax(value: string): string {
  return decodeSimsText(value).replace(NESTED_SIM_BRANCH_PATTERN, ' ').replace(PROTECTED_SYNTAX_PATTERN, ' ');
}

interface PlaceholderUnit {
  key: string;
  // A whole plain gender group ({M0.his}{F0.her}) or numbered verb group ({S0.is}{P0.are}), which may be left out.
  droppable: boolean;
  // Slot of a {0.SimPronoun…} token, which may be left out or written as a gender group of the same slot.
  pronounSlot: string | null;
  // Slot of a plain gender group with both M and F, the only branch group that may stand in for a pronoun token.
  genderSlot: string | null;
  // Slot of a plain M+F group whose two branches read differently, which a translation may add where English hardcodes "his".
  addableSlot: string | null;
  // Slot of a single plain gender branch, which a well-formed source group never leaves behind (the source is broken).
  loneGenderSlot: string | null;
}

const IRREGULAR_VERB_FORMS = new Set(['is|are', "isn't|aren't", 'was|were', "wasn't|weren't", 'has|have', "hasn't|haven't", 'does|do', "doesn't|don't"]);

// True for an English singular/plural verb pair ({S0.is}{P0.are}, {S0.needs}{P0.need}), which Vietnamese does not inflect.
function isVerbBranchPair(group: ProtectedSyntaxItem[]): boolean {
  const forms = new Map(group.map((item) => [matchBranch(item)?.letters, matchBranch(item)?.inner.trim().toLowerCase() ?? '']));
  const singular = forms.get('S');
  const plural = forms.get('P');
  if (!singular || !plural) return false;
  return IRREGULAR_VERB_FORMS.has(`${singular}|${plural}`) || singular === `${plural}s` || singular === `${plural}es`;
}

function branchFamily(letters: string): string {
  if (GENDER_BRANCH_LETTERS.has(letters)) return 'gender';
  return letters === 'S' || letters === 'P' ? 'number' : 'other';
}

// Adjacent branches of one slot and family ({M0.he}{F0.she}) form one unit whose branch order does not matter to the
// game; a repeated letter or another family starts the next unit ({M0.his}{F0.her}{S0.Cat}{P0.Cats} is two).
function placeholderUnits(items: ProtectedSyntaxItem[]): PlaceholderUnit[] {
  const units: PlaceholderUnit[] = [];
  for (let index = 0; index < items.length; ) {
    const first = matchBranch(items[index]);
    const group = [items[index]];
    const letters = first ? [first.letters] : [];
    while (first) {
      const previous = group[group.length - 1];
      const next = items[index + group.length];
      const branch = next ? matchBranch(next) : null;
      if (!next || !branch || previous.index + previous.text.length !== next.index) break;
      if (branch.slot !== first.slot || letters.includes(branch.letters)) break;
      if (branchFamily(branch.letters) !== branchFamily(first.letters)) break;
      group.push(next);
      letters.push(branch.letters);
    }
    const keys = group.map(syntaxKey);
    const plain = first !== null && group.length > 1 && keys.every((key, at) => key === `placeholder:{${letters[at]}${first.slot}.*}`);
    const gender = plain && letters.every((letter) => GENDER_BRANCH_LETTERS.has(letter));
    // A noun or name branch ({S1.Cat}{P1.Cats}, {T0.Mess Around}{DAE0.WooHoo}) carries meaning, so only a verb may be dropped.
    const verb = plain && group.length === 2 && isVerbBranchPair(group);
    const genderSlot = gender && letters.includes('M') && letters.includes('F') ? first.slot : null;
    const innerOf = (letter: string) => matchBranch(group[letters.indexOf(letter)])?.inner.trim().toLowerCase();
    units.push({
      key: [...keys].sort().join(''),
      droppable: gender || verb,
      pronounSlot: SIM_PRONOUN_TOKEN_PATTERN.exec(items[index].text)?.[1] ?? null,
      genderSlot,
      addableSlot: genderSlot !== null && group.length === 2 && innerOf('M') !== innerOf('F') ? genderSlot : null,
      loneGenderSlot:
        first !== null && group.length === 1 && (first.letters === 'M' || first.letters === 'F') && keys[0] === `placeholder:{${first.letters}${first.slot}.*}`
          ? first.slot
          : null,
    });
    index += group.length;
  }
  return units;
}

export const VOID_TAGS = new Set(['br', 'hr', 'img', 'wbr']);
export const TAG_NAME_PATTERN = /^<(\/?)([a-z][\w-]*)/i;

// Splits items at every tag, token and § literal (which keep their order). Placeholders form one segment per stretch
// between two tokens/literals and per tag pair they stand in: they may move between the same tags or past a whole
// tag pair, but never into or out of one, or across a token.
function splitAtAnchors(items: ProtectedSyntaxItem[]): { anchors: string[]; segments: Map<string, PlaceholderUnit[]> } {
  const anchors: string[] = [];
  const grouped = new Map<string, ProtectedSyntaxItem[]>();
  const open: Array<{ name: string; at: number }> = [];
  let tokens = 0;
  let path = '';
  for (const item of items) {
    if (item.kind === 'placeholder') {
      const segment = `${tokens}:${path}`;
      const group = grouped.get(segment) ?? [];
      group.push(item);
      grouped.set(segment, group);
      continue;
    }
    const tag = item.kind === 'tag' ? TAG_NAME_PATTERN.exec(item.text) : null;
    const name = tag?.[2].toLowerCase();
    if (!tag || !name) tokens += 1;
    else if (!VOID_TAGS.has(name) && !item.text.endsWith('/>')) {
      if (tag[1] === '') open.push({ name, at: anchors.length });
      else {
        const depth = open.map((entry) => entry.name).lastIndexOf(name);
        if (depth >= 0) open.length = depth;
      }
      path = open.map((entry) => entry.at).join(',');
    }
    anchors.push(syntaxKey(item));
  }
  return { anchors, segments: new Map([...grouped].map(([segment, group]) => [segment, placeholderUnits(group)])) };
}

// Slots of the Sims the source names ({0.SimFirstName}), the only ones a translation may add a gender pair for.
const SIM_TOKEN_PATTERN = /^\{(\d+)\.Sim\w*(?:\|\w+)?\}$/;

// The game fills placeholders by index and picks branches by letter, so their order is free within a segment, a whole
// plain gender or verb group may be left out (Vietnamese drops a repeated possessive), a {0.SimPronoun…} token may be
// left out or replaced by a plain M/F gender group of its slot, and a gender group with different words for M and F of
// a Sim slot of the source may be added (English hardcodes "his" or "their"; a source branch that lost its brace is
// replaced by such a group). A pair is added only when no gender group or pronoun token of the source is left out
// anywhere, so a dropped pair cannot come back as another slot's pair or in another place. Everything else must match.
function placeholdersMatchLoosely(sourceItems: ProtectedSyntaxItem[], candidateItems: ProtectedSyntaxItem[]): boolean {
  const source = splitAtAnchors(sourceItems);
  const candidate = splitAtAnchors(candidateItems);
  if (!sequencesMatch(source.anchors, candidate.anchors)) return false;

  const simSlots = new Set(sourceItems.flatMap((item) => SIM_TOKEN_PATTERN.exec(item.text)?.[1] ?? []));
  const added: string[] = [];
  let leftOut = 0;
  const segmentsFit = [...new Set([...source.segments.keys(), ...candidate.segments.keys()])].every((segment) => {
    const extras = [...(candidate.segments.get(segment) ?? [])];
    const missing: PlaceholderUnit[] = [];
    // Required units claim candidate units first, so an optional unit with the same key cannot take a required one's match.
    const optional = (unit: PlaceholderUnit) => unit.droppable || unit.pronounSlot !== null;
    for (const unit of [...(source.segments.get(segment) ?? [])].sort((left, right) => Number(optional(left)) - Number(optional(right)))) {
      const index = extras.findIndex((extra) => extra.key === unit.key);
      if (index >= 0) extras.splice(index, 1);
      else missing.push(unit);
    }
    if (missing.some((unit) => !unit.droppable && unit.pronounSlot === null && unit.loneGenderSlot === null)) return false;
    const pronounSlots = missing.flatMap((unit) => (unit.pronounSlot === null ? [] : [unit.pronounSlot]));
    const loneSlots = missing.flatMap((unit) => (unit.loneGenderSlot === null ? [] : [unit.loneGenderSlot]));
    const consume = (slots: string[], slot: string | null) => {
      const index = slot === null ? -1 : slots.indexOf(slot);
      if (index >= 0) slots.splice(index, 1);
      return index >= 0;
    };
    const extrasFit = extras.every((extra) => {
      if (consume(pronounSlots, extra.genderSlot) || consume(loneSlots, extra.genderSlot)) return true;
      if (extra.addableSlot === null) return false;
      added.push(extra.addableSlot);
      return true;
    });
    leftOut += pronounSlots.length + missing.filter((unit) => unit.genderSlot !== null).length;
    return extrasFit && loneSlots.length === 0;
  });
  return segmentsFit && (added.length === 0 || (leftOut === 0 && added.every((slot) => simSlots.has(slot))));
}

function tagsNest(tags: string[]): boolean {
  const open: string[] = [];
  for (const tag of tags) {
    const match = TAG_NAME_PATTERN.exec(tag);
    const name = match?.[2].toLowerCase();
    if (!match || !name || VOID_TAGS.has(name) || tag.endsWith('/>')) continue;
    if (match[1] === '') open.push(name);
    else if (open.pop() !== name) return false;
  }
  return open.length === 0;
}

// A source that nests its tags wrongly (<b><i>..</b></i>) may be translated with the nesting fixed: the same tags, the
// opening ones in the same order and the closing ones in the order the candidate has them. Any other tag reorder stays a
// mismatch, and so does breaking a well-formed source.
function withFixedTagNesting(sourceItems: ProtectedSyntaxItem[], candidateItems: ProtectedSyntaxItem[]): ProtectedSyntaxItem[] {
  const sourceTags = sourceItems.filter((item) => item.kind === 'tag');
  const candidateTags = candidateItems.filter((item) => item.kind === 'tag');
  const sourceKeys = sourceTags.map(syntaxKey);
  const candidateKeys = candidateTags.map(syntaxKey);
  const sameTags = sourceKeys.length === candidateKeys.length && diffSequence(sourceKeys, candidateKeys).length === 0;
  const opening = (tags: ProtectedSyntaxItem[]) => tags.filter((item) => !item.text.startsWith('</')).map(syntaxKey);
  // Only the order of the closing tags may change; swapping the opening ones changes what is shown in bold or italic.
  if (!sequencesMatch(opening(sourceTags), opening(candidateTags))) return sourceItems;
  if (!sameTags || tagsNest(sourceTags.map((item) => item.text)) || !tagsNest(candidateTags.map((item) => item.text))) {
    return sourceItems;
  }
  let next = 0;
  return sourceItems.map((item) => (item.kind === 'tag' ? { ...item, text: candidateTags[next++].text } : item));
}

// A break at the very start or end is whitespace around the text (a stray CRLF after a key-like source), so texts whose
// breaks differ only there still match.
const EDGE_WHITESPACE_PATTERN = /^(?:\s|\\[rn])+|(?:\s|\\[rn])+$/g;

export function compareProtectedSyntax(sourceText: string, candidateText: string): ProtectedSyntaxComparison {
  const sourceItems = extractProtectedSyntax(sourceText);
  const candidateItems = extractProtectedSyntax(candidateText);
  const sourceSequence = sequence(sourceItems);
  const candidateSequence = sequence(candidateItems);
  const comparedItems = withFixedTagNesting(sourceItems, candidateItems);
  const candidateKeys = candidateItems.map(syntaxKey);
  const sourceKeys = placeholdersMatchLoosely(comparedItems, candidateItems) ? candidateKeys : comparedItems.map(syntaxKey);
  const sourceLineBreakSequence = extractLineBreakSequence(sourceText);
  const candidateLineBreakSequence = extractLineBreakSequence(candidateText);
  const sourceLineBreaks = sourceLineBreakSequence.length;
  const candidateLineBreaks = candidateLineBreakSequence.length;
  const missing = diffSequence(sourceKeys, candidateKeys);
  const unexpected = diffSequence(candidateKeys, sourceKeys);

  return {
    matches:
      (sequencesMatch(sourceLineBreakSequence, candidateLineBreakSequence) ||
        sequencesMatch(
          extractLineBreakSequence(sourceText.replace(EDGE_WHITESPACE_PATTERN, '')),
          extractLineBreakSequence(candidateText.replace(EDGE_WHITESPACE_PATTERN, ''))
        )) &&
      sourceKeys.length === candidateKeys.length &&
      sourceKeys.every((value, index) => value === candidateKeys[index]),
    source: sourceSequence,
    candidate: candidateSequence,
    missing,
    unexpected,
    sourceLineBreaks,
    candidateLineBreaks,
    lineBreaks: {
      source: sourceLineBreakSequence,
      candidate: candidateLineBreakSequence,
    },
    tags: {
      source: extractProtectedHtmlTags(sourceText),
      candidate: extractProtectedHtmlTags(candidateText),
    },
    tokens: {
      source: extractProtectedTokens(sourceText),
      candidate: extractProtectedTokens(candidateText),
    },
    simsLiterals: {
      source: extractSimsLiterals(sourceText),
      candidate: extractSimsLiterals(candidateText),
    },
  };
}

// A candidate that lost the |xxUpper of a sentence-start placeholder would show it in lower case. When a placeholder
// occurs as often as in the source, the occurrences are paired in order and the modifier is put back; otherwise it is not guessed.
function restoreDroppedXxUpper(sourceItems: ProtectedSyntaxItem[], text: string): string {
  const hasModifier = (item: ProtectedSyntaxItem) => /\|xxupper\}$/i.test(item.text);
  const plain = (item: ProtectedSyntaxItem) => item.kind === 'placeholder' && matchBranch(item) === null;
  const candidateItems = extractProtectedSyntax(text).filter(plain);
  const fixes: Array<{ from: ProtectedSyntaxItem; to: ProtectedSyntaxItem }> = [];
  for (const key of new Set(sourceItems.filter((item) => plain(item) && hasModifier(item)).map(syntaxKey))) {
    const sourceGroup = sourceItems.filter((item) => plain(item) && syntaxKey(item) === key);
    const candidateGroup = candidateItems.filter((item) => syntaxKey(item) === key);
    if (sourceGroup.length !== candidateGroup.length) continue;
    sourceGroup.forEach((item, at) => {
      if (hasModifier(item) && !hasModifier(candidateGroup[at])) fixes.push({ from: candidateGroup[at], to: item });
    });
  }
  return fixes
    .sort((left, right) => right.from.index - left.from.index)
    .reduce((fixed, { from, to }) => fixed.slice(0, from.index) + to.text + fixed.slice(from.index + from.text.length), text);
}

export function repairGeneratedProtectedSyntax(
  originalSourceText: string,
  candidateText: string
): ProtectedSyntaxRepairResult {
  // Nothing below may put an English-only modifier back.
  const sourceText = withoutEnglishOnlyModifiers(originalSourceText);
  let repaired = decodeSimsText(candidateText).trim();
  const original = repaired;

  for (const item of extractProtectedSyntax(sourceText)) {
    if (repaired.includes(item.text)) continue;

    if (item.kind === 'sims_literal') {
      for (const fallback of makeSimsLiteralFallbacks(item.text)) {
        if (repaired.includes(fallback)) {
          repaired = firstReplace(repaired, fallback, item.text);
          break;
        }
      }
    }
  }

  // A bracket token translated into words ([PH] -> [CHỜ ĐIỀN]) is no longer a token: when the source has no spaced
  // bracket notes of its own, every spaced bracket in the candidate is such a token, so put the source tokens back in order.
  const decodedSource = decodeSimsText(sourceText);
  const lostTokens = extractProtectedSyntax(sourceText).filter(
    (item) => item.kind === 'token' && item.text.startsWith('[') && !repaired.includes(item.text)
  );
  const spacedBrackets = [...repaired.matchAll(/\[[^[\]]*\s[^[\]]*\]/g)];
  if (lostTokens.length > 0 && !/\[[^[\]]*\s[^[\]]*\]/.test(decodedSource) && spacedBrackets.length === lostTokens.length) {
    for (let index = spacedBrackets.length - 1; index >= 0; index -= 1) {
      const match = spacedBrackets[index];
      repaired = repaired.slice(0, match.index) + lostTokens[index].text + repaired.slice(match.index + match[0].length);
    }
  }

  const candidateItems = extractProtectedSyntax(repaired);
  const sourceItems = withFixedTagNesting(extractProtectedSyntax(sourceText), candidateItems);

  // A valid candidate may reorder or leave out placeholders ({1.SimFirstName} before {0.SimFirstName}), so then only its
  // tags, tokens and § literals are restored, paired in order; otherwise items are paired by position.
  const loose = placeholdersMatchLoosely(sourceItems, candidateItems);
  if (loose || sourceItems.length === candidateItems.length) {
    const sourcePicked = loose ? sourceItems.filter((item) => item.kind !== 'placeholder') : sourceItems;
    const candidatePicked = loose ? candidateItems.filter((item) => item.kind !== 'placeholder') : candidateItems;
    // Walk backwards so each replacement leaves the indexes of earlier items valid.
    for (let index = candidatePicked.length - 1; index >= 0; index -= 1) {
      const sourceItem = sourcePicked[index];
      const candidateItem = candidatePicked[index];
      if (!sourceItem || !candidateItem) continue;
      if (sourceItem.kind !== candidateItem.kind || sourceItem.text === candidateItem.text) continue;
      // A translated branch with the same letters, slot and inner syntax, or a placeholder that only differs by a free modifier (|xxUpper, |enAn), is correct.
      if (sourceItem.kind === 'placeholder' && syntaxKey(sourceItem) === syntaxKey(candidateItem)) continue;

      repaired =
        repaired.slice(0, candidateItem.index) +
        sourceItem.text +
        repaired.slice(candidateItem.index + candidateItem.text.length);
    }
  }

  repaired = restoreDroppedXxUpper(sourceItems, repaired);
  repaired = normalizeLineBreakGroupsFromSource(sourceText, repaired);

  return {
    text: repaired,
    changed: repaired !== original,
    comparison: compareProtectedSyntax(sourceText, repaired),
  };
}

export function formatProtectedSyntaxSummary(sourceText: string): string {
  const comparison = compareProtectedSyntax(sourceText, sourceText);
  const syntax = comparison.source.length > 0 ? comparison.source.join(' ') : 'None';
  const sims = comparison.simsLiterals.source.length > 0 ? comparison.simsLiterals.source.join(' ') : 'None';

  return [
    `Protected syntax sequence: ${syntax}`,
    `Sims protected literals: ${sims}`,
    `Line breaks: ${comparison.sourceLineBreaks}`,
    'Preserve this sequence exactly. Do not replace § with ?, S, $, or another symbol.',
    ...(withoutEnglishOnlyModifiers(sourceText) !== sourceText ? ['Exception: leave out the modifiers |enAn and |enHouseholdNamePlural ({0.String|enAn} -> {0.String}); they print an English "a" or "s".'] : []),
    ...(hasGenderBranch(sourceText) ? ['Exception: translate the plain words inside branches ({M0.…}{F0.…}, {S0.…}{P0.…}).'] : []),
  ].join('\n');
}
