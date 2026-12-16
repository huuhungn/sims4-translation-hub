import type { CandidateScore } from '@/types';

export const EVALUATION_VERSION = 'sims4-eval-v3.0';

export type EvaluationFreshnessContext = {
  evaluationVersion: string;
  promptHash: string;
  modelName: string;
};

export function isCandidateScoreStale(
  candidate: CandidateScore | null | undefined,
  freshness: EvaluationFreshnessContext | null
): boolean {
  if (!candidate) return false;
  if (!candidate.evaluationVersion || candidate.evaluationVersion !== EVALUATION_VERSION) return true;
  if (!freshness) return false;
  if (!candidate.promptHash || candidate.promptHash !== freshness.promptHash) return true;
  if (!candidate.modelName || candidate.modelName !== freshness.modelName) return true;
  return false;
}
