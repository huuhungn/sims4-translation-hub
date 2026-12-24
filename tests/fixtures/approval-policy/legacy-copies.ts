import type { WorkspaceApprovalMode, WorkspaceAutoApprovePolicy } from '../../../domain/approval-policy/auto-approval';
import type { CandidateScore, EvaluationRiskFlag } from '../../../types';

// Legacy copies, verbatim from origin/main 0a10b61 before W5-06 deleted them. The five approval ops scripts held
// LEGACY_HARD_BLOCKERS and the script helpers; full-game-automation-run and quality-translate-evaluate-run used the
// String(flag) form of hasHardBlocker, quality-evaluation-run and stale-score-reevaluation-run the plain form.
const LEGACY_HARD_BLOCKERS = new Set([
  'source_copy',
  'english_dominant',
  'mixed_language',
  'format_mismatch',
  'empty_translation',
  'literal_mistranslation',
  'grounding_hallucination',
  'glossary_locked_missing',
]);

function legacyNormalizeCandidateScores(value: unknown): CandidateScore[] {
  if (!Array.isArray(value)) return [];
  return value.filter((score): score is CandidateScore => {
    if (!score || typeof score !== 'object') return false;
    const record = score as Partial<CandidateScore>;
    return typeof record.id === 'string' && typeof record.text === 'string' && typeof record.score === 'number';
  });
}

function legacyScorePercent(score: CandidateScore): number | null {
  if (score.scoreStatus === 'not_scored') return null;
  if (typeof score.absoluteScore === 'number' && Number.isFinite(score.absoluteScore)) return score.absoluteScore;
  if (typeof score.scorePercent === 'number' && Number.isFinite(score.scorePercent)) return score.scorePercent;
  if (typeof score.score === 'number' && Number.isFinite(score.score)) return score.score <= 10 ? score.score * 10 : score.score;
  return null;
}

function legacyIsNotScored(score: CandidateScore): boolean {
  const rawScore = legacyScorePercent({ ...score, scoreStatus: 'scored' });
  return score.scoreStatus === 'not_scored' ||
    (Boolean(score.llmFallbackReason || score.qualityFallbackReason) && rawScore !== null && rawScore <= 1);
}

function legacyHasHardBlockerStringified(score: CandidateScore): boolean {
  if ((score.riskFlags ?? []).some((flag) => LEGACY_HARD_BLOCKERS.has(String(flag)))) return true;
  if (score.formatStatus === 'mismatch') return true;
  return score.languageStatus === 'english' || score.languageStatus === 'source_copy';
}

function legacyHasHardBlockerPlain(score: CandidateScore): boolean {
  if ((score.riskFlags ?? []).some((flag) => LEGACY_HARD_BLOCKERS.has(flag))) return true;
  if (score.formatStatus === 'mismatch') return true;
  return score.languageStatus === 'english' || score.languageStatus === 'source_copy';
}

function legacyBestScored(scores: CandidateScore[]): CandidateScore | null {
  return [...scores]
    .filter((score) => !legacyIsNotScored(score))
    .sort((left, right) => (legacyScorePercent(right) ?? -1) - (legacyScorePercent(left) ?? -1))[0] ?? null;
}

// Service copies, verbatim from services/translation-suggestions.service.ts at origin/main 0a10b61. They read
// env.AUTO_APPROVE_MIN_SCORE_PERCENT; the stand-in object keeps their bodies verbatim.
const env = { AUTO_APPROVE_MIN_SCORE_PERCENT: 95 };
const FORCE_APPROVE_MIN_SCORE_PERCENT = 85;

function normalizeScorePercent(score: number | null | undefined): number | null {
  if (typeof score !== 'number' || !Number.isFinite(score)) return null;
  return Math.max(0, Math.min(100, score <= 10 ? score * 10 : score));
}

function rawCandidateScorePercent(candidate: CandidateScore | null | undefined): number | null {
  if (!candidate) return null;
  if (typeof candidate.absoluteScore === 'number' && Number.isFinite(candidate.absoluteScore)) {
    return Math.max(0, Math.min(100, candidate.absoluteScore));
  }
  if (typeof candidate.scorePercent === 'number' && Number.isFinite(candidate.scorePercent)) {
    return Math.max(0, Math.min(100, candidate.scorePercent));
  }
  return normalizeScorePercent(candidate.score);
}

