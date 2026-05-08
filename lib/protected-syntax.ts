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

function normalizeTag(value: string): string {
  return value.toLowerCase();
}

function classifyProtectedSyntax(value: string): ProtectedSyntaxKind {
  if (value.startsWith('<')) return 'tag';
  if (value.startsWith('{')) return 'placeholder';
  if (value.startsWith('§')) return 'sims_literal';
  return 'token';
}

function countLineBreaks(value: string): number {
  return (decodeSimsText(value).match(/\n/g) ?? []).length;
}

function sequence(values: ProtectedSyntaxItem[]): string[] {
  return values.map((item) => `${item.kind}:${item.kind === 'tag' ? normalizeTag(item.text) : item.text}`);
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

  for (const match of decoded.matchAll(PROTECTED_SYNTAX_PATTERN)) {
    matches.push({
      kind: classifyProtectedSyntax(match[0]),
      text: match[0],
      index: match.index ?? 0,
    });
  }

  return matches;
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
  return decodeSimsText(value).replace(PROTECTED_SYNTAX_PATTERN, ' ');
}

export function compareProtectedSyntax(sourceText: string, candidateText: string): ProtectedSyntaxComparison {
  const sourceItems = extractProtectedSyntax(sourceText);
  const candidateItems = extractProtectedSyntax(candidateText);
  const sourceSequence = sequence(sourceItems);
  const candidateSequence = sequence(candidateItems);
  const sourceLineBreaks = countLineBreaks(sourceText);
  const candidateLineBreaks = countLineBreaks(candidateText);
  const missing = diffSequence(sourceSequence, candidateSequence);
  const unexpected = diffSequence(candidateSequence, sourceSequence);

  return {
    matches:
      sourceLineBreaks === candidateLineBreaks &&
      sourceSequence.length === candidateSequence.length &&
      sourceSequence.every((value, index) => value === candidateSequence[index]),
    source: sourceSequence,
    candidate: candidateSequence,
    missing,
    unexpected,
    sourceLineBreaks,
    candidateLineBreaks,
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

      repaired =
        repaired.slice(0, candidateItem.index) +
        sourceItem.text +
        repaired.slice(candidateItem.index + candidateItem.text.length);
      candidateItems = extractProtectedSyntax(repaired);
    }
  }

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
