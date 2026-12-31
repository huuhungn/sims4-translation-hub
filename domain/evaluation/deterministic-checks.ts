import type { EvaluationRiskFlag } from '@/types';
import { decodeSimsText } from '../text/textUtils';
import {
  compareProtectedSyntax,
  stripProtectedSyntax as stripSimsProtectedSyntax,
} from '../text/protected-syntax';
import { escapeRegExp } from './llm-output-parse';
import {
  getLetterWords,
  isWordInitialUppercase,
  normalizeComparableText,
  normalizeKnownTermText,
  stripVietnameseMarks,
  structuralSeparatorsMatch,
  VIETNAMESE_COMMON_WORDS,
} from './known-term-policies';

// The two fields of a context-pack glossary match; domain/ cannot import the service type.
type EvaluationGlossaryMatch = { englishTerm: string; vietnameseTerm: string };

interface EvaluationSafetyOptions {
  glossaryMatches?: EvaluationGlossaryMatch[];
  groundingWarnings?: string[];
}

function stripProtectedSyntax(value: string): string {
  return stripSimsProtectedSyntax(value);
}

function getWords(value: string): string[] {
  return stripVietnameseMarks(stripProtectedSyntax(value)).match(/[a-z0-9]+/g) ?? [];
}

function getLanguageGuardWords(value: string): string[] {
  return stripVietnameseMarks(stripProtectedSyntax(value).replace(/\|[A-Za-z0-9_.-]+/g, ' ')).match(/[a-z0-9]+/g) ?? [];
}

const LANGUAGE_GUARD_IGNORED_ENGLISH_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'into',
  'onto',
  'that',
  'this',
  'these',
  'those',
  'your',
  'you',
  'are',
  'can',
  'will',
  'has',
  'have',
  'had',
  'its',
  'game',
  'games',
  'pack',
  'packs',
  'kit',
  'kits',
  'bundle',
  'content',
  'digital',
  'edition',
  'expansion',
  'stuff',
  'sims',
  'sim',
  'sims4',
  'simmer',
  'ea',
  'web',
  'pizza',
  'bar',
  'beta',
  'bull',
  'terrier',
  'legacy',
  'hip',
  'hop',
  'camera',
  'flash',
  'menu',
  'internet',
  'vip',
  'spa',
  'gym',
  'nocc',
  'simcity',
  'gsi',
  'moodlet',
]);

function getLanguageGuardIgnoredWords(glossaryMatches?: EvaluationGlossaryMatch[]): Set<string> {
  const ignored = new Set(LANGUAGE_GUARD_IGNORED_ENGLISH_WORDS);
  for (const entry of glossaryMatches ?? []) {
    if (!isSameAsSourceGlossaryTerm(entry)) continue;
    for (const word of getWords(entry.englishTerm)) {
      ignored.add(word);
    }
  }
  return ignored;
}

function hasVietnameseSignal(value: string): boolean {
  const decoded = decodeSimsText(value);
  const hasMarks = /[\u0300-\u036f]/.test(decoded.normalize('NFD')) || /[\u0110\u0111]/.test(decoded);
  if (hasMarks) return true;

  const words = getWords(decoded);
  if (words.length === 0) return false;
  const commonCount = words.filter((word) => VIETNAMESE_COMMON_WORDS.has(word)).length;
  return commonCount / words.length >= 0.25 || commonCount >= 3;
}

