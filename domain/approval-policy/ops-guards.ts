import type { CandidateScore } from '@/types';
import { HARD_APPROVAL_RISK_FLAGS } from './auto-approval';

// The service's hard approval risk flags. The scripts' old copy also listed 'glossary_locked_missing', which no
// code emits and no persisted score carries (W0-06 fact, SPEC default answer 8), so it is dropped.
const HARD_BLOCKERS: ReadonlySet<string> = HARD_APPROVAL_RISK_FLAGS;

// Unlike the service normalizer in ./auto-approval, this one also requires a string `id`.
function normalizeCandidateScores(value: unknown): CandidateScore[] {
  if (!Array.isArray(value)) return [];
  return value.filter((score): score is CandidateScore => {
    if (!score || typeof score !== 'object') return false;
    const record = score as Partial<CandidateScore>;
    return typeof record.id === 'string' && typeof record.text === 'string' && typeof record.score === 'number';
  });
}

function scorePercent(score: CandidateScore): number | null {
  if (score.scoreStatus === 'not_scored') return null;
  if (typeof score.absoluteScore === 'number' && Number.isFinite(score.absoluteScore)) return score.absoluteScore;
  if (typeof score.scorePercent === 'number' && Number.isFinite(score.scorePercent)) return score.scorePercent;
  if (typeof score.score === 'number' && Number.isFinite(score.score)) return score.score <= 10 ? score.score * 10 : score.score;
  return null;
}

function isNotScored(score: CandidateScore): boolean {
  const rawScore = scorePercent({ ...score, scoreStatus: 'scored' });
  return score.scoreStatus === 'not_scored' ||
    (Boolean(score.llmFallbackReason || score.qualityFallbackReason) && rawScore !== null && rawScore <= 1);
}

function hasHardBlocker(score: CandidateScore): boolean {
  if ((score.riskFlags ?? []).some((flag) => HARD_BLOCKERS.has(String(flag)))) return true;
  if (score.formatStatus === 'mismatch') return true;
  return score.languageStatus === 'english' || score.languageStatus === 'source_copy';
}

function bestScored(scores: CandidateScore[]): CandidateScore | null {
  return [...scores]
    .filter((score) => !isNotScored(score))
    .sort((left, right) => (scorePercent(right) ?? -1) - (scorePercent(left) ?? -1))[0] ?? null;
}

export { HARD_BLOCKERS, normalizeCandidateScores, scorePercent, isNotScored, hasHardBlocker, bestScored };
