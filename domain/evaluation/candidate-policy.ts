import type { CandidateScore } from '@/types';
import { clampPercent } from './known-term-policies';

function getCandidateScorePercent(candidate: CandidateScore): number {
  if (candidate.scoreStatus === 'not_scored') return 0;
  return clampPercent(candidate.absoluteScore ?? candidate.scorePercent ?? candidate.score * 10);
}

export { getCandidateScorePercent };