function sourceHasPreservableContextToken(sourceText: string, normalizedWord: string): boolean {
  if (!normalizedWord) return false;
  if (PROPER_NAME_COPY_BLOCKLIST.has(normalizedWord)) return false;
  if (PROPER_NAME_CONNECTOR_WORDS.has(normalizedWord)) return false;
  if (/^\d+$/.test(normalizedWord)) return true;
  if (/[0-9]/.test(normalizedWord)) return true;

  const sourceTokens = getLetterWords(sourceText);
  return sourceTokens.some((token) => {
    const tokenWords = normalizeKnownTermText(token).split(' ').filter(Boolean);
    if (!tokenWords.includes(normalizedWord)) return false;

    const asciiToken = token.replace(/[.'\u2019-]/g, '');
    if (/^[A-Z]{2,}$/.test(asciiToken)) return true;
    if (isLikelyProperNameWord(token)) return true;

    // Hyphenated/apostrophe stylizations such as Jack-O'-Meduso can contain
    // a preserved proper-name segment even when the whole token is translated.
    if (/[-'\u2019]/.test(token) && isWordInitialUppercase(token)) return true;

    // Unicode names and places, e.g. Aland/Åland-style wiki rows, should be
    // treated like preserved names when the translated text is otherwise Vietnamese.
    return isWordInitialUppercase(token) && normalizedWord.length > 2;
  });
}

function getPreservedContextIgnoredWords(sourceText: string, candidateText: string): Set<string> {
  if (!hasVietnameseSignal(candidateText)) return new Set();

  const candidateWords = new Set(getLanguageGuardWords(candidateText));
  const ignored = new Set<string>();
  for (const word of new Set(getLanguageGuardWords(sourceText))) {
    if (!candidateWords.has(word)) continue;
    if (sourceHasPreservableContextToken(sourceText, word)) {
      ignored.add(word);
    }
  }
  return ignored;
}

function getEnglishSourceOverlap(
  sourceText: string,
  candidateText: string,
  glossaryMatches?: EvaluationGlossaryMatch[]
): number {
  const ignoredWords = getLanguageGuardIgnoredWords(glossaryMatches);
  for (const word of getPreservedContextIgnoredWords(sourceText, candidateText)) {
    ignoredWords.add(word);
  }
  const sourceWords = [
    ...new Set(
      getLanguageGuardWords(sourceText).filter((word) => word.length > 2 && !ignoredWords.has(word) && !/^\d+$/.test(word))
    ),
  ];
  const candidateWords = new Set(
    getLanguageGuardWords(candidateText).filter((word) => word.length > 2 && !ignoredWords.has(word) && !/^\d+$/.test(word))
  );
  if (sourceWords.length === 0) return 0;
  const overlap = sourceWords.filter((word) => candidateWords.has(word)).length;
  return overlap / sourceWords.length;
}

function replaceTermWithBoundaries(value: string, term: string): { text: string; changed: boolean } {
  const trimmedTerm = term.trim();
  if (!trimmedTerm) return { text: value, changed: false };

  const hasAlphaNumeric = /[\p{L}\p{N}]/u.test(trimmedTerm);
  const escaped = escapeRegExp(trimmedTerm);
  const pattern = hasAlphaNumeric
    ? new RegExp(`(^|[^\\p{L}\\p{N}_])(${escaped})(?=[^\\p{L}\\p{N}_]|$)`, 'giu')
    : new RegExp(escaped, 'gu');
  let changed = false;
  const text = value.replace(pattern, (...args: unknown[]) => {
    changed = true;
    if (!hasAlphaNumeric) return ' ';
    const prefix = typeof args[1] === 'string' ? args[1] : '';
    return `${prefix} `;
  });

  return { text, changed };
}

const GLOSSARY_PRESERVED_WRAPPER_WORDS = new Set(['from']);
const PROPER_NAME_CONNECTOR_WORDS = new Set([
  'al',
  'da',
  'de',
  'del',
  'di',
  'du',
  'el',
  'la',
  'las',
  'le',
  'los',
  'of',
  'the',
  'van',
  'von',
]);
const PROPER_NAME_COPY_BLOCKLIST = new Set([
  'a',
  'about',
  'alien',
  'aliens',
  'all',
  'an',
  'and',
  'aqua',
  'base',
  'blue',
  'broom',
  'brooms',
  'boundaries',
  'break',
  'bull',
  'buried',
  'camper',
  'campers',
  'broken',
  'cat',
  'collection',
  'complete',
  'career',
  'clues',
  'cooking',
  'dating',
  'detective',
  'discourage',
  'divorce',
  'dog',
  'down',
  'earn',
  'eat',
  'engagement',
  'exclusivity',
  'family',
  'foe',
  'friend',
  'game',
  'gold',
  'gourmet',
  'happy',
  'helpful',
  'homestyle',
  'in',
  'information',
  'ingredients',
  'investigation',
  'inventions',
  'jealous',
  'learn',
  'learned',
  'life',
  'listen',
  'make',
  'marriage',
  'magical',
  'memory',
  'mentor',
  'microscope',
  'notes',
  'on',
  'open',
  'pack',
  'physical',
  'prints',
  'put',
  'relationship',
  'review',
  'romance',
  'romantic',
  'scientist',
  'serums',
  'rock',
  'rocks',
  'sad',
  'season',
  'seasons',
  'seashell',
  'seashells',
  'sim',
  'sims',
  'splicing',
  'source',
  'space',
  'terrier',
  'the',
  'this',
  'to',
  'treasure',
  'trigger',
  'wand',
  'wands',
  'white',
  'wheeee',
]);

function isSameAsSourceGlossaryTerm(entry: EvaluationGlossaryMatch): boolean {
  return normalizeComparableText(entry.englishTerm) === normalizeComparableText(entry.vietnameseTerm);
}

function isGlossaryPreservedSourceCopy(
  englishText: string,
  vietnameseText: string,
  glossaryMatches: EvaluationGlossaryMatch[] | undefined
): boolean {
  if (normalizeComparableText(englishText) !== normalizeComparableText(vietnameseText)) return false;

  const sameAsSourceTerms = (glossaryMatches ?? [])
    .filter(isSameAsSourceGlossaryTerm)
    .sort((left, right) => right.englishTerm.length - left.englishTerm.length);
  if (sameAsSourceTerms.length === 0) return false;

  let remaining = stripProtectedSyntax(englishText)
    .replace(/https?:\/\/\S+/giu, ' ')
    .replace(/\\r\\n|\\n|\\r|\r\n|\n|\r/g, ' ');
  let removedGlossaryTerm = false;

  for (const entry of sameAsSourceTerms) {
    const replaced = replaceTermWithBoundaries(remaining, entry.englishTerm);
    remaining = replaced.text;
    removedGlossaryTerm = removedGlossaryTerm || replaced.changed;
  }

  if (!removedGlossaryTerm) return false;

  const remainingWords = stripVietnameseMarks(remaining).match(/[a-z]+/g) ?? [];
  return remainingWords.every((word) => GLOSSARY_PRESERVED_WRAPPER_WORDS.has(word));
}

function getEnglishLikeWords(value: string): string[] {
  return value.match(/[A-Za-z][A-Za-z'\u2019.-]*/g) ?? [];
}

function isLikelyProperNameWord(value: string): boolean {
  const normalized = value.replace(/[.'\u2019]/g, '');
  return (
    /^[A-Z][a-z]+(?:-[A-Z][a-z]+)?$/.test(normalized) ||
    /^[A-Z][a-z]+(?:[A-Z][a-z]+)+$/.test(normalized) ||
    /^Mc[A-Z][a-z]+$/.test(normalized) ||
    /^[A-Z]{2,}$/.test(normalized)
  );
}

function isLikelyPreservedProperNameSourceCopy(englishText: string, vietnameseText: string): boolean {
  if (normalizeComparableText(englishText) !== normalizeComparableText(vietnameseText)) return false;

  const decoded = decodeSimsText(englishText).trim();
  if (!decoded || decoded.length > 48) return false;
  if (/[{}<>\[\]"!?;:\u00a7\d()]|\\r\\n|\\n|\\r|\r\n|\n|\r/.test(decoded)) return false;

  const words = getEnglishLikeWords(decoded);
  if (words.length === 0 || words.length > 4) return false;
  const decodedNameText = decoded.replace(/\s*&\s*/g, ' ').replace(/\s+/g, ' ').trim();
  if (words.join(' ').length !== decodedNameText.length) return false;

  let properWordCount = 0;
  for (const word of words) {
    const normalizedWord = stripVietnameseMarks(word).replace(/[^a-z]/g, '');
    if (!normalizedWord) return false;
    if (PROPER_NAME_COPY_BLOCKLIST.has(normalizedWord)) return false;

    if (PROPER_NAME_CONNECTOR_WORDS.has(normalizedWord)) continue;
    if (!isLikelyProperNameWord(word)) return false;
    properWordCount += 1;
  }

  return properWordCount > 0;
}

function isEditorPlaceholderExpansion(englishText: string, vietnameseText: string): boolean {
  const decodedSource = decodeSimsText(englishText);
  if (!/\b[A-Z][a-z]+\s+to\s+change\s+this\b/.test(decodedSource)) return false;

  const sourceWordCount = getLetterWords(decodedSource).length;
  const candidateWordCount = getLetterWords(vietnameseText).length;
  if (candidateWordCount <= Math.max(16, sourceWordCount * 2)) return false;

  const comparableCandidate = normalizeComparableText(vietnameseText);
  const keepsEditorNote =
    /\bjill\b/.test(comparableCandidate) &&
    /\b(?:chinh|sua|doi|thay doi|change|edit)\b/.test(comparableCandidate);
  return !keepsEditorNote;
}

function isProtectedSyntaxOnlySourceCopy(
  englishText: string,
  vietnameseText: string,
  protectedSyntax: ReturnType<typeof compareProtectedSyntax>
): boolean {
  if (normalizeComparableText(englishText) !== normalizeComparableText(vietnameseText)) return false;
  if (!protectedSyntax.matches || !structuralSeparatorsMatch(englishText, vietnameseText)) return false;
  if (protectedSyntax.source.length === 0) return false;
  return getWords(englishText).length === 0 && getWords(vietnameseText).length === 0;
}

function isPreservedNeutralUiSymbolSourceCopy(englishText: string, vietnameseText: string): boolean {
  const source = englishText.trim();
  const candidate = vietnameseText.trim();
  if (!source || source !== candidate || source.length > 12) return false;
  if (/[A-Za-z0-9]/.test(source)) return false;
  if (getLetterWords(source).length > 0) return false;
  return /^[\p{P}\p{S}\s]+$/u.test(source);
}

function isPreservedNumericOrSymbolLiteralSourceCopy(englishText: string, vietnameseText: string): boolean {
  const source = englishText.trim();
  const candidate = vietnameseText.trim();
  if (!source || source !== candidate || source.length > 32) return false;
  if (getLetterWords(source).length > 0) return false;
  return /^[\p{N}\p{P}\p{S}\s]+$/u.test(source);
}

const GROUNDING_PHRASE_WRAPPER_WORDS = new Set([
  'co',
  'cua',
  'la',
  'mot',
  'phan',
  'tu',
  'trong',
  'xem',
]);

function getGroundingWords(value: string): string[] {
  return stripVietnameseMarks(stripProtectedSyntax(normalizeGroundingPhrase(value))).match(/[a-z0-9]+/g) ?? [];
}

function countOrderedGroundingWordMatches(phraseWords: string[], targetWords: string[]): number {
  let targetIndex = 0;
  let matches = 0;
  for (const phraseWord of phraseWords) {
    while (targetIndex < targetWords.length && targetWords[targetIndex] !== phraseWord) {
      targetIndex += 1;
    }
    if (targetIndex >= targetWords.length) continue;
    matches += 1;
    targetIndex += 1;
  }
  return matches;
}

function isFuzzilyGroundedPhrase(phrase: string, texts: string[]): boolean {
  const phraseWords = getGroundingWords(phrase);
  if (phraseWords.length < 2) return false;

  const requiredMatches =
    phraseWords.length <= 4 ? phraseWords.length :
    phraseWords.length <= 7 ? phraseWords.length - 1 :
    Math.ceil(phraseWords.length * 0.8);

  return texts.some((text) => {
    const targetWords = getGroundingWords(text);
    if (targetWords.length === 0) return false;
    if (!targetWords.includes(phraseWords[0]) || !targetWords.includes(phraseWords[phraseWords.length - 1])) {
      return false;
    }
    return countOrderedGroundingWordMatches(phraseWords, targetWords) >= requiredMatches;
  });
}

function isQuotedAlternativePhrase(reasoning: string, quoteIndex: number): boolean {
  const before = reasoning.slice(Math.max(0, quoteIndex - 16), quoteIndex).toLocaleLowerCase('en-US');
  return /(?:\bor|\/)\s*$/.test(before);
}

function collectReasoningGroundingWarnings(
  candidateText: string,
  reasoning: string,
  referenceTexts: string[] = []
): string[] {
  const hallucinations: string[] = [];
  const candidateComparable = normalizeComparableText(candidateText);
  const candidateGroundingComparable = normalizeComparableText(normalizeGroundingPhrase(candidateText));
  const referenceComparables = referenceTexts.map(normalizeComparableText).filter(Boolean);
  const referenceGroundingComparables = referenceTexts
    .map((text) => normalizeComparableText(normalizeGroundingPhrase(text)))
    .filter(Boolean);
  const isCandidateWrappedByPhrase = (comparable: string) => {
    if (!candidateComparable || candidateComparable.length < 8) return false;
    if (!comparable.includes(candidateComparable)) return false;
    const remaining = stripVietnameseMarks(comparable.replace(candidateComparable, ' ')).match(/[a-z0-9]+/g) ?? [];
    return remaining.length <= 3 && remaining.every((word) => GROUNDING_PHRASE_WRAPPER_WORDS.has(word));
  };
  const isGrounded = (phrase: string) => {
    const comparable = normalizeComparableText(phrase);
    return (
      candidateComparable.includes(comparable) ||
      candidateGroundingComparable.includes(comparable) ||
      isCandidateWrappedByPhrase(comparable) ||
      isFuzzilyGroundedPhrase(phrase, [candidateText, ...referenceTexts]) ||
      referenceComparables.some((text) => text.includes(comparable) || comparable.includes(text)) ||
      referenceGroundingComparables.some((text) => text.includes(comparable) || comparable.includes(text))
    );
  };

  const quotedPatterns = [
    /['\u2018\u2019]([^'\u2018\u2019]{3,})['\u2018\u2019]/g,
    /["\u201C\u201D]([^"\u201C\u201D]{3,})["\u201C\u201D]/g,
  ];

  for (const pattern of quotedPatterns) {
    for (const match of reasoning.matchAll(pattern)) {
      const phrase = normalizeGroundingPhrase(match[1]);
      if (!isGroundingPhraseCheckable(phrase)) continue;
      if (typeof match.index === 'number' && isQuotedAlternativePhrase(reasoning, match.index)) continue;
      if (!isGrounded(phrase)) {
        hallucinations.push(phrase);
      }
    }
  }

  const translatePattern = /translat(?:ing|ed|es?)\s+['"]?[\w\s]+['"]?\s+(?:to|as|into)\s+['"]?([^'".,;!?]{3,})['"]?/gi;
  for (const match of reasoning.matchAll(translatePattern)) {
    const phrase = normalizeGroundingPhrase(match[1]);
    if (!isGroundingPhraseCheckable(phrase)) continue;
    if (!isGrounded(phrase) && !hallucinations.includes(phrase)) {
      hallucinations.push(phrase);
    }
  }

  return hallucinations;
}

function normalizeGroundingPhrase(phrase: string): string {
  return decodeSimsText(phrase)
    .replace(/^\s*(?:VI|VN|Vietnamese|Candidate|Option)\s*[:：]\s*/i, '')
    .replace(/(?:\.{3,}|\u2026)+/g, ' ')
    .replace(/\\r\\n|\\n|\\r|\r\n|\n|\r/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s"'\u2018\u2019\u201C\u201D,;:.!?-]+|[\s"'\u2018\u2019\u201C\u201D,;:.!?-]+$/g, '')
    .trim();
}

function getVietnameseSignalRatio(value: string): number {
  const words = getLetterWords(value);
  if (words.length === 0) return 0;
  const vietnameseLikeCount = words.filter((word) => {
    const decoded = decodeSimsText(word);
    const hasMarks = /[\u0300-\u036f]/.test(decoded.normalize('NFD')) || /[\u0110\u0111]/.test(decoded);
    return hasMarks || VIETNAMESE_COMMON_WORDS.has(normalizeKnownTermText(decoded));
  }).length;
  return vietnameseLikeCount / words.length;
}

function isGroundingPhraseCheckable(phrase: string): boolean {
  if (phrase.length < 3 || phrase.length > 160) return false;
  if (/[\r\n]/.test(phrase)) return false;
  if (/=>|->|\u2192/.test(phrase)) return false;
  if (/[\[\]]/.test(phrase)) return false;
  if (/\b[XY]\b/.test(phrase)) return false;
  if (/\bquá\s+để\b/i.test(phrase)) return false;
  const words = getLetterWords(phrase);
  if (words.length > 24) return false;
  if (!hasVietnameseSignal(phrase)) return false;
  return getVietnameseSignalRatio(phrase) >= 0.35;
}

export function validateReasoningGroundingWithMetadata(
  candidateText: string,
  reasoning: string,
  options: { referenceTexts?: string[] } = {}
): { reasoning: string; groundingWarnings: string[] } {
  const groundingWarnings = collectReasoningGroundingWarnings(candidateText, reasoning, options.referenceTexts);
  if (groundingWarnings.length > 0) {
    console.warn(
      `[Evaluation] Reasoning grounding issue: LLM referenced text not in candidate: "${groundingWarnings.join('", "')}"`
    );
  }
  const groundedReasoning =
    groundingWarnings.length > 0
      ? `${reasoning} [Grounding warning: reasoning references text not found in candidate: "${groundingWarnings.join('", "')}"]`
      : validateReasoningGrounding(candidateText, reasoning, options.referenceTexts);
  return {
    reasoning: groundedReasoning,
    groundingWarnings,
  };
}

/**
 * Post-validates LLM reasoning against the actual candidate text.
 * If the reasoning references Vietnamese phrases that don't exist in the candidate,
 * appends a warning suffix. Returns the (possibly amended) reasoning string.
 */
function validateReasoningGrounding(
  candidateText: string,
  reasoning: string,
  referenceTexts: string[] = []
): string {
  const hallucinations = collectReasoningGroundingWarnings(candidateText, reasoning, referenceTexts);
  if (hallucinations.length === 0) return reasoning;

  console.warn(
    `[Evaluation] Reasoning grounding issue: LLM referenced text not in candidate: "${hallucinations.join('", "')}"`
  );
  return `${reasoning} [⚠ Grounding warning: reasoning references text not found in candidate: "${hallucinations.join('", "')}"]`;
}

function buildBlockedReason(flags: EvaluationRiskFlag[]): string | null {
  if (flags.includes('empty_translation')) return 'Translation is empty.';
  if (flags.includes('source_copy')) return 'Candidate copies the English source instead of translating it.';
  if (flags.includes('english_dominant')) return 'Candidate is still mostly English.';
  if (flags.includes('mixed_language')) return 'Candidate mixes too much English with Vietnamese.';
  if (flags.includes('literal_mistranslation')) return 'Candidate uses a literal translation that changes the intended meaning.';
  if (flags.includes('format_mismatch')) return 'Candidate changes required Sims 4 tags, placeholders, § literals, separators, or line breaks.';
  if (flags.includes('grounding_hallucination')) return 'Evaluator reasoning cites translated text that is not present in the candidate.';
  if (flags.includes('mqm_critical')) return 'The evaluator reported a critical translation error or an error list that could not be read.';
  if (flags.includes('close_tie')) return 'Multiple high-scoring options are too close; manual review is required.';
  return null;
}

export {
  buildBlockedReason,
  getEnglishSourceOverlap,
  hasVietnameseSignal,
  isEditorPlaceholderExpansion,
  isGlossaryPreservedSourceCopy,
  isLikelyPreservedProperNameSourceCopy,
  isPreservedNeutralUiSymbolSourceCopy,
  isPreservedNumericOrSymbolLiteralSourceCopy,
  isProtectedSyntaxOnlySourceCopy,
  type EvaluationSafetyOptions,
};