function candidateHasFallbackReason(candidate: CandidateScore | null | undefined): boolean {
  return Boolean(candidate?.llmFallbackReason || candidate?.qualityFallbackReason);
}

function isCandidateNotScored(candidate: CandidateScore | null | undefined): boolean {
  if (!candidate) return false;
  if (candidate.scoreStatus === 'not_scored') return true;
  const scorePercent = rawCandidateScorePercent(candidate);
  return candidateHasFallbackReason(candidate) && scorePercent !== null && scorePercent <= 1;
}

function getCandidateNotScoredReason(candidate: CandidateScore | null | undefined): string | null {
  if (!isCandidateNotScored(candidate)) return null;
  return candidate?.qualityFallbackReason ?? candidate?.llmFallbackReason ?? 'The evaluator did not return a usable score.';
}

function candidateScorePercent(candidate: CandidateScore | null | undefined): number | null {
  if (isCandidateNotScored(candidate)) return null;
  return rawCandidateScorePercent(candidate);
}

const HARD_APPROVAL_RISK_FLAGS = new Set<EvaluationRiskFlag>([
  'empty_translation',
  'source_copy',
  'english_dominant',
  'mixed_language',
  'format_mismatch',
  'literal_mistranslation',
  'grounding_hallucination',
]);

function hasBlockingRisk(candidate: CandidateScore | null | undefined): boolean {
  if (!candidate) return false;
  return (candidate.riskFlags ?? []).some((flag) => HARD_APPROVAL_RISK_FLAGS.has(flag));
}

function hasTrustedRagAutoApproveEvidence(candidate: CandidateScore): boolean {
  if (isCandidateNotScored(candidate)) return false;
  const evidenceSummary = candidate.ragEvidenceSummary?.toLowerCase() ?? '';
  const warnings = candidate.evidenceWarnings ?? [];
  return (
    candidate.ragTrustLevel === 'high' &&
    candidate.contextCompleteness !== 'degraded_review_required' &&
    evidenceSummary.includes('approved_memory') &&
    !warnings.includes('reference_only_context') &&
    !warnings.includes('no_approved_memory_evidence') &&
    !warnings.includes('stale_score')
  );
}

function isSafeAutoApprovalCandidate(candidate: CandidateScore, policy?: WorkspaceAutoApprovePolicy): boolean {
  if (isCandidateNotScored(candidate)) return false;
  const scorePercent = candidateScorePercent(candidate) ?? 0;
  const baseSafe =
    scorePercent >= env.AUTO_APPROVE_MIN_SCORE_PERCENT &&
    !hasBlockingRisk(candidate) &&
    candidate.languageStatus === 'vietnamese' &&
    candidate.formatStatus === 'pass';

  if (!baseSafe) return false;
  if (policy === 'trusted_rag_evidence') {
    return hasTrustedRagAutoApproveEvidence(candidate);
  }

  return true;
}

function isForceApprovalEligibleCandidate(candidate: CandidateScore): boolean {
  if (isCandidateNotScored(candidate)) return false;
  const scorePercent = candidateScorePercent(candidate) ?? 0;
  return (
    scorePercent >= FORCE_APPROVE_MIN_SCORE_PERCENT &&
    !hasBlockingRisk(candidate) &&
    candidate.languageStatus === 'vietnamese' &&
    candidate.formatStatus === 'pass'
  );
}

function isExplicitApprovalCandidate(candidate: CandidateScore): boolean {
  return isForceApprovalEligibleCandidate(candidate);
}

function isApprovalCandidateForMode(
  candidate: CandidateScore,
  policy: WorkspaceAutoApprovePolicy,
  approvalMode: WorkspaceApprovalMode
): boolean {
  return approvalMode === 'explicit_best'
    ? isExplicitApprovalCandidate(candidate)
    : isSafeAutoApprovalCandidate(candidate, policy);
}

function normalizeCandidateScores(value: unknown): CandidateScore[] {
  if (!Array.isArray(value)) return [];
  return value.filter((candidate): candidate is CandidateScore => {
    if (!candidate || typeof candidate !== 'object') return false;
    const record = candidate as Partial<CandidateScore>;
    return typeof record.text === 'string' && typeof record.score === 'number';
  });
}

