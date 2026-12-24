import {
  candidateScorePercent,
  hasBlockingRisk,
  hasTrustedRagAutoApproveEvidence,
  isCandidateNotScored,
  type WorkspaceAutoApprovePolicy,
} from '../../../domain/approval-policy/auto-approval';
import type { CandidateScore } from '../../../types';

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

// The service copy read env.AUTO_APPROVE_MIN_SCORE_PERCENT; the stand-in object keeps its body verbatim.
const env = { AUTO_APPROVE_MIN_SCORE_PERCENT: 95 };
function legacyIsSafeAutoApprovalCandidate(candidate: CandidateScore, policy?: WorkspaceAutoApprovePolicy): boolean {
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

export {
  env,
  LEGACY_HARD_BLOCKERS,
  legacyBestScored,
  legacyHasHardBlockerPlain,
  legacyHasHardBlockerStringified,
  legacyIsNotScored,
  legacyIsSafeAutoApprovalCandidate,
  legacyNormalizeCandidateScores,
  legacyScorePercent,
};
