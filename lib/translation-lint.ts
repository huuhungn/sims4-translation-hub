import { compareProtectedSyntax, withoutEnglishOnlyModifiers, extractProtectedSyntax } from './protected-syntax';
import { findStandardsIssues, type StandardsLintCode } from './translation-standards';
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
  | 'repeated_word'
  | 'malformed_vi_syllable'
  | 'tone_mark_placement'
  | 'english_branch'
  | 'untranslated_english'
  | 'encoding_damage'
  | 'syntax_mismatch'
  | 'stray_angle_bracket'
  | 'escaped_quote'
  | 'typographic_dash'
  | 'english_token_modifier'
  | 'translator_credit'
  | 'length_ratio'
  | 'bracket_balance'
  | StandardsLintCode;

/** Short Vietnamese name of each code, shown before the English message in the review audit panel. */
export const LINT_CODE_LABELS: Readonly<Record<TranslationLintCode, string>> = {
  not_nfc: 'Chưa chuẩn Unicode NFC',
  lookalike_characters: 'Ký tự giống chữ Đ/đ',
  invisible_characters: 'Ký tự ẩn',
  double_space: 'Thừa dấu cách',
  edge_whitespace: 'Lệch dấu cách đầu hoặc cuối',
  space_before_punctuation: 'Dấu cách trước dấu câu',
  end_punctuation: 'Lệch dấu câu cuối',
  first_letter_case: 'Lệch hoa thường chữ đầu',
  number_mismatch: 'Lệch số',
  repeated_word: 'Lặp từ',
  malformed_vi_syllable: 'Có thể sai chính tả',
  tone_mark_placement: 'Vị trí dấu thanh',
  english_branch: 'Nhánh còn tiếng Anh',
  untranslated_english: 'Còn đoạn tiếng Anh',
  encoding_damage: 'Hỏng mã ký tự',
  syntax_mismatch: 'Lệch thẻ hoặc biến',
  stray_angle_bracket: 'Dấu < nằm ngoài thẻ',
  escaped_quote: 'Dấu \\ trước dấu nháy',
  typographic_dash: 'Dấu gạch dài',
  english_token_modifier: 'Biến còn đuôi tiếng Anh',
  translator_credit: 'Tên người dịch hoặc trang web',
  length_ratio: 'Lệch độ dài',
  bracket_balance: 'Lệch dấu ngoặc',
  english_term_left: 'Thuật ngữ còn tiếng Anh',
  forbidden_term: 'Cách viết đã thay',
  proper_name_translated: 'Tên riêng cần giữ nguyên',
};

export type TranslationLintIssue = {
  code: TranslationLintCode;
  message: string;
  /** Full target text with only this issue fixed; absent when the fix needs a human. */
  fixed?: string;
  /** English terms from data/translation-standards.json that the issue is about. */
  terms?: string[];
};

/**
 * Style-level warnings a reviewer may dismiss on one row. Everything else is a hard defect or a review blocker:
 * encoding_damage (U+FFFD boxes), syntax_mismatch and stray_angle_bracket (the game cuts the text or misreads tags),
 * escaped_quote (the game prints the backslash), translator_credit (a planted name or advert),
 * english_token_modifier (the game prints an English "a" or "s"), and the
 * technical text hygiene codes (not_nfc, lookalike_characters, invisible_characters).
 */
export const DISMISSABLE_LINT_CODES: ReadonlySet<string> = new Set<TranslationLintCode>([
  'double_space',
  'edge_whitespace',
  'space_before_punctuation',
  'end_punctuation',
  'first_letter_case',
  'number_mismatch',
  'repeated_word',
  'malformed_vi_syllable',
  'tone_mark_placement',
  'english_branch',
  'untranslated_english',
  'typographic_dash',
  'length_ratio',
  'bracket_balance',
  'english_term_left',
  'forbidden_term',
  'proper_name_translated',
]);

type Segment = { text: string; isProtected: boolean };

