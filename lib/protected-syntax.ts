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
const PROTECTED_SYNTAX_PATTERN =
  /<\/?[a-zA-Z][^<>]*>|\{[^{}]+\}|%%|%\w+|\[[^\[\]\s]+\]|§(?:[0-9][0-9,.]*|[A-Za-z!?\-+*_#])?/g;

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
const GENDER_BRANCH_PATTERN = /^\{([A-Z]+)(\d*)\.([^{}]*)\}$/;
// {P0.ObjectName} is a number form of a token, not a branch with words, so its inner name must stay as is.
const BRANCH_TOKEN_FIELD_PATTERN = /^(?:Object(?:Catalog)?(?:Name|Description)|Sim(?:First|Last|Full)?Name|String|Number|Money|UnitName)(?:\|\w+)?$/;
const GENDER_BRANCH_LETTERS = new Set(['M', 'F', 'N', 'U']);
const SIM_PRONOUN_TOKEN_PATTERN = /^\{(\d+)\.SimPronoun\w*(?:\|\w+)?\}$/;
const BRANCH_INNER_SYNTAX_PATTERN = new RegExp(`${LINE_BREAK_UNIT_PATTERN.source}|${PROTECTED_SYNTAX_PATTERN.source}`, 'g');

function matchBranch(item: ProtectedSyntaxItem): { letters: string; slot: string; inner: string } | null {
  const match = item.kind === 'placeholder' ? GENDER_BRANCH_PATTERN.exec(item.text) : null;
  if (!match) return null;
  // Only a numbered non-gender form ({P0.ObjectName}, {S3.ObjectName}) is a token; {M0.Money} or {S.String} is a branch.
  if (match[2] !== '' && !GENDER_BRANCH_LETTERS.has(match[1]) && BRANCH_TOKEN_FIELD_PATTERN.test(match[3])) return null;
  return { letters: match[1], slot: match[2], inner: match[3] };
}

export function hasGenderBranch(value: string): boolean {
  return extractProtectedSyntax(value).some((item) => matchBranch(item) !== null);
}

function sequence(values: ProtectedSyntaxItem[]): string[] {
  return values.map((item) => `${item.kind}:${item.kind === 'tag' ? normalizeTag(item.text) : item.text}`);
}

function syntaxKey(item: ProtectedSyntaxItem): string {
  const branch = matchBranch(item);
  if (!branch) return sequence([item])[0];
  const inner = [...branch.inner.matchAll(BRANCH_INNER_SYNTAX_PATTERN)].map((match) => match[0]);
  return `placeholder:{${branch.letters}${branch.slot}.*${inner.join('')}}`;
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

export function extractSimsLiterals(value: string): string[] {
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
    units.push({
      key: [...keys].sort().join(''),
      droppable: gender || verb,
      pronounSlot: SIM_PRONOUN_TOKEN_PATTERN.exec(items[index].text)?.[1] ?? null,
      genderSlot: gender && letters.includes('M') && letters.includes('F') ? first.slot : null,
    });
    index += group.length;
  }
  return units;
}

// Splits items at every tag, token and § literal (which keep their order); placeholders between them form one segment.
function splitAtAnchors(items: ProtectedSyntaxItem[]): { anchors: string[]; segments: PlaceholderUnit[][] } {
  const anchors: string[] = [];
  const segments: ProtectedSyntaxItem[][] = [[]];
  for (const item of items) {
    if (item.kind === 'placeholder') {
      segments[segments.length - 1].push(item);
    } else {
      anchors.push(syntaxKey(item));
      segments.push([]);
    }
  }
  return { anchors, segments: segments.map(placeholderUnits) };
}

// The game fills placeholders by index and picks branches by letter, so their order is free between two anchors, a
// whole plain gender or verb group may be left out (Vietnamese drops a repeated possessive), and a {0.SimPronoun…} token
// may be left out or replaced by a plain M/F gender group of its slot. Everything else must match the source exactly.
function placeholdersMatchLoosely(sourceItems: ProtectedSyntaxItem[], candidateItems: ProtectedSyntaxItem[]): boolean {
  const source = splitAtAnchors(sourceItems);
  const candidate = splitAtAnchors(candidateItems);
  if (!sequencesMatch(source.anchors, candidate.anchors)) return false;

  return source.segments.every((sourceUnits, segment) => {
    const extras = [...candidate.segments[segment]];
    const missing: PlaceholderUnit[] = [];
    // Required units claim candidate units first, so an optional unit with the same key cannot take a required one's match.
    const optional = (unit: PlaceholderUnit) => unit.droppable || unit.pronounSlot !== null;
    for (const unit of [...sourceUnits].sort((left, right) => Number(optional(left)) - Number(optional(right)))) {
      const index = extras.findIndex((extra) => extra.key === unit.key);
      if (index >= 0) extras.splice(index, 1);
      else missing.push(unit);
    }
    if (missing.some((unit) => !unit.droppable && unit.pronounSlot === null)) return false;
    const pronounSlots = missing.flatMap((unit) => (unit.pronounSlot === null ? [] : [unit.pronounSlot]));
    return extras.every((extra) => {
      const index = extra.genderSlot === null ? -1 : pronounSlots.indexOf(extra.genderSlot);
      if (index < 0) return false;
      pronounSlots.splice(index, 1);
      return true;
    });
  });
}

export function compareProtectedSyntax(sourceText: string, candidateText: string): ProtectedSyntaxComparison {
  const sourceItems = extractProtectedSyntax(sourceText);
  const candidateItems = extractProtectedSyntax(candidateText);
  const sourceSequence = sequence(sourceItems);
  const candidateSequence = sequence(candidateItems);
  const candidateKeys = candidateItems.map(syntaxKey);
  const sourceKeys = placeholdersMatchLoosely(sourceItems, candidateItems) ? candidateKeys : sourceItems.map(syntaxKey);
  const sourceLineBreakSequence = extractLineBreakSequence(sourceText);
  const candidateLineBreakSequence = extractLineBreakSequence(candidateText);
  const sourceLineBreaks = sourceLineBreakSequence.length;
  const candidateLineBreaks = candidateLineBreakSequence.length;
  const missing = diffSequence(sourceKeys, candidateKeys);
  const unexpected = diffSequence(candidateKeys, sourceKeys);

  return {
    matches:
      sequencesMatch(sourceLineBreakSequence, candidateLineBreakSequence) &&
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

export function repairGeneratedProtectedSyntax(
  sourceText: string,
  candidateText: string
): ProtectedSyntaxRepairResult {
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

  // A bracket token translated into words ([REDACTED] -> [ĐÃ XÓA]) is no longer a token: when the source has no spaced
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

  const sourceItems = extractProtectedSyntax(sourceText);
  const candidateItems = extractProtectedSyntax(repaired);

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
      // A translated branch with the same letters, slot and inner syntax is correct; keep its Vietnamese words.
      if (matchBranch(sourceItem) && syntaxKey(sourceItem) === syntaxKey(candidateItem)) continue;

      repaired =
        repaired.slice(0, candidateItem.index) +
        sourceItem.text +
        repaired.slice(candidateItem.index + candidateItem.text.length);
    }
  }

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
    ...(hasGenderBranch(sourceText) ? ['Exception: translate the plain words inside branches ({M0.…}{F0.…}, {S0.…}{P0.…}).'] : []),
  ].join('\n');
}
