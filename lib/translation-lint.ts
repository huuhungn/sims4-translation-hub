import { compareProtectedSyntax } from './protected-syntax';
import { findWorkspaceProtectedRanges } from './workspace-text-utils';

// Non-blocking style checks for a Vietnamese target against its English source.
// Clean-room reimplementation of check ideas from Weblate, Pontoon and Accent (no code copied).

export type TranslationLintCode =
  | 'not_nfc'
  | 'lookalike_characters'
  | 'invisible_characters'
  | 'double_space'
  | 'edge_whitespace'
  | 'space_before_punctuation'
  | 'end_punctuation'
  | 'first_letter_case'
  | 'number_mismatch'
  | 'repeated_word';

export type TranslationLintIssue = {
  code: TranslationLintCode;
  message: string;
  /** Full target text with only this issue fixed; absent when the fix needs a human. */
  fixed?: string;
};

type Segment = { text: string; isProtected: boolean };

// ZWJ/ZWNJ (U+200D/U+200C) are left alone: they are meaningful inside emoji and some scripts.
const INVISIBLE_PATTERN = /[\u200B\u2060\uFEFF\u00A0]/;
const LOOKALIKE_MAP: Record<string, string> = { '\u00D0': '\u0110', '\u00F0': '\u0111' };
const LOOKALIKE_TEST = /[\u00D0\u00F0]/;
const ZERO_WIDTH_PATTERN = /[\u200B\u2060\uFEFF]/g;
const NBSP_PATTERN = /\u00A0/g;
const LOOKALIKE_PATTERN = /[\u00D0\u00F0]/g;
// Vietnamese reduplication that is correct as written.
const ALLOWED_REPEATS = new Set([
  'từ', 'dần', 'ngày', 'người', 'nhà', 'đâu', 'xa', 'lâu', 'thường', 'mãi', 'đời', 'rất', 'ha', 'hi', 'hì', 'hehe', 'haha',
  'đi', 'nhanh', 'thôi', 'mau', 'vâng', 'ừ', 'nào', 'được', 'chậm', 'vui', 'xanh', 'đỏ', 'trắng', 'đen', 'nhỏ', 'to', 'cao',
  'khác', 'vừa', 'hơi', 'nhiều', 'ít', 'mỗi', 'ai', 'gì', 'sao', 'đúng', 'phải', 'không', 'chưa', 'cứ', 'luôn',
]);

function splitSegments(text: string): Segment[] {
  const segments: Segment[] = [];
  let cursor = 0;
  for (const range of findWorkspaceProtectedRanges(text)) {
    if (range.start > cursor) segments.push({ text: text.slice(cursor, range.start), isProtected: false });
    segments.push({ text: text.slice(range.start, range.end), isProtected: true });
    cursor = range.end;
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), isProtected: false });
  return segments;
}

function replaceOutsideProtected(text: string, pattern: RegExp, replacement: string | ((match: string, ...groups: string[]) => string)): string {
  return splitSegments(text)
    .map((segment) =>
      segment.isProtected ? segment.text : segment.text.replace(pattern, replacement as (substring: string, ...args: string[]) => string)
    )
    .join('');
}

function mapOutsideProtected(text: string, map: (segment: string) => string): string {
  return splitSegments(text)
    .map((segment) => (segment.isProtected ? segment.text : map(segment.text)))
    .join('');
}

function protectedTokens(text: string): string {
  return findWorkspaceProtectedRanges(text)
    .map((range) => text.slice(range.start, range.end))
    .join('\u0000');
}

function visibleText(text: string): string {
  return splitSegments(text)
    .map((segment) => (segment.isProtected ? ' ' : segment.text))
    .join('');
}

function testOutsideProtected(text: string, pattern: RegExp): boolean {
  return splitSegments(text).some((segment) => !segment.isProtected && pattern.test(segment.text));
}

