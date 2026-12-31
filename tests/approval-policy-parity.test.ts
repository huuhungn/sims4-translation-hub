import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  candidateScorePercent,
  getCandidateBlockedReasonForPolicy,
  getCandidateNotScoredReason,
  getCandidateScoreSummary,
  HARD_APPROVAL_RISK_FLAGS,
  isApprovalCandidateForMode,
  isCandidateNotScored,
  isForceApprovalEligibleCandidate,
  isSafeAutoApprovalCandidate,
  normalizeCandidateScores as normalizeServiceCandidateScores,
  rankCandidateScores,
  RECOMMENDED_SCORE_PERCENT,
  withCloseTie,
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
// Frozen copies of the deleted script and service code (origin/main 0a10b61), kept as a fixture.
import {
  env,
  LEGACY_HARD_BLOCKERS,
  legacyBestScored,
  legacyHasHardBlockerPlain,
  legacyHasHardBlockerStringified,
  legacyIsNotScored,
  legacyIsSafeAutoApprovalCandidate,
  legacyNormalizeCandidateScores,
  legacyScorePercent,
  legacyServiceCandidateScorePercent,
  legacyServiceGetCandidateBlockedReasonForPolicy,
  legacyServiceGetCandidateNotScoredReason,
  legacyServiceGetCandidateScoreSummary,
  legacyServiceIsApprovalCandidateForMode,
  legacyServiceIsCandidateNotScored,
  legacyServiceIsForceApprovalEligibleCandidate,
  legacyServiceNormalizeCandidateScores,
  legacyServiceRankCandidateScores,
  legacyServiceWithCloseTie,
} from './fixtures/approval-policy/legacy-copies';

// W11-05a added `mqm_critical` after the copies were frozen; the last test covers it.
const FROZEN_HARD_FLAGS = [...HARD_APPROVAL_RISK_FLAGS].filter((flag) => flag !== 'mqm_critical');
const FLAG_SETS: EvaluationRiskFlag[][] = [
  [],
  ['close_tie'],
  ...FROZEN_HARD_FLAGS.map((flag) => [flag]),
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
    [...HARD_BLOCKERS].filter((flag) => flag !== 'mqm_critical').sort(),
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
          legacyServiceIsApprovalCandidateForMode(row, policy, 'explicit_best'),
          row.id
        );
      }
    }
  }
  const at96 = { id: 'T', text: 'x', reasoning: '', rank: 1, score: 96, languageStatus: 'vietnamese', formatStatus: 'pass' } as CandidateScore;
  assert.equal(isSafeAutoApprovalCandidate(at96, 95), true);
  assert.equal(isSafeAutoApprovalCandidate(at96, 97), false);
});

test('the moved service score, ranking and blocked-reason helpers match the frozen service copies', () => {
  const rows = fixtures();
  for (const row of rows) {
    assert.equal(candidateScorePercent(row), legacyServiceCandidateScorePercent(row), row.id);
    assert.equal(isCandidateNotScored(row), legacyServiceIsCandidateNotScored(row), row.id);
    assert.equal(getCandidateNotScoredReason(row), legacyServiceGetCandidateNotScoredReason(row), row.id);
    assert.equal(isForceApprovalEligibleCandidate(row), legacyServiceIsForceApprovalEligibleCandidate(row), row.id);
    assert.deepEqual(withCloseTie(row.riskFlags), legacyServiceWithCloseTie(row.riskFlags), row.id);
    for (const policy of ['bootstrap_auto_approved', 'trusted_rag_evidence'] as const) {
      assert.equal(getCandidateBlockedReasonForPolicy(row, policy), legacyServiceGetCandidateBlockedReasonForPolicy(row, policy), row.id);
    }
  }
  for (let start = 0; start < rows.length; start += 7) {
    const group = rows.slice(start, start + 7);
    assert.deepEqual(rankCandidateScores(group), legacyServiceRankCandidateScores(group));
    assert.deepEqual(getCandidateScoreSummary(group), legacyServiceGetCandidateScoreSummary(group));
  }
  const raw: unknown[] = [...rows.slice(0, 50), { text: 'no id', score: 9 }, { id: 'x', text: 'no score' }, null, 'text'];
  assert.deepEqual(normalizeServiceCandidateScores(raw), legacyServiceNormalizeCandidateScores(raw));
});

test('mqm_critical blocks strict, forced and script approval; minor and major errors do not', () => {
  const score = (riskFlags: EvaluationRiskFlag[]): CandidateScore => ({
    id: 'M', text: 'x', reasoning: '', rank: 1, score: 99, languageStatus: 'vietnamese', formatStatus: 'pass', riskFlags,
    mqmErrors: [{ category: 'accuracy', severity: riskFlags.length ? 'critical' : 'major' }],
  });
  for (const [candidate, allowed] of [[score([]), true], [score(['mqm_critical']), false]] as const) {
    assert.equal(isSafeAutoApprovalCandidate(candidate, 95), allowed);
    assert.equal(isForceApprovalEligibleCandidate(candidate), allowed);
    assert.equal(hasHardBlocker(candidate), !allowed);
    assert.equal(getCandidateBlockedReasonForPolicy(candidate, 'bootstrap_auto_approved') === null, allowed);
  }
});

test('the workspace page and the service share one recommended score threshold', () => {
  assert.equal(RECOMMENDED_SCORE_PERCENT, 95);
});
