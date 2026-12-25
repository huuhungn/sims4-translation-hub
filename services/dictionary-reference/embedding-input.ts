import { createHash } from 'node:crypto';
import { env } from '@/lib/env';
import { getPackDisplayName } from '@/lib/sims-reference';

// The version and the code that builds the embedding input stay in one file: a change to the input without a new
// version silently invalidates the index.
export const DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION = 'dictionary-embedding-text-hygiene-v8-qwen3-4096';

export interface DictionaryEmbeddingInput {
  rawText: string;
  rawTextHash: string;
  embeddingInputVersion: string;
  embeddingText: string;
  embeddingTextHash: string;
  sanitizedText: string;
  warnings: string[];
  lowInformation: boolean;
  reason: string | null;
}

export function buildDictionaryReferenceSourceHash(input: {
  sourceHash: string;
  rawTextHash: string;
  embeddingTextHash: string;
  pack: string;
  locale: string;
  embeddingModel: string;
  embeddingInputVersion: string;
}): string {
  return createHash('sha256')
    .update(JSON.stringify(input))
    .digest('hex');
}

export function hashText(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function truncatePreview(value: string, maxChars = 500): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars).replace(/\s+\S*$/, '').trim()}...`;
}

export function getDictionaryEmbeddingInputPreview(row: {
  value: string;
  pack: string;
  lang: string;
}): {
  full: string;
  compact: string;
  minimal: string;
  sanitized: string;
  embeddingText: string;
  embeddingInputVersion: string;
  warnings: string[];
  lowInformation: boolean;
  reason: string | null;
} {
  const input = buildDictionaryEmbeddingInput(row);

  return {
    full: input.embeddingText,
    compact: input.embeddingText,
    minimal: input.embeddingText,
    sanitized: input.sanitizedText,
    embeddingText: input.embeddingText,
    embeddingInputVersion: input.embeddingInputVersion,
    warnings: input.warnings,
    lowInformation: input.lowInformation,
    reason: input.reason,
  };
}

function isTokenLikeBracketContent(value: string): boolean {
  const content = value.trim();
  if (!content) return true;
  if (/\s/.test(content)) return false;
  return (
    /^[A-Z0-9_.:|/\-]+$/.test(content) ||
    /^(sim|pronoun|gender|trait|buff|commodity|career|skill|object|npc|player|target)/i.test(content) ||
    /[%{}<>]/.test(content)
  );
}

function sanitizeDictionaryTextForEmbedding(value: string): string {
  return sanitizeDictionaryTextForEmbeddingWithWarnings(value).text;
}

function sanitizeDictionaryTextForEmbeddingWithWarnings(value: string): {
  text: string;
  warnings: string[];
} {
  const warnings = new Set<string>();
  let text = value
    .normalize('NFKC')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, () => {
      warnings.add('control_chars_removed');
      return ' ';
    })
    .replace(/[\uD800-\uDFFF]/g, () => {
      warnings.add('invalid_surrogate_removed');
      return ' ';
    })
    .replace(/<\/?[A-Za-z][^<>]{0,120}>/g, () => {
      warnings.add('html_like_tags_removed');
      return ' SIM_TAG ';
    })
    .replace(/\{[^{}\r\n]{1,160}\}/g, () => {
      warnings.add('sims_placeholders_normalized');
      return ' SIM_PLACEHOLDER ';
    })
    .replace(/%%|%\w+/g, () => {
      warnings.add('percent_tokens_normalized');
      return ' SIM_TOKEN ';
    })
    .replace(/\[([^\]\r\n]{0,120})\]/g, (match, inner: string) => {
      if (isTokenLikeBracketContent(inner)) {
        warnings.add('bracket_tokens_normalized');
        return ' SIM_TOKEN ';
      }
      warnings.add('bracket_text_unwrapped');
      return ` ${inner} `;
    });

  if (/\s{2,}/.test(text)) {
    warnings.add('whitespace_collapsed_for_embedding');
  }

  text = text.replace(/\s+/g, ' ').trim();

  return {
    text,
    warnings: Array.from(warnings),
  };
}

function truncateDictionaryEmbeddingInput(value: string, maxChars = 1200): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxChars) {
    return normalized;
  }

  return normalized.slice(0, maxChars).replace(/\s+\S*$/, '').trim() || normalized.slice(0, maxChars);
}

export function buildDictionaryEmbeddingInput(row: {
  value: string;
  pack: string;
  lang: string;
}): DictionaryEmbeddingInput {
  const packLabel = row.pack && row.pack !== 'BASE_GAME' ? getPackDisplayName(row.pack) || row.pack : 'Base Game';
  const { text: sanitizedText, warnings } = sanitizeDictionaryTextForEmbeddingWithWarnings(row.value);
  const contentWords = sanitizedText
    .replace(/\bSIM_(PLACEHOLDER|TOKEN|TAG)\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const lowInformation =
    sanitizedText.length === 0 ||
    contentWords.length === 0 ||
    (contentWords.length === 1 && contentWords[0].length <= 1);
  const reason = lowInformation
    ? 'Dictionary source has no meaningful lexical content after Sims token/tag cleanup.'
    : null;
  const embeddingText = truncateDictionaryEmbeddingInput(
    `[The Sims 4 ${packLabel}] [${row.lang}] ${sanitizedText}`,
    1200
  );

  return {
    rawText: row.value,
    rawTextHash: hashText(row.value),
    embeddingInputVersion: DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION,
    embeddingText,
    embeddingTextHash: hashText(embeddingText),
    sanitizedText,
    warnings,
    lowInformation,
    reason,
  };
}

export function buildDictionaryReferenceCurrentSourceHash(row: {
  sourceHash: string;
  value: string;
  pack: string;
  lang: string;
}): string {
  const embeddingInput = buildDictionaryEmbeddingInput(row);
  return buildDictionaryReferenceSourceHash({
    sourceHash: row.sourceHash,
    rawTextHash: embeddingInput.rawTextHash,
    embeddingTextHash: embeddingInput.embeddingTextHash,
    pack: row.pack,
    locale: row.lang,
    embeddingModel: env.OLLAMA_EMBED_MODEL,
    embeddingInputVersion: embeddingInput.embeddingInputVersion,
  });
}

const EMBEDDING_STOP_WORDS = new Set([
  'the',
  'and',
  'that',
  'this',
  'with',
  'from',
  'into',
  'your',
  'you',
  'for',
  'are',
  'was',
  'were',
  'will',
  'would',
  'could',
  'should',
  'have',
  'has',
  'had',
  'not',
  'but',
  'about',
  'while',
  'when',
  'where',
  'what',
  'who',
  'all',
  'one',
  'out',
  'before',
  'after',
]);

const EMBEDDING_GENERIC_MARKETING_WORDS = new Set([
  'perfect',
  'great',
  'good',
  'best',
  'beautiful',
  'wonderful',
  'lovely',
  'nice',
  'little',
  'ready',
]);

export function compactDictionaryTextForEmbedding(value: string): string {
  const words = sanitizeDictionaryTextForEmbedding(value)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(/\s+/)
    .map((word) => word.trim())
    .filter(Boolean)
    .filter((word) => word.length > 2 || /^SIM_/.test(word))
    .filter((word) => !EMBEDDING_STOP_WORDS.has(word.toLowerCase()))
    .slice(0, 80);

  return words.join(' ') || 'empty dictionary reference';
}

function getDictionaryEmbeddingSentenceAnchor(value: string): string {
  const sanitized = sanitizeDictionaryTextForEmbedding(value);
  const sentences = sanitized
    .split(/(?<=[.!?])\s+/u)
    .map((sentence) => sentence.trim())
    .filter(Boolean)
    .filter((sentence) => {
      const lexicalWords = sentence
        .replace(/\bSIM_(PLACEHOLDER|TOKEN|TAG)\b/g, ' ')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .split(/\s+/)
        .filter((word) => word.length > 2);

      return lexicalWords.length >= 3;
    });
  const anchor = sentences[0] ?? sanitized;

  return truncateDictionaryEmbeddingInput(anchor, 260) || compactDictionaryTextForEmbedding(value);
}

function getDictionaryEmbeddingKeywordAnchor(value: string): string {
  const words = sanitizeDictionaryTextForEmbedding(value)
    .replace(/\bSIM_(PLACEHOLDER|TOKEN|TAG)\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(/\s+/)
    .map((word) => word.trim())
    .filter(Boolean)
    .filter((word) => word.length > 2)
    .filter((word) => !EMBEDDING_STOP_WORDS.has(word.toLowerCase()))
    .filter((word) => !EMBEDDING_GENERIC_MARKETING_WORDS.has(word.toLowerCase()));
  const seen = new Set<string>();
  const uniqueWords = words.filter((word) => {
    const key = word.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return uniqueWords.slice(0, 24).join(' ') || compactDictionaryTextForEmbedding(value);
}

function getDictionaryEmbeddingSemanticAnchor(value: string): string {
  const words = sanitizeDictionaryTextForEmbedding(value)
    .replace(/\bSIM_(PLACEHOLDER|TOKEN|TAG)\b/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(/\s+/)
    .map((word) => word.trim())
    .filter(Boolean)
    .filter((word) => word.length > 2)
    .filter((word) => !EMBEDDING_STOP_WORDS.has(word.toLowerCase()))
    .filter((word) => !EMBEDDING_GENERIC_MARKETING_WORDS.has(word.toLowerCase()));
  const seen = new Set<string>();
  const uniqueWords = words.filter((word) => {
    const key = word.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return uniqueWords.slice(0, 12).join(' ') || 'dictionary reference text';
}

function preserveRawDictionaryTextForEmbedding(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

type DictionaryReferenceEmbeddingAttempt = {
  label:
    | 'full'
    | 'source_only'
    | 'raw_preserve'
    | 'sentence_anchor'
    | 'compact'
    | 'keyword_anchor'
    | 'semantic_anchor';
  text: string;
  warning: string | null;
};

export function buildDictionaryEmbeddingAttempts(input: DictionaryEmbeddingInput): DictionaryReferenceEmbeddingAttempt[] {
  const attempts: DictionaryReferenceEmbeddingAttempt[] = [];
  const seen = new Set<string>();
  const addAttempt = (attempt: DictionaryReferenceEmbeddingAttempt) => {
    const normalized = truncateDictionaryEmbeddingInput(attempt.text, 1200);
    if (!normalized || seen.has(normalized)) return;
    seen.add(normalized);
    attempts.push({ ...attempt, text: normalized });
  };

  addAttempt({
    label: 'full',
    text: input.embeddingText,
    warning: null,
  });
  addAttempt({
    label: 'source_only',
    text: input.sanitizedText,
    warning: 'embedding_fallback_source_only',
  });
  addAttempt({
    label: 'raw_preserve',
    text: preserveRawDictionaryTextForEmbedding(input.rawText),
    warning: 'embedding_fallback_raw_preserve',
  });
  addAttempt({
    label: 'sentence_anchor',
    text: getDictionaryEmbeddingSentenceAnchor(input.rawText),
    warning: 'embedding_fallback_sentence_anchor',
  });
  addAttempt({
    label: 'compact',
    text: compactDictionaryTextForEmbedding(input.rawText),
    warning: 'embedding_fallback_compact',
  });
  addAttempt({
    label: 'keyword_anchor',
    text: getDictionaryEmbeddingKeywordAnchor(input.rawText),
    warning: 'embedding_fallback_keyword_anchor',
  });
  addAttempt({
    label: 'semantic_anchor',
    text: getDictionaryEmbeddingSemanticAnchor(input.rawText),
    warning: 'embedding_fallback_semantic_anchor',
  });

  return attempts;
}
