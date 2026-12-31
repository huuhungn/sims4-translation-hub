import type { CandidateScore } from '@/types';
import {
  applyRubricFloor,
  clampPercent,
  composeKnownTermReasoning,
  getDeterministicTranslationAdjustment,
} from './known-term-policies';
import {
  isBlockingMqmError,
  type EvaluationSafetyCheck,
  type LlmEvaluationDraft,
  type SingleTranslationEvaluationResult,
} from './schemas';
import { buildBlockedReason, type EvaluationSafetyOptions } from './deterministic-checks';
import {
  composeReasoning,
  getEvaluationQualityVerdict,
  inspectTranslationCandidate,
  normalizeRubric,
  scorePercentToScore,
  weightedRubricScore,
} from './safety';

function getCandidateScorePercent(candidate: CandidateScore): number {
  if (candidate.scoreStatus === 'not_scored') return 0;
  return clampPercent(candidate.absoluteScore ?? candidate.scorePercent ?? candidate.score * 10);
}

export function finalizeCandidateEvaluation(
  englishText: string,
  vietnameseText: string,
  draft: LlmEvaluationDraft,
  minScorePercent: number,
  options: EvaluationSafetyOptions = {}
): SingleTranslationEvaluationResult {
  const safety = inspectTranslationCandidate(englishText, vietnameseText, options);
  const groundingWarnings = [...new Set(options.groundingWarnings ?? [])];
  const riskFlags = [...safety.riskFlags];
  if (groundingWarnings.length > 0 && !riskFlags.includes('grounding_hallucination')) {
    riskFlags.push('grounding_hallucination');
  }
  // Read before `mqm_critical` is added: an error of the judge blocks approval but never changes the stored number.
  const floorAllowed = riskFlags.length === 0;
  if (draft.errors?.some(isBlockingMqmError)) riskFlags.push('mqm_critical');
  const finalSafety: EvaluationSafetyCheck = {
    ...safety,
    riskFlags,
    autoApproveBlockedReason: buildBlockedReason(riskFlags),
  };
  const rawScorePercent = draft.score > 10 ? draft.score : draft.score * 10;
  const llmScorePercent = clampPercent(rawScorePercent);
  const knownTermAdjustment = getDeterministicTranslationAdjustment(englishText, vietnameseText);
  const semanticScoreFloor =
    floorAllowed && knownTermAdjustment?.minScorePercent !== undefined
      ? knownTermAdjustment.minScorePercent
      : null;
  const adjustedLlmScorePercent =
    semanticScoreFloor === null ? llmScorePercent : Math.max(llmScorePercent, semanticScoreFloor);
  const rubric = normalizeRubric(draft.rubric, adjustedLlmScorePercent);
  const adjustedRubric =
    semanticScoreFloor === null ? rubric : applyRubricFloor(rubric, semanticScoreFloor);
  const rubricScorePercent = weightedRubricScore(adjustedRubric);
  const scorePercent = clampPercent(
    Math.min(adjustedLlmScorePercent, rubricScorePercent, safety.maxScorePercent)
  );
  const autoApproveBlockedReason = buildBlockedReason(riskFlags);
  const autoApproveEligible =
    scorePercent >= minScorePercent &&
    safety.formatStatus === 'pass' &&
    riskFlags.length === 0;

  return {
    score: scorePercentToScore(scorePercent),
    scorePercent,
    absoluteScore: scorePercent,
    qualityVerdict: getEvaluationQualityVerdict(scorePercent),
    reasoning: composeReasoning(composeKnownTermReasoning(draft.reasoning, knownTermAdjustment), finalSafety),
    rubric: adjustedRubric,
    riskFlags,
    ...(draft.errors ? { mqmErrors: draft.errors } : {}),
    groundingWarnings,
    languageStatus: safety.languageStatus,
    formatStatus: safety.formatStatus,
    autoApproveEligible,
    autoApproveBlockedReason: autoApproveEligible ? null : autoApproveBlockedReason,
  };
}

export function applyCandidateCloseTiePolicy(candidates: CandidateScore[], minScorePercent: number): CandidateScore[] {
  const sortedByScore = [...candidates].sort(
    (left, right) => getCandidateScorePercent(right) - getCandidateScorePercent(left) || left.id.localeCompare(right.id)
  );
  const winner = sortedByScore[0] ?? null;
  const runnerUp = sortedByScore[1] ?? null;
  if (!winner || !runnerUp) return candidates;

  const topScorePercent = getCandidateScorePercent(winner);
  const runnerUpScorePercent = getCandidateScorePercent(runnerUp);
  const hasCloseTie =
    topScorePercent >= minScorePercent &&
    runnerUpScorePercent >= minScorePercent &&
    topScorePercent - runnerUpScorePercent < 4;

  if (!hasCloseTie) return candidates;

  const closeTieCandidateIds = new Set(
    sortedByScore
      .filter((candidate) => topScorePercent - getCandidateScorePercent(candidate) < 4)
      .map((candidate) => candidate.id)
  );
  const tieReason = 'Multiple high-scoring options are within 4 points, so manual review is required.';

  return candidates.map((candidate) => {
    if (!closeTieCandidateIds.has(candidate.id)) return candidate;
    const riskFlags = [...new Set([...(candidate.riskFlags ?? []), 'close_tie' as const])];
    return {
      ...candidate,
      riskFlags,
      autoApproveEligible: false,
      autoApproveBlockedReason: 'Multiple high-scoring options are too close; manual review is required.',
      reasoning: candidate.reasoning.includes(tieReason)
        ? candidate.reasoning
        : `${tieReason} ${candidate.reasoning}`.trim(),
    };
  });
}

export { getCandidateScorePercent };
