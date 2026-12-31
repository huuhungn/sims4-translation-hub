import {
  applyCandidateCloseTiePolicy as applyCandidateCloseTiePolicyAt,
  finalizeCandidateEvaluation as finalizeCandidateEvaluationAt,
} from '@/domain/evaluation/candidate-policy';
import type { EvaluationSafetyOptions } from '@/domain/evaluation/deterministic-checks';
import type { LlmEvaluationDraft, SingleTranslationEvaluationResult } from '@/domain/evaluation/schemas';
import { env } from '@/lib/env';
import type { buildEvaluationMetadata } from '@/lib/evaluation-metadata';
import type { buildAiContextPack } from '@/services/ai-context-pack.service';
import { hasStrongApprovedEvidence } from '@/services/rag-retrieval.service';
import type { CandidateScore } from '@/types';

// The domain policy takes the auto-approve threshold as a parameter; these wrappers pass the env value.
export function finalizeCandidateEvaluation(
  englishText: string,
  vietnameseText: string,
  draft: LlmEvaluationDraft,
  options: EvaluationSafetyOptions = {}
): SingleTranslationEvaluationResult {
  return finalizeCandidateEvaluationAt(englishText, vietnameseText, draft, env.AUTO_APPROVE_MIN_SCORE_PERCENT, options);
}

export function applyCandidateCloseTiePolicy(candidates: CandidateScore[]): CandidateScore[] {
  return applyCandidateCloseTiePolicyAt(candidates, env.AUTO_APPROVE_MIN_SCORE_PERCENT);
}

export function deterministicBlockedEvaluation(
  englishText: string,
  vietnameseText: string,
  reasoning: string
): SingleTranslationEvaluationResult {
  return finalizeCandidateEvaluation(englishText, vietnameseText, {
    score: 10,
    rubric: {
      meaningAccuracy: 0,
      vietnameseNaturalness: 0,
      terminologyConsistency: 0,
      simsTone: 0,
      formatIntegrity: 100,
      contextFit: 0,
    },
    reasoning,
  });
}

export function toCandidateScore(input: {
  id: string;
  text: string;
  finalized: SingleTranslationEvaluationResult;
  rank?: number;
  metadata?: ReturnType<typeof buildEvaluationMetadata>;
  scoreStatus?: CandidateScore['scoreStatus'];
}): CandidateScore {
  const scoreStatus = input.scoreStatus ?? 'scored';
  return {
    id: input.id,
    text: input.text,
    scoreStatus,
    score: input.finalized.score,
    scorePercent: input.finalized.scorePercent,
    absoluteScore: input.finalized.absoluteScore,
    relativeRank: input.rank ?? 0,
    qualityVerdict: input.finalized.qualityVerdict,
    reasoning: input.finalized.reasoning,
    rank: input.rank ?? 0,
    rubric: input.finalized.rubric,
    riskFlags: input.finalized.riskFlags,
    mqmErrors: input.finalized.mqmErrors,
    groundingWarnings: input.finalized.groundingWarnings ?? [],
    languageStatus: input.finalized.languageStatus,
    formatStatus: input.finalized.formatStatus,
    autoApproveEligible: scoreStatus === 'not_scored' ? false : input.finalized.autoApproveEligible,
    autoApproveBlockedReason:
      scoreStatus === 'not_scored'
        ? 'The evaluator did not return a usable score; retry evaluation before approval.'
        : input.finalized.autoApproveBlockedReason,
    ...input.metadata,
  };
}

