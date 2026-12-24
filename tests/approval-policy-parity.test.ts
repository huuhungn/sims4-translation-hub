import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  HARD_APPROVAL_RISK_FLAGS,
  hasBlockingRisk,
  hasTrustedRagAutoApproveEvidence,
  candidateScorePercent,
  isApprovalCandidateForMode,
  isCandidateNotScored,
  isForceApprovalEligibleCandidate,
  isSafeAutoApprovalCandidate,
  RECOMMENDED_SCORE_PERCENT,
  type WorkspaceAutoApprovePolicy,
} from '../domain/approval-policy/auto-approval';
import {
  bestScored,
  HARD_BLOCKERS,
  hasHardBlocker,
  isNotScored,
  normalizeCandidateScores,
  scorePercent,
} from '../domain/approval-policy/ops-guards';
import type { CandidateScore, EvaluationRiskFlag } from '../types';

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

const FLAG_SETS: EvaluationRiskFlag[][] = [
  [],
  ['close_tie'],
  ...[...HARD_APPROVAL_RISK_FLAGS].map((flag) => [flag]),
  ['close_tie', 'literal_mistranslation'],
];
const SCORE_SHAPES: Partial<CandidateScore>[] = [
  { score: 9.6 },
  { score: 9.4 },
  { score: 96 },
  { score: 84 },
  { score: 0.5, llmFallbackReason: 'timeout' },
  { score: 50, qualityFallbackReason: 'retry' },
  { score: 9, absoluteScore: 99 },
  { score: 9, scorePercent: 95 },
  { score: 9.9, scoreStatus: 'not_scored' },
  { score: 9.9, absoluteScore: Number.NaN, scorePercent: 85 },
];
const LANGUAGE_STATUSES = ['vietnamese', 'mixed', 'english', 'source_copy', undefined] as const;
const FORMAT_STATUSES = ['pass', 'mismatch', undefined] as const;
const RAG_SHAPES: Partial<CandidateScore>[] = [
  {},
  { ragTrustLevel: 'high', ragEvidenceSummary: 'approved_memory x2', contextCompleteness: 'complete' },
  { ragTrustLevel: 'high', ragEvidenceSummary: 'approved_memory', evidenceWarnings: ['stale_score'] },
];

function fixtures(): CandidateScore[] {
  const rows: CandidateScore[] = [];
  let n = 0;
  for (const riskFlags of FLAG_SETS)
    for (const shape of SCORE_SHAPES)
      for (const languageStatus of LANGUAGE_STATUSES)
        for (const formatStatus of FORMAT_STATUSES)
          for (const rag of RAG_SHAPES) {
            n += 1;
            rows.push({ id: `S-${n}`, text: `t${n}`, reasoning: '', rank: 1, score: 0, riskFlags, languageStatus, formatStatus, ...shape, ...rag });
          }
  return rows;
}

test('the shared script guards match every legacy script copy on the fixtures', () => {
  const rows = fixtures();
  assert.ok(rows.length > 2000);
  for (const row of rows) {
    assert.equal(scorePercent(row), legacyScorePercent(row), row.id);
    assert.equal(isNotScored(row), legacyIsNotScored(row), row.id);
    assert.equal(hasHardBlocker(row), legacyHasHardBlockerStringified(row), row.id);
    assert.equal(hasHardBlocker(row), legacyHasHardBlockerPlain(row), row.id);
  }
  for (let start = 0; start < rows.length; start += 7) {
    const group = rows.slice(start, start + 7);
    assert.equal(bestScored(group), legacyBestScored(group));
  }
  const raw: unknown[] = [...rows.slice(0, 50), { text: 'no id', score: 9 }, { id: 'x', text: 'no score' }, null, 'text'];
  assert.deepEqual(normalizeCandidateScores(raw), legacyNormalizeCandidateScores(raw));
  assert.deepEqual(normalizeCandidateScores('not an array'), []);
});

test('the shared hard blockers are the legacy script set minus the never-emitted glossary_locked_missing', () => {
  assert.deepEqual(
    [...HARD_BLOCKERS].sort(),
    [...LEGACY_HARD_BLOCKERS].filter((flag) => flag !== 'glossary_locked_missing').sort()
  );
  // SPEC default answer 8: the W0-06 scan found no persisted score with this flag, so dropping it selects nothing new.
  const legacyOnly = { id: 'G', text: 'x', reasoning: '', rank: 1, score: 9.6, riskFlags: ['glossary_locked_missing'] } as unknown as CandidateScore;
  assert.equal(legacyHasHardBlockerPlain(legacyOnly), true);
  assert.equal(hasHardBlocker(legacyOnly), false);
});

test('the domain auto-approval predicate with the threshold passed matches the env-reading service copy', () => {
  for (const row of fixtures()) {
    for (const policy of [undefined, 'bootstrap_auto_approved', 'trusted_rag_evidence'] as const) {
      const legacy = legacyIsSafeAutoApprovalCandidate(row, policy);
      assert.equal(isSafeAutoApprovalCandidate(row, env.AUTO_APPROVE_MIN_SCORE_PERCENT, policy), legacy, row.id);
      if (policy) {
        assert.equal(isApprovalCandidateForMode(row, policy, 'strict_auto', env.AUTO_APPROVE_MIN_SCORE_PERCENT), legacy, row.id);
        assert.equal(
          isApprovalCandidateForMode(row, policy, 'explicit_best', env.AUTO_APPROVE_MIN_SCORE_PERCENT),
          isForceApprovalEligibleCandidate(row),
          row.id
        );
      }
    }
  }
  const at96 = { id: 'T', text: 'x', reasoning: '', rank: 1, score: 96, languageStatus: 'vietnamese', formatStatus: 'pass' } as CandidateScore;
  assert.equal(isSafeAutoApprovalCandidate(at96, 95), true);
  assert.equal(isSafeAutoApprovalCandidate(at96, 97), false);
});

test('the workspace page and the service share one recommended score threshold', () => {
  assert.equal(RECOMMENDED_SCORE_PERCENT, 95);
});
