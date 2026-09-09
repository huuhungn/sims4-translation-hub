import { decodeSimsText } from '@/lib/textUtils';
import { compareProtectedSyntax } from '@/lib/protected-syntax';

export type RagContextProfile = 'compact_label' | 'normal_ui' | 'long_marketing_or_tagged';

export interface RagContextProfileInfo {
  profile: RagContextProfile;
  reason: string;
  wordCount: number;
  sourceLength: number;
  hasProtectedSyntax: boolean;
  hasLineBreaks: boolean;
}

export interface RagContextProfileSettings {
  dictionaryLimit: number;
  selectedEvidenceLimit: number;
  allowGameKnowledge: boolean;
  allowRerank: boolean;
  routingReasons: string[];
}

function getWords(value: string): string[] {
  return decodeSimsText(value).match(/\p{L}[\p{L}\p{M}'\u2019.-]*|\p{N}+/gu) ?? [];
}

export function getRagContextProfileInfo(englishText: string): RagContextProfileInfo {
  const decoded = decodeSimsText(englishText);
  const words = getWords(decoded);
  const protectedSyntax = compareProtectedSyntax(decoded, decoded);
  const hasProtectedSyntax = protectedSyntax.source.length > 0;
  const hasMarkupTags = protectedSyntax.tags.source.length > 0;
  const hasOnlyNumericPlaceholders =
    hasProtectedSyntax &&
    !hasMarkupTags &&
    protectedSyntax.tokens.source.length > 0 &&
    protectedSyntax.tokens.source.every((token) => /^\{\d+\.Number\}$/i.test(token));
  const hasLineBreaks =
    protectedSyntax.sourceLineBreaks > 0 ||
    /\\r\\n|\\n|\\r|\r\n|\n|\r/.test(decoded);
  const hasMarketingOrHtml =
    /<\/?[a-zA-Z][^<>]*>|https?:\/\/|Expansion Pack|Features?:|<ul|<li/i.test(decoded);
  const isParentheticalReasonLabel =
    decoded.length <= 120 &&
    /^\(\s*From\b[^()]*\)$/i.test(decoded) &&
    !hasProtectedSyntax &&
    !hasLineBreaks;

  if (isParentheticalReasonLabel) {
    return {
      profile: 'compact_label',
      reason: 'parenthetical source-reason label',
      wordCount: words.length,
      sourceLength: decoded.length,
      hasProtectedSyntax,
      hasLineBreaks,
    };
  }

  if (
    decoded.length <= 80 &&
    words.length > 0 &&
    words.length <= 5 &&
    (!hasProtectedSyntax || hasOnlyNumericPlaceholders) &&
    !hasLineBreaks
  ) {
    return {
      profile: 'compact_label',
      reason: 'short label or object-name source',
      wordCount: words.length,
      sourceLength: decoded.length,
      hasProtectedSyntax,
      hasLineBreaks,
    };
  }

  if (decoded.length > 240 || hasLineBreaks || hasMarketingOrHtml) {
    return {
      profile: 'long_marketing_or_tagged',
      reason: hasLineBreaks || hasMarketingOrHtml ? 'long, tagged, or structured source' : 'long source text',
      wordCount: words.length,
      sourceLength: decoded.length,
      hasProtectedSyntax,
      hasLineBreaks,
    };
  }

  return {
    profile: 'normal_ui',
    reason: 'standard UI text',
    wordCount: words.length,
    sourceLength: decoded.length,
    hasProtectedSyntax,
    hasLineBreaks,
  };
}

export function getRagContextProfile(englishText: string): RagContextProfile {
  return getRagContextProfileInfo(englishText).profile;
}

export function getRagContextProfileSettings(
  profileOrInfo: RagContextProfile | RagContextProfileInfo
): RagContextProfileSettings {
  const profile = typeof profileOrInfo === 'string' ? profileOrInfo : profileOrInfo.profile;

  if (profile === 'compact_label') {
    return {
      dictionaryLimit: 3,
      selectedEvidenceLimit: 6,
      allowGameKnowledge: false,
      allowRerank: false,
      routingReasons: [
        'compact label: prioritize glossary, approved memory, exact references, and a small dictionary sample',
        'compact label: skip game knowledge and cross-encoder rerank by default',
      ],
    };
  }

  if (profile === 'long_marketing_or_tagged') {
    return {
      dictionaryLimit: 12,
      selectedEvidenceLimit: 12,
      allowGameKnowledge: true,
      allowRerank: true,
      routingReasons: [
        'long or tagged source: preserve full format rules and allow broader evidence',
        'long or tagged source: game knowledge may help only when available within timeout',
      ],
    };
  }

  return {
    dictionaryLimit: 8,
    selectedEvidenceLimit: 10,
    allowGameKnowledge: false,
    allowRerank: true,
    routingReasons: [
      'normal UI source: use hybrid reference retrieval with moderate evidence budget',
      'normal UI source: skip game knowledge unless a stronger category/profile signal is present',
    ],
  };
}