// Community translations that were imported once had the translator's name, an advert or a site planted in game text.
const PLANTED_CREDITS: { target: RegExp; source: RegExp }[] = [
  { target: /việt h(?:óa|oá)(?!\p{L})|(?<!\p{L})(?:bản dịch|người dịch|dịch giả)(?!\p{L}| (?:chuyển|bệnh|vụ|sang))|(?<!\p{L})dịch bởi(?!\p{L})/iu, source: /translat|vietnam|interpret/i },
  { target: /phiên bản .*thực hiện bởi/iu, source: /\bby\b/i },
  { target: /(?<!\p{L})(?:phuong khong|(?:admin )?lemt)(?!\p{L})/iu, source: /phuong khong|lemt/i },
];
// A bare name counts only with a common ending ("ether...net!" is text); after https:// or www. any host counts.
const WEBSITE = /(?<=https?:\/\/)[\w.-]*\w|(?<![\w.-])www\.[\w.-]*\w|(?<![\w-])[\w-]{3,}\.(?:com|vn|net|org|info|me)(?!\w|\.\w)/gi;

function hasPlantedCredit(source: string, target: string) {
  const sourceText = source.toLowerCase();
  return PLANTED_CREDITS.some((credit) => credit.target.test(target) && !credit.source.test(source))
    || (target.match(WEBSITE) ?? []).some((site) => !sourceText.includes(site.toLowerCase()));
}

