import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { CandidateScore } from '../types';

process.env.SKIP_ENV_VALIDATION = '1';

async function main() {
  const {
    classifyApprovedQualityRow,
    isApprovedQualityGlossaryEntryRelevantForSource,
    parseSweepArgs,
    shouldDowngradeApprovedLanguageGuard,
  } = await import('./ops/approved-quality-sweep');
  const {
    isFallbackScoreNeedingReevaluation,
    parseReevaluateFallbackArgs,
  } = await import('./ops/reevaluate-fallback-scores');

  const freshness = {
    evaluationVersion: 'sims4-eval-v3.0',
    promptHash: 'active-prompt',
    modelName: 'gemma4:latest',
  };

  const sourceCopy = classifyApprovedQualityRow({
    row: {
      id: 1,
      projectId: null,
      sourceScopeKey: 'BASE_GAME',
      dlcTag: null,
      englishText: 'Create a Sim and customize their personality before moving into the neighborhood.',
      vietnameseText: 'Create a Sim and customize their personality before moving into the neighborhood.',
      candidateScores: null,
    },
    glossaryEntries: [],
    freshness,
  });
  assert.equal(sourceCopy.severity, 'severe');
  assert.ok(sourceCopy.severeReasons.includes('source_copy'));
  assert.equal(sourceCopy.needsRepair, true);

  const shortProperLabel = classifyApprovedQualityRow({
    row: {
      id: 11,
      projectId: null,
      sourceScopeKey: 'BASE_GAME',
      dlcTag: null,
      englishText: 'Bull Terrier',
      vietnameseText: 'Chó Bull Terrier',
      candidateScores: null,
    },
    glossaryEntries: [],
    freshness,
  });
  assert.equal(shortProperLabel.severity, 'warning');
  assert.ok(shortProperLabel.warningReasons.includes('english_dominant'));
  assert.equal(shortProperLabel.needsRepair, false);

  const mixedWithVietnameseSignal = classifyApprovedQualityRow({
    row: {
      id: 12,
      projectId: null,
      sourceScopeKey: 'BASE_GAME',
      dlcTag: null,
      englishText: 'Amethyst is composed of equal parts Oxypin and Volenton.',
      vietnameseText: 'Thạch anh tím được cấu thành từ Oxypin và Volenton với tỷ lệ bằng nhau.',
      candidateScores: null,
    },
    glossaryEntries: [],
    freshness,
  });
  assert.equal(mixedWithVietnameseSignal.severity, 'warning');
  assert.ok(mixedWithVietnameseSignal.warningReasons.includes('mixed_language'));
  assert.equal(mixedWithVietnameseSignal.needsRepair, false);

  const uiLoanwordLabel = classifyApprovedQualityRow({
    row: {
      id: 13,
      projectId: null,
      sourceScopeKey: 'BASE_GAME',
      dlcTag: null,
      englishText: 'Rotate Camera',
      vietnameseText: 'Xoay Camera',
      candidateScores: null,
    },
    glossaryEntries: [],
    freshness,
  });
  assert.equal(uiLoanwordLabel.severity, 'warning');
  assert.ok(uiLoanwordLabel.warningReasons.includes('mixed_language'));
  assert.equal(uiLoanwordLabel.needsRepair, false);

  const preservedDrinkName = classifyApprovedQualityRow({
    row: {
      id: 14,
      projectId: null,
      sourceScopeKey: 'BASE_GAME',
      dlcTag: null,
      englishText: 'Make Granny Smash',
      vietnameseText: 'Pha Granny Smash',
      candidateScores: null,
    },
    glossaryEntries: [],
    freshness,
  });
  assert.equal(preservedDrinkName.severity, 'warning');
  assert.equal(preservedDrinkName.needsRepair, false);

  const stylizedNonsense = classifyApprovedQualityRow({
    row: {
      id: 15,
      projectId: null,
      sourceScopeKey: 'BASE_GAME',
      dlcTag: null,
      englishText: 'ERMAHGERD, TERKEN TERZ!',
      vietnameseText: 'ERMAHGERD, TERKEN TERZ!',
      candidateScores: null,
    },
    glossaryEntries: [],
    freshness,
  });
  assert.equal(stylizedNonsense.severity, 'warning');
  assert.ok(stylizedNonsense.warningReasons.includes('source_copy'));
  assert.equal(stylizedNonsense.needsRepair, false);

  const properNameCopy = classifyApprovedQualityRow({
    row: {
      id: 16,
      projectId: null,
      sourceScopeKey: 'BASE_GAME',
      dlcTag: null,
      englishText: 'Percy McSage',
      vietnameseText: 'Percy McSage',
      candidateScores: null,
    },
    glossaryEntries: [],
    freshness,
  });
  assert.equal(properNameCopy.severity, 'warning');
  assert.ok(properNameCopy.warningReasons.includes('source_copy'));
  assert.equal(properNameCopy.needsRepair, false);

  const protectedMismatch = classifyApprovedQualityRow({
    row: {
      id: 2,
      projectId: null,
      sourceScopeKey: 'BASE_GAME',
      dlcTag: null,
      englishText: '<b>Hello {0.SimFirstName}</b>',
      vietnameseText: 'Xin chào Sim',
      candidateScores: null,
    },
    glossaryEntries: [],
    freshness,
  });
  assert.equal(protectedMismatch.severity, 'severe');
  assert.ok(protectedMismatch.severeReasons.includes('protected_syntax_mismatch'));

  const glossaryMissing = classifyApprovedQualityRow({
    row: {
      id: 3,
      projectId: null,
      sourceScopeKey: 'BASE_GAME',
      dlcTag: null,
      englishText: 'Trait unlocked',
      vietnameseText: 'Đã mở khóa Trait',
      candidateScores: null,
    },
    glossaryEntries: [
      {
        englishTerm: 'Trait',
        vietnameseTerm: 'Đặc Điểm',
        isLocked: true,
      },
    ],
    freshness,
  });
  assert.equal(glossaryMissing.severity, 'severe');
  assert.ok(glossaryMissing.severeReasons.includes('locked_glossary_missing'));

  const sameAsSourceGlossaryMissing = classifyApprovedQualityRow({
    row: {
      id: 31,
      projectId: null,
      sourceScopeKey: 'BASE_GAME',
      dlcTag: null,
      englishText: 'These Sims are friends.',
      vietnameseText: 'Những Sim này là bạn bè.',
      candidateScores: null,
    },
    glossaryEntries: [
      {
        englishTerm: 'Sims',
        vietnameseTerm: 'Sims',
        isLocked: true,
      },
    ],
    freshness,
  });
  assert.equal(sameAsSourceGlossaryMissing.severity, 'warning');
  assert.ok(sameAsSourceGlossaryMissing.warningReasons.includes('locked_glossary_missing'));
  assert.equal(sameAsSourceGlossaryMissing.needsRepair, false);

  const needsVerbFalsePositive = classifyApprovedQualityRow({
    row: {
      id: 32,
      projectId: null,
      sourceScopeKey: 'BASE_GAME',
      dlcTag: null,
      englishText: 'Who needs weekends when you are this awesome?',
      vietnameseText: 'Ai can cuoi tuan khi ban tuyet voi nhu vay?',
      candidateScores: null,
    },
    glossaryEntries: [
      {
        englishTerm: 'Needs',
        vietnameseTerm: 'Nhu Cau',
        isLocked: true,
      },
    ],
    freshness,
  });
  assert.equal(needsVerbFalsePositive.severeReasons.includes('locked_glossary_missing'), false);
  assert.equal(needsVerbFalsePositive.needsRepair, false);

  const householdNamesFalsePositive = classifyApprovedQualityRow({
    row: {
      id: 33,
      projectId: null,
      sourceScopeKey: 'BASE_GAME',
      dlcTag: null,
      englishText: 'Some Sims become household names.',
      vietnameseText: 'Mot so Sim tro nen noi tieng khap moi nha.',
      candidateScores: null,
    },
    glossaryEntries: [
      {
        englishTerm: 'Household',
        vietnameseTerm: 'Ho Gia Dinh',
        isLocked: true,
      },
    ],
    freshness,
  });
  assert.equal(householdNamesFalsePositive.severeReasons.includes('locked_glossary_missing'), false);
  assert.equal(householdNamesFalsePositive.needsRepair, false);

  assert.equal(
    shouldDowngradeApprovedLanguageGuard({
      flag: 'mixed_language',
      sourceText: 'Pin Menu',
      targetText: 'Ghim Menu',
    }),
    true
  );
  assert.equal(
    shouldDowngradeApprovedLanguageGuard({
      flag: 'source_copy',
      sourceText: 'Create a Sim and customize their personality.',
      targetText: 'Create a Sim and customize their personality.',
    }),
    false
  );
  assert.equal(
    isApprovedQualityGlossaryEntryRelevantForSource('Someone needs to feed the cowplant.', {
      englishTerm: 'Needs',
    }),
    false
  );
  assert.equal(
    isApprovedQualityGlossaryEntryRelevantForSource('Open the Needs panel.', {
      englishTerm: 'Needs',
    }),
    true
  );

  const staleScore: CandidateScore = {
    id: 'approved-current',
    text: 'Xin chào',
    score: 9,
    rank: 1,
    reasoning: 'old',
    evaluationVersion: 'old-version',
    promptHash: 'old-prompt',
    modelName: 'old-model',
  };
  const stale = classifyApprovedQualityRow({
    row: {
      id: 4,
      projectId: null,
      sourceScopeKey: 'BASE_GAME',
      dlcTag: null,
      englishText: 'Hello',
      vietnameseText: 'Xin chào',
      candidateScores: [staleScore],
    },
    glossaryEntries: [],
    freshness,
  });
  assert.equal(stale.severity, 'warning');
  assert.ok(stale.warningReasons.includes('stale_candidate_score'));
  assert.equal(stale.needsRepair, false);

  const parsedDryRun = parseSweepArgs([]);
  assert.equal(parsedDryRun.dryRun, true);
  assert.equal(parsedDryRun.repair, false);
  assert.equal(parsedDryRun.repairLimit, 200);
  const parsedRepair = parseSweepArgs(['--repair', '--limit', '25', '--repair-limit', '5', '--chunk-size', '2']);
  assert.equal(parsedRepair.dryRun, false);
  assert.equal(parsedRepair.repair, true);
  assert.equal(parsedRepair.limit, 25);
  assert.equal(parsedRepair.repairLimit, 5);
  assert.equal(parsedRepair.chunkSize, 2);

  assert.equal(isFallbackScoreNeedingReevaluation({
    id: 'SUG-1',
    text: 'Xin chÃ o',
    score: 1,
    scorePercent: 1,
    absoluteScore: 1,
    rank: 1,
    reasoning: 'fallback',
    llmFallbackReason: 'Unable to parse workspace option batch evaluation output.',
  }), true);
  assert.equal(isFallbackScoreNeedingReevaluation({
    id: 'SUG-2',
    text: 'Xin chÃ o',
    score: 1,
    scoreStatus: 'not_scored',
    rank: 1,
    reasoning: 'fallback',
    qualityFallbackReason: 'retry needed',
  }), false);
  assert.equal(isFallbackScoreNeedingReevaluation({
    id: 'SUG-3',
    text: 'English copy',
    score: 1,
    scorePercent: 1,
    absoluteScore: 1,
    rank: 1,
    reasoning: 'real hard blocker',
    riskFlags: ['english_dominant'],
  }), false);
  const parsedFallbackDryRun = parseReevaluateFallbackArgs([]);
  assert.equal(parsedFallbackDryRun.dryRun, true);
  assert.equal(parsedFallbackDryRun.queue, false);
  assert.equal(parsedFallbackDryRun.chunkSize, 1);
  const parsedFallbackQueue = parseReevaluateFallbackArgs(['--queue', '--poll', '--mark-not-scored', '--limit', '96', '--chunk-size', '2', '--row-timeout-ms', '180000']);
  assert.equal(parsedFallbackQueue.dryRun, false);
  assert.equal(parsedFallbackQueue.queue, true);
  assert.equal(parsedFallbackQueue.poll, true);
  assert.equal(parsedFallbackQueue.markNotScored, true);
  assert.equal(parsedFallbackQueue.limit, 96);
  assert.equal(parsedFallbackQueue.chunkSize, 2);
  assert.equal(parsedFallbackQueue.rowTimeoutMs, 180000);

  const source = readFileSync('scripts/ops/approved-quality-sweep.ts', 'utf8');
  const fallbackSource = readFileSync('scripts/ops/reevaluate-fallback-scores.ts', 'utf8');
  assert.match(source, /function runEvaluationRepairPass/);
  assert.match(source, /const firstPass = await runEvaluationRepairPass/);
  assert.match(source, /const generationTargetIds = targetIds\.filter\(\(id\) => !approvedIds\.has\(id\)\)/);
  assert.match(source, /\/api\/workspace\/batch-translate/);
  assert.match(source, /\/api\/workspace\/evaluate/);
  assert.match(source, /autoApprove: true/);
  assert.match(source, /forceApprove: true/);
  assert.match(source, /evaluationMode: 'quality'/);
  assert.match(source, /Repair Details/);
  assert.doesNotMatch(source, /\.update\(translations\)/);
  assert.match(fallbackSource, /\/api\/workspace\/evaluate/);
  assert.match(fallbackSource, /autoApprove: false/);
  assert.match(fallbackSource, /forceApprove: false/);
  assert.match(fallbackSource, /evaluationMode: 'quality'/);
  assert.match(fallbackSource, /scoreStatus === 'not_scored'/);
  assert.match(fallbackSource, /markLegacyFallbackScoresNotScored/);
  assert.match(fallbackSource, /statusRows/);
  assert.match(fallbackSource, /'completed', 'failed', 'active', 'waiting', 'delayed'/);

  console.log('approved quality sweep tests passed.');
}

void main();