export function applyRagEvidenceGateToCandidate<TCandidate extends CandidateScore>(
  candidate: TCandidate,
  contextPack: Awaited<ReturnType<typeof buildAiContextPack>>,
  sourceText: string
): TCandidate {
  if (!candidate.autoApproveEligible) return candidate;
  const longSourceReviewThreshold = env.EVALUATION_LONG_SOURCE_AUTO_APPROVE_REVIEW_MIN_LENGTH;
  if ((candidate.evaluationMode ?? 'quality') === 'quality' && sourceText.trim().length >= longSourceReviewThreshold) {
    return {
      ...candidate,
      autoApproveEligible: false,
      autoApproveBlockedReason: `Long source text (${sourceText.trim().length} chars) requires manual review before auto-approve.`,
      reasoning: `Long source text requires manual review before auto-approve. ${candidate.reasoning}`.trim(),
    };
  }
  if (candidate.qualityFallbackReason) {
    return {
      ...candidate,
      autoApproveEligible: false,
      autoApproveBlockedReason: 'Quality-first evaluation fell back to manual review before auto-approve.',
      reasoning: `Quality-first evaluation fell back to manual review: ${candidate.qualityFallbackReason}. ${candidate.reasoning}`.trim(),
    };
  }
  if (contextPack.contextCompleteness === 'degraded_review_required') {
    return {
      ...candidate,
      autoApproveEligible: false,
      autoApproveBlockedReason: 'RAG context is degraded and requires manual review before auto-approve.',
      reasoning: `RAG context is degraded and requires manual review before auto-approve. ${candidate.reasoning}`.trim(),
    };
  }
  if (contextPack.evidenceWarnings.includes('locked_glossary_not_selected')) {
    return {
      ...candidate,
      autoApproveEligible: false,
      autoApproveBlockedReason: 'Locked glossary evidence was not selected, so manual review is required.',
      reasoning: `Locked glossary evidence was not selected, so manual review is required. ${candidate.reasoning}`.trim(),
    };
  }
  if (!hasStrongApprovedEvidence(contextPack.selectedEvidence)) {
    return {
      ...candidate,
      autoApproveEligible: false,
      autoApproveBlockedReason: 'Auto-approve requires strong approved-memory evidence; dictionary and cross-locale references are context only.',
      reasoning: `Auto-approve requires strong approved-memory evidence. ${candidate.reasoning}`.trim(),
    };
  }
  if (contextPack.evidenceWarnings.includes('reference_only_context')) {
    return {
      ...candidate,
      autoApproveEligible: false,
      autoApproveBlockedReason: 'Only reference context was selected; approved memory evidence is required for auto-approve.',
      reasoning: `Only reference context was selected; approved memory evidence is required. ${candidate.reasoning}`.trim(),
    };
  }

  return candidate;
}

export function applyRagEvidenceGateToSingleResult(
  result: SingleTranslationEvaluationResult,
  contextPack: Awaited<ReturnType<typeof buildAiContextPack>>,
  sourceText: string
): SingleTranslationEvaluationResult {
  if (!result.autoApproveEligible) return result;
  const longSourceReviewThreshold = env.EVALUATION_LONG_SOURCE_AUTO_APPROVE_REVIEW_MIN_LENGTH;
  if ((result.evaluationMode ?? 'quality') === 'quality' && sourceText.trim().length >= longSourceReviewThreshold) {
    return {
      ...result,
      autoApproveEligible: false,
      autoApproveBlockedReason: `Long source text (${sourceText.trim().length} chars) requires manual review before auto-approve.`,
      reasoning: `Long source text requires manual review before auto-approve. ${result.reasoning}`.trim(),
    };
  }
  if (contextPack.contextCompleteness === 'degraded_review_required') {
    return {
      ...result,
      autoApproveEligible: false,
      autoApproveBlockedReason: 'RAG context is degraded and requires manual review before auto-approve.',
      reasoning: `RAG context is degraded and requires manual review before auto-approve. ${result.reasoning}`.trim(),
    };
  }
  if (contextPack.evidenceWarnings.includes('locked_glossary_not_selected')) {
    return {
      ...result,
      autoApproveEligible: false,
      autoApproveBlockedReason: 'Locked glossary evidence was not selected, so manual review is required.',
      reasoning: `Locked glossary evidence was not selected, so manual review is required. ${result.reasoning}`.trim(),
    };
  }
  if (!hasStrongApprovedEvidence(contextPack.selectedEvidence)) {
    return {
      ...result,
      autoApproveEligible: false,
      autoApproveBlockedReason: 'Auto-approve requires strong approved-memory evidence; dictionary and cross-locale references are context only.',
      reasoning: `Auto-approve requires strong approved-memory evidence. ${result.reasoning}`.trim(),
    };
  }
  if (contextPack.evidenceWarnings.includes('reference_only_context')) {
    return {
      ...result,
      autoApproveEligible: false,
      autoApproveBlockedReason: 'Only reference context was selected; approved memory evidence is required for auto-approve.',
      reasoning: `Only reference context was selected; approved memory evidence is required. ${result.reasoning}`.trim(),
    };
  }
  return result;
}