// ZWJ/ZWNJ (U+200D/U+200C) are left alone: they are meaningful inside emoji and some scripts.
const INVISIBLE_PATTERN = /[\u200B\u2060\uFEFF\u00A0]/;
const LOOKALIKE_MAP: Record<string, string> = { '\u00D0': '\u0110', '\u00F0': '\u0111' };
const LOOKALIKE_TEST = /[\u00D0\u00F0]/;
const ZERO_WIDTH_PATTERN = /[\u200B\u2060\uFEFF]/g;
const NBSP_PATTERN = /\u00A0/g;
const LOOKALIKE_PATTERN = /[\u00D0\u00F0]/g;
// The game reads a lone "<" as the start of a tag and drops the rest of the string (TS4 Modders Reference).
const STRAY_ANGLE_PATTERN = /</;
// STBL text has no escape sequences for quotes, so the game prints the backslash of \" or \'.
const ESCAPED_QUOTE_PATTERN = /\\+(["'])/g;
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

// Calibrated 2026-12-16 on the 167,546 approved rows: below 0.5 flagged 19 of 66,224 rows with a 40+ character source, all
// over-condensed; none was above 2.5. Short sources are skipped because labels legitimately change length a lot.
const LENGTH_RATIO_MIN_SOURCE = 40;
const LENGTH_RATIO_LOW = 0.5;
const LENGTH_RATIO_HIGH = 2.5;

function visibleLength(text: string): number {
  // Code points, so an emoji counts once.
  return [...visibleText(text).replace(/\s+/g, ' ').trim()].length;
}

/** VI/EN visible length ratio when it is far outside what approved rows show, else null. */
function findLengthRatioOutlier(source: string, target: string): number | null {
  const sourceLength = visibleLength(source);
  if (sourceLength < LENGTH_RATIO_MIN_SOURCE) return null;
  const ratio = visibleLength(target) / sourceLength;
  return ratio < LENGTH_RATIO_LOW || ratio > LENGTH_RATIO_HIGH ? ratio : null;
}

function bracketsBalanced(text: string): boolean {
  const visible = visibleText(text);
  const count = (char: string) => visible.split(char).length - 1;
  return count('(') === count(')') && count('[') === count(']');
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

// A line starts or ends at the text's edges and at real or literal (\\n, \\r) line breaks.
const LINE_START = /(?:^|\n|\r|\\n|\\r)$/;
const LINE_END = /^(?:$|\n|\r|\\n|\\r)/;
const NUMBER_END = /(?:\d|\{\d+\.(?:Number|Money)\})$/;
const NUMBER_START = /^(?:\d|\{\d+\.(?:Number|Money)\})/;
const CUT_OFF_NEXT = /^(?:[.,!?;:)\]\u2019\u201d\u2026]|["'](?:$|[\s.,!?;:]))/u;

/**
 * Replaces the long dashes AI output copies from English (em dash, en dash) with the keyboard "-": " - " between
 * clauses, "-" in ranges (1883-1920) and joined names (Đen-Trắng), "- " at a line start, and one "-" per dash in rules
 * of several dashes.
 */
export function normalizeTypographicDashes(text: string): string {
  return text.replace(/([ \t]*)([\u2013\u2014]+)([ \t]*)/g, (match, before: string, dashes: string, after: string, offset: number) => {
    if (dashes.length > 1) return before + '-'.repeat(dashes.length) + after;
    // Tags next to the dash do not count as text: "<b>\u2014Hi" starts a line.
    const prev = text.slice(0, offset).replace(/(?:<[^<>]*>)+$/, '');
    const next = text.slice(offset + match.length).replace(/^(?:<[^<>]*>)+/, '');
    const tight = !before && !after;
    if (NUMBER_END.test(prev) && NUMBER_START.test(next)) return before + '-' + after;
    // A minus sign: "-20%" stays joined to its number.
    if (!after && /^\d/.test(next) && (before || !/[\p{L}\p{N}]$/u.test(prev))) return before + '-';
    if (dashes === '\u2013' && tight && /\p{L}$/u.test(prev) && /^\p{L}/u.test(next)) return '-';
    // A word cut off before an ellipsis or closing mark ("devi-...") keeps the dash on the word.
    if (!before && /\p{L}$/u.test(prev) && CUT_OFF_NEXT.test(next)) return '-' + after;
    if (LINE_START.test(prev)) return LINE_END.test(next) ? '-' : '- ';
    if (LINE_END.test(next)) return ' -';
    return ' - ';
  });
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

// Vietnamese syllable shape: onset + vowel nucleus + coda, with at most one tone mark.
const VI_TONE_PATTERN = new RegExp(`[${String.fromCharCode(0x300, 0x301, 0x303, 0x309, 0x323)}]`, 'g');
const VI_ACUTE = String.fromCharCode(0x301);
const VI_DOT_BELOW = String.fromCharCode(0x323);
const VI_MARKED_LETTER = /[ăâêôơưđ]/;
const VI_ALPHABET_ONLY = /^[a-zăâêôơưđ]+$/;
const VI_VOWEL_RUN = /^[aăâeêioôơuưy]*/;
const VI_FORMAT_TOKEN = /%\w+|\[[^\[\]\s]+\]/g;
// Longest first, so "ngh" wins over "ng" and "ch" over "c".
const VI_ONSETS = ['ngh', 'ch', 'gh', 'gi', 'kh', 'ng', 'nh', 'ph', 'qu', 'th', 'tr', 'b', 'c', 'd', 'đ', 'g', 'h', 'k', 'l', 'm', 'n', 'p', 'r', 's', 't', 'v', 'x'];
const VI_CODAS = new Set(['', 'c', 'ch', 'm', 'n', 'ng', 'nh', 'p', 't']);
const VI_NUCLEI = new Set([
  'a', 'ă', 'â', 'e', 'ê', 'i', 'o', 'ô', 'ơ', 'u', 'ư', 'y',
  'ai', 'ao', 'au', 'ay', 'âu', 'ây', 'eo', 'êu', 'ia', 'iê', 'iu', 'iêu', 'oa', 'oă', 'oe', 'oi', 'ôi', 'ơi', 'oo',
  'ua', 'uâ', 'uê', 'ui', 'uô', 'uơ', 'uy', 'ưa', 'ưi', 'ưu', 'ươ', 'ươi', 'ươu', 'uya', 'uyê', 'uôi', 'yê', 'yêu',
  'oai', 'oay', 'oeo', 'uây', 'uyu',
]);

function isMalformedVietnameseSyllable(word: string): boolean {
  const lower = word.toLocaleLowerCase('vi-VN');
  const tones = lower.normalize('NFD').match(VI_TONE_PATTERN) ?? [];
  const bare = lower.normalize('NFD').replace(VI_TONE_PATTERN, '').normalize('NFC');
  // Only words that look Vietnamese: a tone mark or a Vietnamese-only letter, and nothing outside the Vietnamese alphabet.
  if (tones.length === 0 && !VI_MARKED_LETTER.test(bare)) return false;
  if (!VI_ALPHABET_ONLY.test(bare) || /[fjwz]/.test(bare)) return false;
  // Single letters and elongated interjections ("khônggg", "ơiii") are deliberate, not typos.
  if ([...bare].length < 2 || /(\p{L})\1\1/u.test(bare)) return false;
  // Loanwords written as one word ("micrô", "nitơ") hold several vowel groups; only single syllables are checked.
  if ((bare.match(/[aăâeêioôơuưy]+/g) ?? []).length > 1) return false;
  if (tones.length > 1) return true;

  let onset = VI_ONSETS.find((candidate) => bare.startsWith(candidate)) ?? '';
  // "gì"/"gìn" are g + i, and a lone "qu" is not an onset.
  if ((onset === 'gi' || onset === 'qu') && !VI_VOWEL_RUN.exec(bare.slice(onset.length))?.[0]) onset = onset === 'gi' ? 'g' : '';
  const rest = bare.slice(onset.length);
  const nucleus = VI_VOWEL_RUN.exec(rest)?.[0] ?? '';
  const coda = rest.slice(nucleus.length);
  if (!VI_NUCLEI.has(nucleus) || !VI_CODAS.has(coda)) return true;
  if (['k', 'gh', 'ngh'].includes(onset) && !'iyeê'.includes(nucleus[0])) return true;
  // Stop finals (c, ch, p, t) need a sac or nang tone; a missing tone is as wrong as another one.
  return ['c', 'ch', 'p', 't'].includes(coda) && tones[0] !== VI_ACUTE && tones[0] !== VI_DOT_BELOW;
}

// Old-style tone placement in the open syllables oa, oe and uy ("hoà", "thuỷ"); this project writes the tone on the first vowel.
// "qu" + y keeps its tone ("quý": the u belongs to qu), and any letter after the pair makes a closed syllable ("hoàn", "thuyền").
// Format tokens (%s, [token]) are matched first and returned unchanged.
const OLD_TONE_PATTERN = /(%\w+|\[[^\[\]\s]+\])|(?:([oO])([àáảãạèéẻẽẹÀÁẢÃẠÈÉẺẼẸ])|(?<![qQ])([uU])([ỳýỷỹỵỲÝỶỸỴ]))(?![\p{L}\p{M}])/gu;

function moveToneToFirstVowel(text: string): string {
  return text.replace(OLD_TONE_PATTERN, (match, token?: string, o?: string, oMarked?: string, u?: string, uMarked?: string) => {
    if (token) return match;
    const first = o ?? u ?? '';
    const [base, tone] = (oMarked ?? uMarked ?? '').normalize('NFD');
    return `${(first + tone).normalize('NFC')}${base}`;
  });
}

function vietnameseWords(text: string): string[] {
  return splitSegments(text)
    .filter((segment) => !segment.isProtected)
    // splitSegments does not cover %s-style and [token] syntax, which the protected-syntax audit does.
    .flatMap((segment) => segment.text.normalize('NFC').replace(VI_FORMAT_TOKEN, ' ').match(/[\p{L}\p{M}]+/gu) ?? []);
}

// English function words that are not also everyday Vietnamese words ('to', 'a', 'an', 'in', 'can', 'be' are left out).
const ENGLISH_GLUE = new Set([
  'the', 'and', 'of', 'your', 'you', 'with', 'for', 'this', 'that', 'is', 'are', 'was', 'will', 'not', 'from', 'have', 'has',
  'what', 'when', 'their', 'they', 'it\'s', 'don\'t', 'can\'t', 'there', 'about', 'some', 'into', 'been', 'would', 'should',
]);

// Curly quotes, apostrophes and ellipses become plain ASCII so the word pattern below sees them as punctuation.
const normalizeQuotes = (text: string) => text.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/\u2026/g, '...');
const plainWords = (text: string) => normalizeQuotes(visibleText(text)).split(/\s+/).filter(Boolean);
const PLAIN_ENGLISH_WORD = /^["'(\[]?[A-Za-z]+(?:['-][A-Za-z]+)*[.,!?;:"')\]]*$/;

/**
 * Runs of 3+ plain English words in the target that hold two of the source's English function words: a sentence left
 * untranslated. A Title Case run ("Blast from the Past", "Don't Wake the Llama") is taken as a kept-English name unless
 * the whole translation is the source unchanged with 4+ words ("Talk About the Weather").
 */
function findUntranslatedEnglish(source: string, target: string): string[] {
  const sourcePlain = plainWords(source);
  const sourceWords = new Set(sourcePlain.join(' ').toLowerCase().match(/[a-z]+(?:'[a-z]+)?/g) ?? []);
  const targetPlain = plainWords(target);
  const unchanged = targetPlain.join(' ') === sourcePlain.join(' ') && targetPlain.length >= 4;
  const runs: string[] = [];
  let run: string[] = [];
  const flush = () => {
    const bare = run.map((word) => word.replace(/[^A-Za-z']/g, '').replace(/^'+|'+$/g, ''));
    const glue = new Set(bare.map((w) => w.toLowerCase()).filter((w) => ENGLISH_GLUE.has(w) && sourceWords.has(w)));
    const lowerContent = bare.some((w) => /^[a-z]/.test(w) && !ENGLISH_GLUE.has(w) && sourceWords.has(w.toLowerCase()));
    if (run.length >= 3 && glue.size >= 2 && (lowerContent || unchanged)) runs.push(run.join(' ').replace(/^["'(\[]+|["')\].,!?;:]+$/g, ''));
    run = [];
  };
  // visibleText turns protected syntax (tokens, tags, literal \n) into spaces, so a run never spans it.
  for (const word of targetPlain) {
    if (PLAIN_ENGLISH_WORD.test(word)) run.push(word);
    else flush();
  }
  flush();
  return runs;
}

/** Words in the target that cannot be Vietnamese syllables; words also present in the source are skipped. */
// Branch groups such as {M0.he}{F0.she} or {S0.is}{P0.are}: the game shows the words inside, so they need translating.
const BRANCH_PATTERN = /\{([MFNSP])(\d+)\.([^{}]*)\}/g;
const PLAIN_WORDS = /^[A-Za-z' -]*[A-Za-z][A-Za-z' -]*$/;

/** Branches in the target that still hold the source's English words for the same letter and slot. */
function findEnglishBranches(source: string, target: string): string[] {
  const key = (m: RegExpMatchArray) => `${m[1]}${m[2]}.${m[3].trim().toLowerCase()}`;
  const english = new Set([...source.matchAll(BRANCH_PATTERN)].map(key));
  return [...new Set([...target.matchAll(BRANCH_PATTERN)]
    .filter((m) => PLAIN_WORDS.test(m[3].trim()) && english.has(key(m)))
    .map((m) => m[0]))];
}

export function findMalformedVietnameseSyllables(target: string, source: string): string[] {
  const sourceWords = new Set(vietnameseWords(source).map((word) => word.toLocaleLowerCase('vi-VN')));
  const found = new Map<string, string>();
  for (const word of vietnameseWords(target)) {
    const lower = word.toLocaleLowerCase('vi-VN');
    if (found.has(lower) || sourceWords.has(lower)) continue;
    // Capitals after the first letter mean an acronym or a name, not a typo.
    if ([...word.slice(1)].some((char) => char !== char.toLocaleLowerCase('vi-VN'))) continue;
    if (isMalformedVietnameseSyllable(word)) found.set(lower, word);
  }
  return [...found.values()];
}

type SyntaxCounts = { placeholders: number; formatTokens: number; tags: number; lineBreaks: number; sectionSigns: number };

const SYNTAX_LABELS: Record<keyof SyntaxCounts, string> = {
  placeholders: 'placeholders {..}',
  formatTokens: 'format tokens (%s, [..])',
  tags: 'tags <..>',
  lineBreaks: 'line breaks',
  sectionSigns: '\u00A7 literals',
};

function countProtectedSyntax(text: string, lineBreaks: number): SyntaxCounts {
  const counts: SyntaxCounts = { placeholders: 0, formatTokens: 0, tags: 0, lineBreaks, sectionSigns: 0 };
  for (const item of extractProtectedSyntax(text)) {
    if (item.kind === 'tag') counts.tags += 1;
    else if (item.kind === 'sims_literal') counts.sectionSigns += 1;
    else if (item.kind === 'placeholder') counts.placeholders += 1;
    else counts.formatTokens += 1;
  }
  return counts;
}

// Encoding damage the game cannot show: each finding is listed only when the target has more of it than the source.
// UTF-8 Vietnamese read as Windows-1252 or Latin-1 ("KhÃ´ng" for "Không", "Ä‘" for "đ") leaves a lead
// character (Ã, Ä, Æ, á + º/»...) followed by a byte-range character. A codepage that cannot hold the
// letter leaves U+FFFD or "?" ("Kh?ng B? S?t"), and Latin-1 leaves C1 control characters.
const CP1252_HIGH = String.fromCharCode(
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x017d,
  0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178
);
// Closing punctuation that may follow a real capitalised word ending in Â or Ã ("“NGÃ”", "ĐÃ…").
const WORD_TRAILERS = String.fromCharCode(0x2018, 0x2019, 0x201c, 0x201d, 0x2026, 0x2013, 0x2014, 0x2022, 0xab, 0xbb, 0xb7);
const MOJIBAKE_TAIL = `[\\x80-\\xBF${CP1252_HIGH}]`;
const MOJIBAKE_PATTERN = new RegExp(
  [
    // Leads that never start a Vietnamese letter: Ä (đ, ă, ĩ), Å (ũ), Æ (ơ, ư).
    `[\\xC4\\xC5\\xC6]${MOJIBAKE_TAIL}`,
    // Â and Ã are Vietnamese capitals: after a lowercase letter they are always damage ("KhÃ”ng" is not a word),
    // otherwise closing punctuation that ends the word ("NGÃ” ") is not, but the same mark before a letter is ("KHÃ”NG" for "KHÔNG").
    `(?<=\\p{Ll})[\\xC2\\xC3]${MOJIBAKE_TAIL}`,
    `[\\xC2\\xC3](?![${WORD_TRAILERS}](?!\\p{L}))${MOJIBAKE_TAIL}`,
    // Three-byte letters (ạ...ỹ) read as á + º/» + one more.
    `\\xE1[\\xBA\\xBB]${MOJIBAKE_TAIL}`,
    // Decomposed tone marks (U+0300, U+0301, U+0303, U+0309, U+0323) read as Ì + one more.
    `\\xCC[\\x80\\x81\\x83\\x89\\xA3${String.fromCharCode(0x20ac, 0x0192, 0x2030)}]`,
  ].join('|'),
  'gu'
);
const C1_CONTROL_PATTERN = /[\x80-\x9F]/g;
const QUESTION_IN_WORD_PATTERN = /(?<=\p{L})\?(?=\p{Ll})/gu;
const REPLACEMENT_CHARACTER = String.fromCharCode(0xfffd);

export function findEncodingDamage(source: string, target: string): string[] {
  const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;
  const findings: string[] = [];
  if (target.split(REPLACEMENT_CHARACTER).length > source.split(REPLACEMENT_CHARACTER).length) {
    findings.push(`replacement character ${REPLACEMENT_CHARACTER}`);
  }
  if (count(target, MOJIBAKE_PATTERN) > count(source, MOJIBAKE_PATTERN)) {
    const sample = [...new Set(target.match(MOJIBAKE_PATTERN) ?? [])].slice(0, 3).map((pair) => `"${pair}"`).join(', ');
    findings.push(`UTF-8 read as Windows-1252: ${sample}`);
  }
  if (count(target, C1_CONTROL_PATTERN) > count(source, C1_CONTROL_PATTERN)) findings.push('C1 control characters');
  // Damage hits every accented letter, so one "?" inside a word ("sao?được") is more likely a missing space than lost text.
  if (count(target, QUESTION_IN_WORD_PATTERN) - count(source, QUESTION_IN_WORD_PATTERN) >= 2) findings.push('"?" in place of letters');
  return findings;
}

/**
 * Explains a protected-syntax mismatch by kind and count ("placeholders {..} 2 -> 1"), by the way line breaks are
 * written, or by the tokens that moved when every count agrees. Whether there is a mismatch at all is decided by the
 * review audit's comparison, so a text the audit accepts (a dropped gender pair, a pronoun token written as a gender
 * group) is never reported; once it fails for another reason, the counts cover all syntax, allowed variations included.
 */
export function describeSyntaxMismatch(source: string, target: string): string | null {
  const comparison = compareProtectedSyntax(source, target);
  if (comparison.matches) return null;
  const sourceCounts = countProtectedSyntax(source, comparison.lineBreaks.source.length);
  const targetCounts = countProtectedSyntax(target, comparison.lineBreaks.candidate.length);
  const counted = (Object.keys(SYNTAX_LABELS) as (keyof SyntaxCounts)[])
    .filter((kind) => sourceCounts[kind] !== targetCounts[kind])
    .map((kind) => `${SYNTAX_LABELS[kind]} ${sourceCounts[kind]} -> ${targetCounts[kind]}`);
  const listed = (label: string, items: string[]) => (items.length > 0 ? [`${label} ${items.slice(0, 3).map((key) => key.replace(/^[a-z_]+:/, '')).join(' ')}`] : []);
  const lineBreakStyle = (breaks: string[]) => breaks.map((unit) => (unit.includes('\\') ? unit : JSON.stringify(unit).slice(1, -1) + ' (real)')).join(' ');
  const sourceBreaks = comparison.lineBreaks.source;
  const targetBreaks = comparison.lineBreaks.candidate;
  const breakStyleDiffers =
    sourceBreaks.length === targetBreaks.length && sourceBreaks.some((unit, index) => unit !== targetBreaks[index]);
  const details = [
    ...counted,
    // Same number of breaks written another way: a typed backslash-n where the source has a real line break, or CRLF for LF.
    ...(breakStyleDiffers ? [`line breaks written as ${lineBreakStyle(targetBreaks)} instead of ${lineBreakStyle(sourceBreaks)}`] : []),
    ...listed('missing', comparison.missing),
    ...listed('unexpected', comparison.unexpected),
  ];
  return details.length > 0 ? details.join('; ') : 'same syntax in a different order';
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

  const damage = findEncodingDamage(source, target);
  if (damage.length > 0) {
    issues.push({ code: 'encoding_damage', message: `Damaged by an encoding conversion (${damage.join('; ')}); re-enter the Vietnamese text.` });
  }

  const syntaxMismatch = describeSyntaxMismatch(source, target);
  if (syntaxMismatch) {
    // No automatic fix here: the review audit's repair handles line breaks, and a lost placeholder needs a human.
    issues.push({ code: 'syntax_mismatch', message: `Protected syntax differs from the source: ${syntaxMismatch}.` });
  }

  if (testOutsideProtected(target, STRAY_ANGLE_PATTERN) && !testOutsideProtected(source, STRAY_ANGLE_PATTERN)) {
    issues.push({ code: 'stray_angle_bracket', message: 'Has a "<" outside a tag; the game cuts the text off there.' });
  }

  if (/\\["']/.test(target) && !/\\["']/.test(source)) {
    issues.push({
      code: 'escaped_quote',
      message: 'Has a backslash before a quote (\\" or \\\'); the game shows the backslash.',
      fixed: target.replace(ESCAPED_QUOTE_PATTERN, '$1'),
    });
  }

  if (testOutsideProtected(target, INVISIBLE_PATTERN) && !testOutsideProtected(source, INVISIBLE_PATTERN)) {
    issues.push({
      code: 'invisible_characters',
      message: 'Contains zero-width or non-breaking space characters.',
      fixed: mapOutsideProtected(target, (text) => text.replace(ZERO_WIDTH_PATTERN, '').replace(NBSP_PATTERN, ' ')),
    });
  }

  if (/[\u2013\u2014]/.test(target)) {
    issues.push({
      code: 'typographic_dash',
      message: 'Uses a long dash (\u2014 or \u2013) that players cannot type; write "-" instead.',
      fixed: normalizeTypographicDashes(target),
    });
  }

  const withoutEnglishModifiers = withoutEnglishOnlyModifiers(target);
  if (withoutEnglishModifiers !== target) {
    issues.push({
      code: 'english_token_modifier',
      message: 'Keeps |enAn or |enHouseholdNamePlural; the game prints an English "a" or "s" with it. Leave the modifier out.',
      fixed: withoutEnglishModifiers,
    });
  }

  if (hasPlantedCredit(source, target)) {
    issues.push({ code: 'translator_credit', message: 'Names a translator, a translation or a website that the source does not have.' });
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
    // A name kept from the source brings its own mark along when Vietnamese word order puts it last ("Get Up! Alarm Clock").
    const lastWord = target.trimEnd().split(/\s+/).pop() ?? '';
    const endsWithSourceName = !sourceEnd.literal && /^\p{Lu}.*[!?]$/u.test(lastWord) && source.split(/\s+/).includes(lastWord);
    // The dot of "Rent Co." belongs to the abbreviation; a company name written out in Vietnamese has none.
    const endsWithCompanySuffix = !targetEnd.literal && /\b(?:Co|Corp|Inc|Ltd)\.$/.test(source.trimEnd());
    if (sourceEnd.kind !== targetEnd.kind && !endsWithSourceName && !endsWithCompanySuffix) {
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
  // Vietnamese names Monday to Saturday by number: a calendar's M T W T F S is T2 T3 T4 T5 T6 T7.
  const isWeekdayLetters = /^[SMTWF](?:\s+[SMTWF])*$/.test(source.replace(/<[^>]*>/g, ' ').trim());
  const targetNumbers = extractNumbers(isWeekdayLetters ? target.replace(/\bT[2-7]\b/g, '') : target);
  if (sourceNumbers.join('|') !== targetNumbers.join('|')) {
    issues.push({
      code: 'number_mismatch',
      message: `Numbers differ: source [${sourceNumbers.join(', ') || 'none'}], translation [${targetNumbers.join(', ') || 'none'}].`,
    });
  }

  // Warnings only: a free paraphrase can be short; the reviewer checks nothing was cut or added.
  const lengthRatio = findLengthRatioOutlier(source, target);
  if (lengthRatio !== null) {
    issues.push({
      code: 'length_ratio',
      message: lengthRatio < LENGTH_RATIO_LOW
        ? `Much shorter than the source (${Math.round(lengthRatio * 100)}% of its length); check no part was cut.`
        : `Much longer than the source (${Math.round(lengthRatio * 100)}% of its length); check nothing was added.`,
    });
  }

  if (!bracketsBalanced(target) && bracketsBalanced(source)) {
    issues.push({ code: 'bracket_balance', message: 'Unbalanced ( ) or [ ] outside protected syntax.' });
  }

  const repeated = findRepeatedWord(target);
  if (repeated && !findRepeatedWord(source)) {
    // No automatic fix: Vietnamese reduplication ("xanh xanh") is productive and often intended.
    issues.push({ code: 'repeated_word', message: `Repeated word "${repeated}"; check it is intended.` });
  }

  const toneFixed = mapOutsideProtected(target, moveToneToFirstVowel);
  if (toneFixed !== target) {
    issues.push({
      code: 'tone_mark_placement',
      message: 'Old-style tone placement (oà, oè, uỳ); this project puts the tone on the first vowel (òa, òe, ùy).',
      fixed: toneFixed,
    });
  }

  const malformed = findMalformedVietnameseSyllables(target, source);
  if (malformed.length > 0) {
    const shown = malformed.slice(0, 5).map((word) => `"${word}"`).join(', ');
    const more = malformed.length > 5 ? ` and ${malformed.length - 5} more` : '';
    // Warning only: a typo fix needs a human, and the UI keys issues by code, so one issue lists every word.
    issues.push({ code: 'malformed_vi_syllable', message: `Possible misspelled Vietnamese syllables: ${shown}${more}.` });
  }

  const englishBranches = findEnglishBranches(source, target);
  if (englishBranches.length > 0) {
    issues.push({ code: 'english_branch', message: `Branch still in English: ${englishBranches.slice(0, 4).join(' ')}.` });
  }

  // Warning only: names and titles stay English by design; the check skips Title Case runs.
  const leftEnglish = findUntranslatedEnglish(source, target);
  if (leftEnglish.length > 0) {
    const shown = leftEnglish.slice(0, 2).map((run) => `"${run.length > 60 ? `${run.slice(0, 57)}...` : run}"`).join(', ');
    issues.push({ code: 'untranslated_english', message: `Looks untranslated: ${shown} ${leftEnglish.length > 1 ? 'are' : 'is'} still English.` });
  }

  // Rules generated from data/translation-standards.json; warnings only, with no automatic fix.
  issues.push(...findStandardsIssues(visibleText(source), visibleText(target)));

  // Safety net: a style fix must never add, drop or reshape protected syntax.
  // The English-only modifiers are left out of the comparison, because one fix removes them on purpose.
  const tokensOf = (text: string) => protectedTokens(withoutEnglishOnlyModifiers(text));
  const tokensBefore = tokensOf(target);
  for (const issue of issues) {
    if (issue.fixed === undefined) continue;
    // Check both the editor's protected ranges and the review audit's syntax rules (%s, [tokens], tags...).
    if (tokensOf(issue.fixed) !== tokensBefore || !compareProtectedSyntax(target, issue.fixed).matches) delete issue.fixed;
  }

  return issues;
}

/** Applies every automatic fix except those of `skipCodes` (dismissed warnings), re-linting after each one so fixes never overwrite each other. */
export function applyTranslationLintFixes(sourceText: string, targetText: string, skipCodes: readonly string[] = []): string {
  let current = targetText;
  for (let pass = 0; pass < 12; pass += 1) {
    const next = lintTranslation(sourceText, current).find(
      (issue) => issue.fixed !== undefined && issue.fixed !== current && !skipCodes.includes(issue.code)
    );
    if (next?.fixed === undefined) return current;
    current = next.fixed;
  }
  return current;
}