function rankCandidateScores(scores: CandidateScore[]): CandidateScore[] {
  return [...scores]
    .sort(
      (left, right) =>
        (candidateScorePercent(right) ?? 0) - (candidateScorePercent(left) ?? 0) ||
        left.text.localeCompare(right.text)
    )
    .map((candidate, index) => ({
      ...candidate,
      rank: index + 1,
      relativeRank: index + 1,
    }));
}

function getCandidateScoreSummary(scores: CandidateScore[]): {
  confidenceScore: number | null;
  evaluationReason: string | null;
} {
  const best = rankCandidateScores(scores).find((candidate) => !isCandidateNotScored(candidate));
  return {
    confidenceScore: best?.score ?? null,
    evaluationReason: best?.reasoning ?? null,
  };
}

function getCandidateBlockedReason(candidate: CandidateScore): string | null {
  const flags = candidate.riskFlags ?? [];
  if (flags.includes('empty_translation')) return 'Translation is empty.';
  if (flags.includes('source_copy')) return 'Candidate copies the English source instead of translating it.';
  if (flags.includes('english_dominant')) return 'Candidate is still mostly English.';
  if (flags.includes('mixed_language')) return 'Candidate mixes too much English with Vietnamese.';
  if (flags.includes('format_mismatch')) return 'Candidate changes required Sims 4 tags, placeholders, § literals, separators, or line breaks.';
  if (flags.includes('literal_mistranslation')) return 'Candidate uses a literal translation that changes the intended meaning.';
  if (flags.includes('grounding_hallucination')) return 'Evaluator reasoning cites translated text that is not present in the candidate.';
  if (flags.includes('close_tie')) return 'Multiple high-scoring options are too close; manual review is required.';
  if (candidate.contextCompleteness === 'degraded_review_required') {
    return 'RAG context is degraded and requires manual review before auto-approve.';
  }
  if (candidate.formatStatus && candidate.formatStatus !== 'pass') return 'Candidate formatting needs manual review.';
  return null;
}

function getCandidateBlockedReasonForPolicy(
  candidate: CandidateScore,
  policy: WorkspaceAutoApprovePolicy
): string | null {
  const baseReason = getCandidateBlockedReason(candidate);
  if (baseReason) return baseReason;
  if (policy === 'trusted_rag_evidence' && !hasTrustedRagAutoApproveEvidence(candidate)) {
    return 'Trusted RAG mode requires strong approved-memory evidence; dictionary, cross-locale, or unapproved candidate context is reference-only.';
  }
  return null;
}

function withoutCloseTie(flags: EvaluationRiskFlag[] | undefined): EvaluationRiskFlag[] {
  return (flags ?? []).filter((flag) => flag !== 'close_tie');
}

function withCloseTie(flags: EvaluationRiskFlag[] | undefined): EvaluationRiskFlag[] {
  const clean = withoutCloseTie(flags);
  return clean.includes('close_tie') ? clean : [...clean, 'close_tie'];
}

export {
  env,
  LEGACY_HARD_BLOCKERS,
  legacyBestScored,
  legacyHasHardBlockerPlain,
  legacyHasHardBlockerStringified,
  legacyIsNotScored,
  legacyNormalizeCandidateScores,
  legacyScorePercent,
  candidateScorePercent as legacyServiceCandidateScorePercent,
  getCandidateBlockedReasonForPolicy as legacyServiceGetCandidateBlockedReasonForPolicy,
  getCandidateNotScoredReason as legacyServiceGetCandidateNotScoredReason,
  getCandidateScoreSummary as legacyServiceGetCandidateScoreSummary,
  isApprovalCandidateForMode as legacyServiceIsApprovalCandidateForMode,
  isCandidateNotScored as legacyServiceIsCandidateNotScored,
  isForceApprovalEligibleCandidate as legacyServiceIsForceApprovalEligibleCandidate,
  isSafeAutoApprovalCandidate as legacyIsSafeAutoApprovalCandidate,
  normalizeCandidateScores as legacyServiceNormalizeCandidateScores,
  rankCandidateScores as legacyServiceRankCandidateScores,
  withCloseTie as legacyServiceWithCloseTie,
};
