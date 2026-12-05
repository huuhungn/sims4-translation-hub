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
// ({M0.Er}{F0.Sie}), so only the branch letter and slot have to match the source.
const GENDER_BRANCH_PATTERN = /^\{([MF]\d+)\.[^{}]*\}$/;

function sequence(values: ProtectedSyntaxItem[]): string[] {
  return values.map((item) => `${item.kind}:${item.kind === 'tag' ? normalizeTag(item.text) : item.text}`);
}

function syntaxKey(item: ProtectedSyntaxItem): string {
  const branch = item.kind === 'placeholder' ? GENDER_BRANCH_PATTERN.exec(item.text) : null;
  return branch ? `placeholder:{${branch[1]}.*}` : sequence([item])[0];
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

function findNthOccurrenceIndex(value: string, search: string, occurrence: number): number {
  if (!search || occurrence <= 0) return -1;
  let fromIndex = 0;
  for (let index = 1; index <= occurrence; index += 1) {
    const foundIndex = value.indexOf(search, fromIndex);
    if (foundIndex < 0) return -1;
    if (index === occurrence) return foundIndex;
    fromIndex = foundIndex + search.length;
  }
  return -1;
}

function getProtectedSyntaxOccurrence(items: ProtectedSyntaxItem[], itemIndex: number): number {
  const item = items[itemIndex];
  if (!item) return 0;
  return items
    .slice(0, itemIndex + 1)
    .filter((candidate) => candidate.text === item.text).length;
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
  const insertions: Array<{ index: number; text: string }> = [];

  for (const group of sourceGroups) {
    const nextItemIndex = sourceItems.findIndex((item) => item.index >= group.end);
    const nextItem = nextItemIndex >= 0 ? sourceItems[nextItemIndex] : null;

    if (nextItem && sourceDecoded.slice(group.end, nextItem.index).trim() === '') {
      const candidateIndex = findNthOccurrenceIndex(
        candidateText,
        nextItem.text,
        getProtectedSyntaxOccurrence(sourceItems, nextItemIndex)
      );
      if (candidateIndex >= 0) {
        insertions.push({ index: candidateIndex, text: group.text });
        continue;
      }
    }

    const previousItemIndex = sourceItems.findLastIndex((item) => item.index + item.text.length <= group.index);
    const previousItem = previousItemIndex >= 0 ? sourceItems[previousItemIndex] : null;
    if (!previousItem) continue;

    const previousEnd = previousItem.index + previousItem.text.length;
    if (sourceDecoded.slice(previousEnd, group.index).trim() !== '') continue;

    const candidateIndex = findNthOccurrenceIndex(
      candidateText,
      previousItem.text,
      getProtectedSyntaxOccurrence(sourceItems, previousItemIndex)
    );
    if (candidateIndex >= 0) {
      insertions.push({ index: candidateIndex + previousItem.text.length, text: group.text });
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

export function compareProtectedSyntax(sourceText: string, candidateText: string): ProtectedSyntaxComparison {
  const sourceItems = extractProtectedSyntax(sourceText);
  const candidateItems = extractProtectedSyntax(candidateText);
  const sourceSequence = sequence(sourceItems);
  const candidateSequence = sequence(candidateItems);
  const sourceKeys = sourceItems.map(syntaxKey);
  const candidateKeys = candidateItems.map(syntaxKey);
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
      if (sourceItem.kind !== candidateItem.kind || syntaxKey(sourceItem) === syntaxKey(candidateItem)) continue;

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
  ].join('\n');
}
