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

const PROTECTED_SYNTAX_PATTERN =
  /<\/?[a-zA-Z][^<>]*>|\{[^{}]+\}|%%|%\w+|\[[^\[\]]+\]|§(?:[0-9][0-9,.]*|[A-Za-z!?\-+*_#])?/g;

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

// The game shows the words inside a gender branch ({M0.he}{F0.she}), and official translations localize them
// ({M0.Er}{F0.Sie}), so only the branch letter, slot and any protected syntax inside have to match the source.
const GENDER_BRANCH_PATTERN = /^\{([MF]\d+)\.([^{}]*)\}$/;
const BRANCH_INNER_SYNTAX_PATTERN = new RegExp(`${LINE_BREAK_UNIT_PATTERN.source}|${PROTECTED_SYNTAX_PATTERN.source}`, 'g');

export function hasGenderBranch(value: string): boolean {
  return extractProtectedSyntax(value).some((item) => item.kind === 'placeholder' && GENDER_BRANCH_PATTERN.test(item.text));
}

function sequence(values: ProtectedSyntaxItem[]): string[] {
  return values.map((item) => `${item.kind}:${item.kind === 'tag' ? normalizeTag(item.text) : item.text}`);
}

function syntaxKey(item: ProtectedSyntaxItem): string {
  const branch = item.kind === 'placeholder' ? GENDER_BRANCH_PATTERN.exec(item.text) : null;
  if (!branch) return sequence([item])[0];
  const inner = [...branch[2].matchAll(BRANCH_INNER_SYNTAX_PATTERN)].map((match) => match[0]);
  return `placeholder:{${branch[1]}.*${inner.join('')}}`;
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

function extractLineBreakSequence(value: string): string[] {
  return [...decodeSimsText(value).matchAll(LINE_BREAK_UNIT_PATTERN)].map((match) => match[0]);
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
      if (!candidateGroup || !sourceGroup || candidateGroup.text === sourceGroup.text) continue;
      repaired = `${repaired.slice(0, candidateGroup.index)}${sourceGroup.text}${repaired.slice(candidateGroup.end)}`;
    }
    return repaired;
  }

  if (candidateGroups.length > 0) return candidateText;

  const sourceDecoded = decodeSimsText(sourceText);
  const sourceItems = extractProtectedSyntax(sourceText);
  const candidateItems = extractProtectedSyntax(candidateText);
  // With an omitted gender pair the occurrence-based anchors are ambiguous, so do not guess where breaks go.
  if (candidateItems.length !== sourceItems.length) return candidateText;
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

// True when sourceItems[index] and the next item form one gender pair ({M0.his}{F0.her}) with no protected syntax inside.
function isDroppableGenderPair(items: ProtectedSyntaxItem[], index: number): boolean {
  const first = items[index];
  const second = items[index + 1];
  if (!first || !second || first.index + first.text.length !== second.index) return false;
  const a = first.kind === 'placeholder' ? GENDER_BRANCH_PATTERN.exec(first.text) : null;
  const b = second.kind === 'placeholder' ? GENDER_BRANCH_PATTERN.exec(second.text) : null;
  return Boolean(
    a && b &&
    a[1][0] !== b[1][0] &&
    a[1].slice(1) === b[1].slice(1) &&
    syntaxKey(first) === `placeholder:{${a[1]}.*}` &&
    syntaxKey(second) === `placeholder:{${b[1]}.*}`
  );
}

// Vietnamese often leaves out a repeated possessive, and the game shows nothing for a pair that is absent, so a whole
// gender pair may be omitted. True when the candidate equals the source keys with some such pairs left out, and differs
// in no other way (a lone M or F branch, reordering, other syntax). Tries both keeping and omitting each pair.
function matchesWithOmittedPairs(sourceItems: ProtectedSyntaxItem[], candidateKeys: string[]): boolean {
  // Candidate positions reachable after each source item; iterative so long strings cannot overflow the stack.
  let positions = new Set([0]);
  for (let index = 0; index < sourceItems.length && positions.size > 0; ) {
    const key = syntaxKey(sourceItems[index]);
    const next = new Set<number>();
    if (isDroppableGenderPair(sourceItems, index)) {
      const pairKey = syntaxKey(sourceItems[index + 1]);
      for (const position of positions) {
        next.add(position);
        if (candidateKeys[position] === key && candidateKeys[position + 1] === pairKey) next.add(position + 2);
      }
      index += 2;
    } else {
      for (const position of positions) if (candidateKeys[position] === key) next.add(position + 1);
      index += 1;
    }
    positions = next;
  }
  return positions.has(candidateKeys.length);
}

export function compareProtectedSyntax(sourceText: string, candidateText: string): ProtectedSyntaxComparison {
  const sourceItems = extractProtectedSyntax(sourceText);
  const candidateItems = extractProtectedSyntax(candidateText);
  const sourceSequence = sequence(sourceItems);
  const candidateSequence = sequence(candidateItems);
  const candidateKeys = candidateItems.map(syntaxKey);
  const sourceKeys = matchesWithOmittedPairs(sourceItems, candidateKeys) ? candidateKeys : sourceItems.map(syntaxKey);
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

  const sourceItems = extractProtectedSyntax(sourceText);
  let candidateItems = extractProtectedSyntax(repaired);

  if (sourceItems.length === candidateItems.length) {
    for (let index = candidateItems.length - 1; index >= 0; index -= 1) {
      const sourceItem = sourceItems[index];
      const candidateItem = candidateItems[index];
      if (!sourceItem || !candidateItem) continue;
      if (sourceItem.kind !== candidateItem.kind || sourceItem.text === candidateItem.text) continue;
      // A translated gender branch with the same letter, slot and inner syntax is correct; keep its Vietnamese words.
      if (GENDER_BRANCH_PATTERN.test(sourceItem.text) && syntaxKey(sourceItem) === syntaxKey(candidateItem)) continue;

      repaired =
        repaired.slice(0, candidateItem.index) +
        sourceItem.text +
        repaired.slice(candidateItem.index + candidateItem.text.length);
      candidateItems = extractProtectedSyntax(repaired);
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
    ...(hasGenderBranch(sourceText) ? ['Exception: translate the plain words inside gender branches ({M0.…}{F0.…}).'] : []),
  ].join('\n');
}
