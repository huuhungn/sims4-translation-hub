import type {
  CandidateEvaluationRubric,
  EvaluationFormatStatus,
  EvaluationLanguageStatus,
  EvaluationQualityVerdict,
  EvaluationRiskFlag,
} from '@/types';
import { compareProtectedSyntax } from '../text/protected-syntax';
import type { EvaluationSafetyCheck } from './schemas';
import {
  clampPercent,
  getDeterministicTranslationAdjustment,
  normalizeComparableText,
  structuralSeparatorsMatch,
} from './known-term-policies';
import {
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
} from './deterministic-checks';

const SCORE_WEIGHTS: Record<keyof CandidateEvaluationRubric, number> = {
  meaningAccuracy: 0.20,
  vietnameseNaturalness: 0.40,
  terminologyConsistency: 0.15,
  simsTone: 0.05,
  formatIntegrity: 0.15,
  contextFit: 0.05,
};

export function inspectTranslationCandidate(
  englishText: string,
  vietnameseText: string,
  options: EvaluationSafetyOptions = {}
): EvaluationSafetyCheck {
  const source = normalizeComparableText(englishText);
  const candidate = normalizeComparableText(vietnameseText);
  const riskFlags: EvaluationRiskFlag[] = [];
  const knownTermAdjustment = getDeterministicTranslationAdjustment(englishText, vietnameseText);

  const protectedSyntax = compareProtectedSyntax(englishText, vietnameseText);
  const sourceTags = protectedSyntax.tags.source;
  const candidateTags = protectedSyntax.tags.candidate;
  const sourceTokens = protectedSyntax.tokens.source;
  const candidateTokens = protectedSyntax.tokens.candidate;
  const formatStatus: EvaluationFormatStatus =
    protectedSyntax.matches && structuralSeparatorsMatch(englishText, vietnameseText) ? 'pass' : 'mismatch';
  let languageStatus: EvaluationLanguageStatus = 'unknown';
  let deterministicPassReason: string | null = null;

  if (!candidate) riskFlags.push('empty_translation');
  if (formatStatus === 'mismatch') riskFlags.push('format_mismatch');
  if (candidate && source && candidate === source) {
    if (isGlossaryPreservedSourceCopy(englishText, vietnameseText, options.glossaryMatches)) {
      languageStatus = 'vietnamese';
      deterministicPassReason =
        'Candidate preserves locked same-as-source glossary terms and only neutral syntax remains.';
    } else if (isProtectedSyntaxOnlySourceCopy(englishText, vietnameseText, protectedSyntax)) {
      languageStatus = 'vietnamese';
      deterministicPassReason = 'Candidate preserves a non-translatable protected syntax string exactly.';
    } else if (isPreservedNeutralUiSymbolSourceCopy(englishText, vietnameseText)) {
      languageStatus = 'vietnamese';
      deterministicPassReason = 'Candidate preserves a neutral UI symbol exactly.';
    } else if (isPreservedNumericOrSymbolLiteralSourceCopy(englishText, vietnameseText)) {
      languageStatus = 'vietnamese';
      deterministicPassReason = 'Candidate preserves a non-translatable numeric or symbol literal exactly.';
    } else if (isLikelyPreservedProperNameSourceCopy(englishText, vietnameseText)) {
      languageStatus = 'vietnamese';
      deterministicPassReason = 'Candidate preserves a likely proper name that should remain unchanged.';
    } else {
      riskFlags.push('source_copy');
      languageStatus = 'source_copy';
    }
  } else if (candidate) {
    const englishOverlap = getEnglishSourceOverlap(englishText, vietnameseText, options.glossaryMatches);
    if (englishOverlap >= 0.65) {
      riskFlags.push('english_dominant');
      languageStatus = 'english';
    } else if (englishOverlap >= 0.3) {
      riskFlags.push('mixed_language');
      languageStatus = 'mixed';
    } else if (hasVietnameseSignal(vietnameseText)) {
      languageStatus = 'vietnamese';
    }
  }
  if (knownTermAdjustment?.riskFlag && !riskFlags.includes(knownTermAdjustment.riskFlag)) {
    riskFlags.push(knownTermAdjustment.riskFlag);
  }
  if (isEditorPlaceholderExpansion(englishText, vietnameseText) && !riskFlags.includes('grounding_hallucination')) {
    riskFlags.push('grounding_hallucination');
  }

  let maxScorePercent = 100;
  if (riskFlags.includes('empty_translation')) maxScorePercent = Math.min(maxScorePercent, 0);
  if (riskFlags.includes('source_copy')) maxScorePercent = Math.min(maxScorePercent, 20);
  if (riskFlags.includes('english_dominant')) maxScorePercent = Math.min(maxScorePercent, 30);
  if (riskFlags.includes('mixed_language')) maxScorePercent = Math.min(maxScorePercent, 60);
  if (riskFlags.includes('literal_mistranslation')) maxScorePercent = Math.min(maxScorePercent, 35);
  if (riskFlags.includes('format_mismatch')) maxScorePercent = Math.min(maxScorePercent, 50);
  if (knownTermAdjustment?.maxScorePercent !== undefined) {
    maxScorePercent = Math.min(maxScorePercent, knownTermAdjustment.maxScorePercent);
  }

  return {
    riskFlags,
    languageStatus,
    formatStatus,
    maxScorePercent,
    autoApproveBlockedReason: buildBlockedReason(riskFlags),
    deterministicPassReason,
    tags: {
      source: sourceTags,
      candidate: candidateTags,
    },
    tokens: {
      source: sourceTokens,
      candidate: candidateTokens,
    },
    protectedSyntax: {
      source: protectedSyntax.source,
      candidate: protectedSyntax.candidate,
      missing: protectedSyntax.missing,
      unexpected: protectedSyntax.unexpected,
      simsLiterals: protectedSyntax.simsLiterals,
    },
  };
}

