import type { CandidateScore } from '@/types';

const PET_CLASSIFIER_REGEX = /^\s*(?:Ch\u00f3|M\u00e8o)(?=\s|$)/iu;

function compact(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function normalizeComparableLabel(value: string): string {
  return compact(value)
    .toLocaleLowerCase('en-US')
    .replace(/[^\p{Script=Latin}\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{Number}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function scorePercent(score: CandidateScore): number | null {
  if (score.scoreStatus === 'not_scored') return null;
  if (typeof score.absoluteScore === 'number' && Number.isFinite(score.absoluteScore)) return score.absoluteScore;
  if (typeof score.scorePercent === 'number' && Number.isFinite(score.scorePercent)) return score.scorePercent;
  if (typeof score.score === 'number' && Number.isFinite(score.score)) return score.score <= 10 ? score.score * 10 : score.score;
  return null;
}

function looksLikeShortLatinLabel(value: string): boolean {
  const text = compact(value);
  if (!text || text.length > 96 || /[.!?;:]/.test(text)) return false;
  const words = text.match(/[\p{Script=Latin}][\p{Script=Latin}'\u2019.-]*/gu) ?? [];
  if (words.length === 0 || words.length > 7) return false;
  return words.every((word) => /^[A-Z0-9][A-Za-z0-9'\u2019.-]*$/.test(word) || /^(and|of|the|de|del)$/i.test(word));
}

function hasPetClassifier(value: string): boolean {
  return PET_CLASSIFIER_REGEX.test(value);
}

function isScoredUsableAlternative(score: CandidateScore): boolean {
  const percent = scorePercent(score);
  return percent !== null && percent >= 70 && score.formatStatus !== 'mismatch';
}

export const UNCHANGED_PET_BREED_AUTO_APPROVAL_DEFERRAL =
  'Unchanged English pet breed label has a usable Ch\u00f3/M\u00e8o candidate; defer unattended approval.';

export function shouldDeferUnchangedPetBreedAutoApproval(input: {
  sourceText: string;
  bestCandidate: CandidateScore | null | undefined;
  candidateScores: CandidateScore[];
}): boolean {
  const best = input.bestCandidate;
  if (!best || best.autoApproveEligible !== true) return false;
  if (!looksLikeShortLatinLabel(input.sourceText)) return false;
  if (hasPetClassifier(best.text)) return false;
  if (normalizeComparableLabel(best.text) !== normalizeComparableLabel(input.sourceText)) return false;

  return input.candidateScores.some((candidate) =>
    candidate.id !== best.id &&
    hasPetClassifier(candidate.text) &&
    isScoredUsableAlternative(candidate)
  );
}