function endsWithProtected(text: string): boolean {
  const trimmed = text.replace(/[ \t]+$/, '');
  const segments = splitSegments(trimmed);
  return segments.length > 0 && segments[segments.length - 1].isProtected;
}

function startsWithProtected(text: string): boolean {
  const trimmed = text.replace(/^[ \t]+/, '');
  const segments = splitSegments(trimmed);
  return segments.length > 0 && segments[0].isProtected;
}

type EndPunctuation = { literal: string; kind: string; closed: boolean };

// Closing quotes, brackets and emoji after the sentence mark ('"Hi."', "(Done.)") are not compared.
const TRAILING_CLOSERS = /[ \t\u00A0"'\u201D\u2019\u00BB)\u200D\uFE0F\p{Extended_Pictographic}]+$/u;

function trailingPunctuation(text: string): EndPunctuation {
  const spaceTrimmed = text.replace(/[ \t]+$/, '');
  const trimmed = spaceTrimmed.replace(TRAILING_CLOSERS, '');
  const closed = trimmed.length !== spaceTrimmed.length;
  const match = trimmed.match(/[.!?:;\u2026]+$/);
  if (!match) return { literal: '', kind: '', closed };
  let literal = match[0];
  // The ";" closing an HTML entity such as "&amp;" is not sentence punctuation.
  if (literal.startsWith(';') && /&[A-Za-z0-9#]+$/.test(trimmed.slice(0, trimmed.length - literal.length))) {
    literal = literal.slice(1);
  }
  // Compare "..." and the ellipsis character alike, and "!!" like "!", but keep "...?" distinct from "...!".
  const kind = literal.replace(/\u2026/g, '...').replace(/\.{3,}/g, '...').replace(/([!?])\1+/g, '$1');
  return { literal, kind, closed };
}

function canonicalNumbers(signedToken: string): string[] {
  const sign = /^[-\u2212]/.test(signedToken) ? '-' : '';
  const token = signedToken.replace(/^[-\u2212]/, '');
  const separators = token.replace(/\d/g, '');
  let normalized: string;
  if (/^[1-9]\d{0,2}(?:,\d{3})+\.\d+$/.test(token) || /^[1-9]\d{0,2}(?:\.\d{3})+,\d+$/.test(token)) {
    // Grouped decimals: the last separator is the decimal mark ("1,234.50", "1.234,50").
    const decimal = token.lastIndexOf('.') > token.lastIndexOf(',') ? '.' : ',';
    normalized = token.split(decimal === '.' ? ',' : '.').join('').replace(decimal, '.');
  } else if (/^[1-9]\d{0,2}([.,])\d{3}(?:\1\d{3})*$/.test(token)) {
    // Thousands groups ("1,000", "1.000.000"); "0.125" stays a fraction.
    normalized = token.replace(/[.,]/g, '');
  } else if (separators.length > 1) {
    // Versions and lists ("1.2.3", "1,2,3") compare part by part.
    return token.split(/[.,]/).flatMap((part, index) => canonicalNumbers(`${index === 0 ? sign : ''}${part}`));
  } else {
    normalized = token.replace(',', '.');
  }
  const value = Number(`${sign}${normalized}`);
  return [Number.isFinite(value) ? String(value) : `raw:${token}`];
}

function extractNumbers(text: string): string[] {
  return [...visibleText(text).matchAll(/(?:(?<![\p{L}\p{N}])[-\u2212])?\d+(?:[.,]\d+)*/gu)].flatMap((match) => canonicalNumbers(match[0])).sort();
}

function firstLetter(text: string): string | null {
  const match = text.replace(/^[ \t]+/, '').match(/^[\p{L}]/u);
  return match ? match[0] : null;
}

function hasCase(letter: string): boolean {
  return letter.toLocaleUpperCase('vi-VN') !== letter.toLocaleLowerCase('vi-VN');
}

function isUpper(letter: string): boolean {
  return hasCase(letter) && letter === letter.toLocaleUpperCase('vi-VN');
}

const REPEATED_WORD_PATTERN = /(?<![\p{L}\p{N}])([\p{L}]+)([ \t]+)\1(?![\p{L}\p{N}])/giu;

function findRepeatedWord(text: string): string | null {
  for (const segment of splitSegments(text)) {
    if (segment.isProtected) continue;
    for (const match of segment.text.matchAll(REPEATED_WORD_PATTERN)) {
      const word = match[1].toLocaleLowerCase('vi-VN');
      if (!ALLOWED_REPEATS.has(word)) return match[1];
    }
  }
  return null;
}

function findSpaceBeforePunctuation(text: string): { start: number; end: number }[] {
  const ranges = findWorkspaceProtectedRanges(text);
  const found: { start: number; end: number }[] = [];
  for (const match of text.matchAll(/(?<=[^ \t])([ \t]+)(?=[,.!?:;\u2026](?:\s|$))/gu)) {
    const start = match.index ?? 0;
    const end = start + match[1].length;
    if (!ranges.some((range) => start < range.end && end > range.start)) found.push({ start, end });
  }
  return found;
}

export function lintTranslation(sourceText: string, targetText: string): TranslationLintIssue[] {
  const source = sourceText ?? '';
  const target = targetText ?? '';
  if (!target.replace(/[\s\u200B\u2060\uFEFF]/g, '')) return [];

  const issues: TranslationLintIssue[] = [];

  const unprotectedNfc = mapOutsideProtected(target, (text) => text.normalize('NFC'));
  if (unprotectedNfc !== target) {
    issues.push({ code: 'not_nfc', message: 'Text is not Unicode NFC; search and matching may miss it.', fixed: unprotectedNfc });
  }

  if (testOutsideProtected(target, LOOKALIKE_TEST)) {
    issues.push({
      code: 'lookalike_characters',
      message: 'Uses Icelandic Ð/ð instead of Vietnamese Đ/đ.',
      fixed: replaceOutsideProtected(target, LOOKALIKE_PATTERN, (char: string) => LOOKALIKE_MAP[char] ?? char),
    });
  }

  if (testOutsideProtected(target, INVISIBLE_PATTERN) && !testOutsideProtected(source, INVISIBLE_PATTERN)) {
    issues.push({
      code: 'invisible_characters',
      message: 'Contains zero-width or non-breaking space characters.',
      fixed: mapOutsideProtected(target, (text) => text.replace(ZERO_WIDTH_PATTERN, '').replace(NBSP_PATTERN, ' ')),
    });
  }

  if (testOutsideProtected(target, / {2,}/) && !testOutsideProtected(source, / {2,}/)) {
    issues.push({ code: 'double_space', message: 'Contains repeated spaces.', fixed: replaceOutsideProtected(target, / {2,}/g, ' ') });
  }

  const sourceLeading = source.match(/^[ \t]*/)?.[0] ?? '';
  const sourceTrailing = source.match(/[ \t]*$/)?.[0] ?? '';
  const targetLeading = target.match(/^[ \t]*/)?.[0] ?? '';
  const targetTrailing = target.match(/[ \t]*$/)?.[0] ?? '';
  if (sourceLeading !== targetLeading || sourceTrailing !== targetTrailing) {
    issues.push({
      code: 'edge_whitespace',
      message: 'Leading or trailing spaces differ from the source.',
      fixed: `${sourceLeading}${target.replace(/^[ \t]+|[ \t]+$/g, '')}${sourceTrailing}`,
    });
  }

  const sourceSpaceBeforePunctuation = findSpaceBeforePunctuation(source);
  const targetSpaceBeforePunctuation = findSpaceBeforePunctuation(target);
  if (targetSpaceBeforePunctuation.length > 0 && sourceSpaceBeforePunctuation.length === 0) {
    let fixed = target;
    for (const range of [...targetSpaceBeforePunctuation].reverse()) {
      fixed = fixed.slice(0, range.start) + fixed.slice(range.end);
    }
    issues.push({ code: 'space_before_punctuation', message: 'Has a space before punctuation.', fixed });
  }

  if (!endsWithProtected(source) && !endsWithProtected(target)) {
    const sourceEnd = trailingPunctuation(source);
    const targetEnd = trailingPunctuation(target);
    if (sourceEnd.kind !== targetEnd.kind) {
      const trimmedTarget = target.replace(/[ \t]+$/, '');
      const trailing = target.slice(trimmedTarget.length);
      const withoutEnd = trimmedTarget.slice(0, trimmedTarget.length - targetEnd.literal.length);
      // Also drop a space left before the new mark ("Hello :" -> "Hello.").
      const base = sourceEnd.literal ? withoutEnd.replace(/[ \t]+$/, '') : withoutEnd;
      issues.push({
        code: 'end_punctuation',
        message: sourceEnd.literal
          ? `Source ends with "${sourceEnd.literal}" but the translation ${targetEnd.literal ? `ends with "${targetEnd.literal}"` : 'has no end punctuation'}.`
          : `Translation ends with "${targetEnd.literal}" but the source has no end punctuation.`,
        // No automatic fix when the target ends in a closing quote, bracket or emoji: the mark's position is a judgement call.
        fixed: targetEnd.closed ? undefined : `${base}${sourceEnd.literal}${trailing}`,
      });
    }
  }

  if (!startsWithProtected(source) && !startsWithProtected(target)) {
    const sourceFirst = firstLetter(source);
    const targetFirst = firstLetter(target);
    if (sourceFirst && targetFirst && hasCase(sourceFirst) && hasCase(targetFirst) && isUpper(sourceFirst) !== isUpper(targetFirst)) {
      const leading = target.match(/^[ \t]*/)?.[0] ?? '';
      const rest = target.slice(leading.length + targetFirst.length);
      const recased = isUpper(sourceFirst) ? targetFirst.toLocaleUpperCase('vi-VN') : targetFirst.toLocaleLowerCase('vi-VN');
      issues.push({
        code: 'first_letter_case',
        message: isUpper(sourceFirst) ? 'Source starts with a capital letter; translation does not.' : 'Source starts lowercase; translation is capitalised.',
        fixed: `${leading}${recased}${rest}`,
      });
    }
  }

  const sourceNumbers = extractNumbers(source);
  const targetNumbers = extractNumbers(target);
  if (sourceNumbers.join('|') !== targetNumbers.join('|')) {
    issues.push({
      code: 'number_mismatch',
      message: `Numbers differ: source [${sourceNumbers.join(', ') || 'none'}], translation [${targetNumbers.join(', ') || 'none'}].`,
    });
  }

  const repeated = findRepeatedWord(target);
  if (repeated && !findRepeatedWord(source)) {
    // No automatic fix: Vietnamese reduplication ("xanh xanh") is productive and often intended.
    issues.push({ code: 'repeated_word', message: `Repeated word "${repeated}"; check it is intended.` });
  }

  // Safety net: a style fix must never add, drop or reshape protected syntax.
  const tokensBefore = protectedTokens(target);
  for (const issue of issues) {
    if (issue.fixed === undefined) continue;
    // Check both the editor's protected ranges and the review audit's syntax rules (%s, [tokens], tags...).
    if (protectedTokens(issue.fixed) !== tokensBefore || !compareProtectedSyntax(target, issue.fixed).matches) delete issue.fixed;
  }

  return issues;
}

/** Applies every automatic fix, re-linting after each one so fixes never overwrite each other. */
export function applyTranslationLintFixes(sourceText: string, targetText: string): string {
  let current = targetText;
  for (let pass = 0; pass < 12; pass += 1) {
    const next = lintTranslation(sourceText, current).find((issue) => issue.fixed !== undefined && issue.fixed !== current);
    if (next?.fixed === undefined) return current;
    current = next.fixed;
  }
  return current;
}