function normalizeRubric(
  rubric: CandidateEvaluationRubric | null | undefined,
  fallbackScorePercent: number
): CandidateEvaluationRubric {
  if (!rubric) {
    return {
      meaningAccuracy: fallbackScorePercent,
      vietnameseNaturalness: fallbackScorePercent,
      terminologyConsistency: fallbackScorePercent,
      simsTone: fallbackScorePercent,
      formatIntegrity: fallbackScorePercent,
      contextFit: fallbackScorePercent,
    };
  }

  return {
    meaningAccuracy: clampPercent(rubric.meaningAccuracy),
    vietnameseNaturalness: clampPercent(rubric.vietnameseNaturalness),
    terminologyConsistency: clampPercent(rubric.terminologyConsistency),
    simsTone: clampPercent(rubric.simsTone),
    formatIntegrity: clampPercent(rubric.formatIntegrity),
    contextFit: clampPercent(rubric.contextFit),
  };
}

function weightedRubricScore(rubric: CandidateEvaluationRubric): number {
  return clampPercent(
    Object.entries(SCORE_WEIGHTS).reduce(
      (total, [key, weight]) => total + rubric[key as keyof CandidateEvaluationRubric] * weight,
      0
    )
  );
}

function scorePercentToScore(scorePercent: number): number {
  return Math.max(1, Math.min(10, Math.ceil(clampPercent(scorePercent) / 10)));
}

export function getEvaluationQualityVerdict(scorePercent: number): EvaluationQualityVerdict {
  const score = clampPercent(scorePercent);
  if (score >= 90) return 'excellent';
  if (score >= 75) return 'usable';
  if (score >= 50) return 'weak';
  return 'bad';
}

function composeReasoning(reasoning: string, safety: EvaluationSafetyCheck): string {
  if (safety.riskFlags.length === 0) return reasoning;
  const blocker = safety.autoApproveBlockedReason ?? 'Manual review is required.';
  return `${blocker} ${reasoning}`.trim();
}

export function shouldUseDeterministicWorkspaceScore(safety: EvaluationSafetyCheck): boolean {
  if (safety.deterministicPassReason && safety.riskFlags.length === 0 && safety.formatStatus === 'pass') return true;
  if (safety.riskFlags.includes('empty_translation')) return true;
  if (safety.riskFlags.includes('source_copy')) return true;
  if (safety.riskFlags.includes('english_dominant')) return true;
  if (safety.riskFlags.includes('literal_mistranslation')) return true;
  return safety.riskFlags.includes('format_mismatch') && safety.maxScorePercent <= 20;
}

export { composeReasoning, normalizeRubric, scorePercentToScore, weightedRubricScore };
