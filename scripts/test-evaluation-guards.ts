import assert from 'node:assert/strict';

process.env.SKIP_ENV_VALIDATION = '1';
process.env.AUTO_APPROVE_MIN_SCORE_PERCENT = '95';

async function main() {
  const {
    applyCandidateCloseTiePolicy,
    finalizeCandidateEvaluation,
    inspectTranslationCandidate,
  } = await import('../services/evaluation.service');
  const {
    compareProtectedSyntax,
    repairGeneratedProtectedSyntax,
  } = await import('../lib/protected-syntax');

  const source =
    'You can review this information and helpful <b>Lessons</b> any time from the <b>Help Center</b> button!';
  const goodVietnamese =
    'Ban co the xem lai thong tin nay va cac <b>Bai Hoc</b> huu ich bat cu luc nao tu nut <b>Trung Tam Tro Giup</b>!';

  const perfectDraft = {
    score: 10,
    rubric: {
      meaningAccuracy: 100,
      vietnameseNaturalness: 100,
      terminologyConsistency: 100,
      simsTone: 100,
      formatIntegrity: 100,
      contextFit: 100,
    },
    reasoning: 'LLM draft score.',
  };

  const sourceCopy = finalizeCandidateEvaluation(source, source, perfectDraft);
  assert.equal(sourceCopy.languageStatus, 'source_copy');
  assert.equal(sourceCopy.formatStatus, 'pass');
  assert.ok(sourceCopy.riskFlags.includes('source_copy'));
  assert.ok(sourceCopy.scorePercent <= 20);
  assert.equal(sourceCopy.autoApproveEligible, false);

  const safeVietnamese = finalizeCandidateEvaluation(source, goodVietnamese, perfectDraft);
  assert.equal(safeVietnamese.languageStatus, 'vietnamese');
  assert.equal(safeVietnamese.formatStatus, 'pass');
  assert.deepEqual(safeVietnamese.riskFlags, []);
  assert.equal(safeVietnamese.scorePercent, 100);
  assert.equal(safeVietnamese.autoApproveEligible, true);

  const formatMismatch = finalizeCandidateEvaluation(
    source,
    'Ban co the xem lai thong tin nay va cac Bai Hoc huu ich bat cu luc nao tu nut Trung Tam Tro Giup!',
    perfectDraft
  );
  assert.equal(formatMismatch.formatStatus, 'mismatch');
  assert.ok(formatMismatch.riskFlags.includes('format_mismatch'));
  assert.ok(formatMismatch.scorePercent <= 50);
  assert.equal(formatMismatch.autoApproveEligible, false);

  const safety = inspectTranslationCandidate(source, goodVietnamese);
  assert.deepEqual(safety.tags.source, ['<b>', '</b>', '<b>', '</b>']);
  assert.deepEqual(safety.tags.candidate, ['<b>', '</b>', '<b>', '</b>']);

  const simsCurrencySource = 'You need §2,000 to buy this item.';
  const simsCurrencySafe = 'Ban can §2,000 de mua vat pham nay.';
  const simsCurrencyBroken = 'Ban can ?2,000 de mua vat pham nay.';
  const repairedCurrency = repairGeneratedProtectedSyntax(simsCurrencySource, simsCurrencyBroken);
  assert.equal(repairedCurrency.changed, true);
  assert.equal(repairedCurrency.text, simsCurrencySafe);
  assert.equal(repairedCurrency.comparison.matches, true);

  const brokenCurrencyScore = finalizeCandidateEvaluation(simsCurrencySource, simsCurrencyBroken, perfectDraft);
  assert.equal(brokenCurrencyScore.formatStatus, 'mismatch');
  assert.ok(brokenCurrencyScore.riskFlags.includes('format_mismatch'));
  assert.ok(brokenCurrencyScore.scorePercent <= 50);

  const protectedSequence = compareProtectedSyntax(
    'Hello {0.SimFirstName}, buy <b>§2,000</b> now.',
    'Xin chao {0.SimFirstName}, mua <b>§2,000</b> ngay.'
  );
  assert.equal(protectedSequence.matches, true);
  assert.deepEqual(protectedSequence.simsLiterals.source, ['§2,000']);

  const tiedScores = applyCandidateCloseTiePolicy([
    {
      id: 'A',
      text: goodVietnamese,
      score: 10,
      scorePercent: 100,
      reasoning: 'Excellent.',
      rank: 1,
      riskFlags: [],
      languageStatus: 'vietnamese',
      formatStatus: 'pass',
      autoApproveEligible: true,
      autoApproveBlockedReason: null,
    },
    {
      id: 'B',
      text: 'Ban co the xem lai thong tin nay va cac <b>Bai Hoc</b> huu ich bat cu luc nao tu <b>Trung Tam Tro Giup</b>!',
      score: 9.8,
      scorePercent: 98,
      reasoning: 'Also excellent.',
      rank: 2,
      riskFlags: [],
      languageStatus: 'vietnamese',
      formatStatus: 'pass',
      autoApproveEligible: true,
      autoApproveBlockedReason: null,
    },
  ]);
  assert.equal(tiedScores[0].autoApproveEligible, false);
  assert.equal(tiedScores[1].autoApproveEligible, false);
  assert.ok(tiedScores[0].riskFlags?.includes('close_tie'));
  assert.ok(tiedScores[1].riskFlags?.includes('close_tie'));

  console.log('evaluation guard tests passed');
}

void main();
