import assert from 'node:assert/strict';
import { readModuleSource } from '../tests/_lib/module-source';
import type { CandidateScore } from '../types';
import type { ApprovedQualityFinding } from './ops/approved-quality-sweep';

process.env.SKIP_ENV_VALIDATION = '1';

async function main() {
  const {
    approvedRowsQuery,
    classifyApprovedQualityRow,
    isApprovedQualityGlossaryEntryRelevantForSource,
    parseSweepArgs,
    shouldDowngradeApprovedLanguageGuard,
  } = await import('./ops/approved-quality-sweep');
  const {
    isFallbackScoreNeedingReevaluation,
    parseReevaluateFallbackArgs,
  } = await import('./ops/reevaluate-fallback-scores');
  const {
    classifyApprovedWarningFinding,
    parseApprovedWarningReviewArgs,
  } = await import('./ops/approved-warning-review');
  const { hashSourceText } = await import('../domain/evaluation/freshness');

  const freshness = {
    evaluationVersion: 'sims4-eval-v3.0',
    promptHash: 'active-prompt',
    modelName: 'gemma4:latest',
  };
  const currentCandidateScore = (text: string): CandidateScore => ({
    id: 'approved-current',
    text,
    score: 9,
    rank: 1,
    reasoning: 'current',
    evaluationVersion: freshness.evaluationVersion,
    promptHash: freshness.promptHash,
    modelName: freshness.modelName,
  });
  const makeWarningFinding = (
    overrides: Partial<ApprovedQualityFinding> & Pick<ApprovedQualityFinding, 'reasons' | 'sourcePreview' | 'approvedPreview'>
  ): ApprovedQualityFinding => ({
    translationId: 999,
    severity: 'warning',
    severeReasons: [],
    warningReasons: overrides.reasons,
    languageStatus: 'mixed',
    formatStatus: 'ok',
    riskFlags: [],
    lockedMissing: [],
    autoApproveBlockedReason: null,
    staleCandidateScore: false,
    needsRepair: false,
    ...overrides,
  });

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
  assert.notEqual(shortProperLabel.severity, 'severe');
  assert.equal(shortProperLabel.warningReasons.includes('english_dominant'), false);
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
  assert.notEqual(mixedWithVietnameseSignal.severity, 'severe');
  assert.equal(mixedWithVietnameseSignal.warningReasons.includes('mixed_language'), false);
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
  assert.notEqual(uiLoanwordLabel.severity, 'severe');
  assert.equal(uiLoanwordLabel.warningReasons.includes('mixed_language'), false);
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
  assert.notEqual(properNameCopy.severity, 'severe');
  assert.equal(properNameCopy.warningReasons.includes('source_copy'), false);
  assert.equal(properNameCopy.needsRepair, false);

  const brandCollabTitleCopy = classifyApprovedQualityRow({
    row: {
      id: 17,
      projectId: null,
      sourceScopeKey: 'BASE_GAME',
      dlcTag: null,
      englishText: 'Moschino x The Sims',
      vietnameseText: 'Moschino x The Sims',
      candidateScores: null,
    },
    glossaryEntries: [],
    freshness,
  });
  assert.notEqual(brandCollabTitleCopy.severity, 'severe');
  assert.equal(brandCollabTitleCopy.warningReasons.includes('source_copy'), false);
  assert.equal(brandCollabTitleCopy.needsRepair, false);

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

  const findingOf = (englishText: string, vietnameseText: string) =>
    classifyApprovedQualityRow({
      row: { id: 90, projectId: null, sourceScopeKey: 'BASE_GAME', dlcTag: null, englishText, vietnameseText, candidateScores: null },
      glossaryEntries: [],
      freshness,
    });
  const reasonsOf = (englishText: string, vietnameseText: string) => findingOf(englishText, vietnameseText).reasons;
  // An English dash that the Vietnamese sentence leaves out is not a tag mismatch; a lost variable beside it is.
  assert.equal(
    reasonsOf('{0.SimFirstName} is home - at last.', 'Cuối cùng {0.SimFirstName} cũng đã về nhà.').includes('protected_syntax_mismatch'),
    false
  );
  assert.ok(reasonsOf('{0.SimFirstName} is home - at last.', 'Cuối cùng cũng đã về nhà.').includes('protected_syntax_mismatch'));
  for (const assetName of ['arrowGEN_01', 'InEP03/GameObjects/StreetDeco_EP03_ArtsQuarter_subway:Catalog', '(Debug) jig_3x3_solo_foalFrolic', 'barPro2x1_EP03GENportableLow placeholder description', 'pileSmallGENfish placeholder name']) {
    assert.equal(reasonsOf(assetName, assetName).includes('source_copy'), false, assetName);
  }
  for (const sentence of [
    'Open the front door',
    'Enter testing_cheats true in the cheat box to unlock every option.',
    'Follow @Sim_Lover99 for more decorating tips!',
    'Please enter a placeholder name',
  ]) {
    assert.ok(reasonsOf(sentence, sentence).includes('source_copy'), sentence);
  }
  // In a label the dash can be structure: still listed, as a warning.
  for (const [label, joined] of [['{0.String} - {1.String}', '{0.String}{1.String}'], ['Roof - Flat Round', 'Mái Nhà Phẳng Tròn']]) {
    const finding = findingOf(label, joined);
    assert.ok(finding.warningReasons.includes('protected_syntax_mismatch'), label);
    assert.equal(finding.severeReasons.includes('protected_syntax_mismatch'), false, label);
  }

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
  assert.equal(sameAsSourceGlossaryMissing.warningReasons.includes('locked_glossary_missing'), false);
  assert.equal(sameAsSourceGlossaryMissing.needsRepair, false);

  const simoleonsPluralVariant = classifyApprovedQualityRow({
    row: {
      id: 34,
      projectId: null,
      sourceScopeKey: 'BASE_GAME',
      dlcTag: null,
      englishText: 'Earn big Simoleons.',
      vietnameseText: 'Ki\u1ebfm th\u1eadt nhi\u1ec1u Simoleon.',
      candidateScores: [currentCandidateScore('Ki\u1ebfm th\u1eadt nhi\u1ec1u Simoleon.')],
    },
    glossaryEntries: [
      {
        englishTerm: 'Simoleons',
        vietnameseTerm: 'Simoleons',
        isLocked: true,
      },
    ],
    freshness,
  });
  assert.equal(simoleonsPluralVariant.warningReasons.includes('locked_glossary_missing'), false);

  // The scores belong to the stored english_text, not to the current source the other checks read.
  const staleBySource = (storedEnglishText: string) => classifyApprovedQualityRow({
    row: {
      id: 37,
      projectId: null,
      sourceScopeKey: 'BASE_GAME',
      dlcTag: null,
      englishText: 'Feed the cats.',
      storedEnglishText,
      vietnameseText: 'Cho m\u00e8o \u0103n.',
      candidateScores: [{ ...currentCandidateScore('Cho m\u00e8o \u0103n.'), sourceHash: hashSourceText('Feed the cat.') }],
    },
    glossaryEntries: [],
    freshness,
  }).staleCandidateScore;
  assert.equal(staleBySource('Feed the cat.'), false);
  assert.equal(staleBySource('Feed the dog.'), true);

  const mtKomorebiLocalizedVariant = classifyApprovedQualityRow({
    row: {
      id: 35,
      projectId: null,
      sourceScopeKey: 'BASE_GAME',
      dlcTag: null,
      englishText: 'Visit Mt. Komorebi.',
      vietnameseText: 'Ghé thăm Núi Komorebi.',
      candidateScores: [currentCandidateScore('Ghé thăm Núi Komorebi.')],
    },
    glossaryEntries: [
      {
        englishTerm: 'Mt. Komorebi',
        vietnameseTerm: 'Mt. Komorebi',
        isLocked: true,
      },
    ],
    freshness,
  });
  assert.equal(mtKomorebiLocalizedVariant.warningReasons.includes('locked_glossary_missing'), false);

  const motherNatureLocalizedVariant = classifyApprovedQualityRow({
    row: {
      id: 36,
      projectId: null,
      sourceScopeKey: 'BASE_GAME',
      dlcTag: null,
      englishText: 'Mother Nature smiles.',
      vietnameseText: 'Mẹ Thiên Nhiên mỉm cười.',
      candidateScores: [currentCandidateScore('Mẹ Thiên Nhiên mỉm cười.')],
    },
    glossaryEntries: [
      {
        englishTerm: 'Mother Nature',
        vietnameseTerm: 'Mother Nature',
        isLocked: true,
      },
    ],
    freshness,
  });
  assert.equal(motherNatureLocalizedVariant.warningReasons.includes('locked_glossary_missing'), false);

  const shortLabelTranslation = classifyApprovedQualityRow({
    row: {
      id: 37,
      projectId: null,
      sourceScopeKey: 'BASE_GAME',
      dlcTag: null,
      englishText: 'Hug',
      vietnameseText: 'Ôm',
      candidateScores: [currentCandidateScore('Ôm')],
    },
    glossaryEntries: [],
    freshness,
  });
  assert.equal(shortLabelTranslation.warningReasons.includes('low_information_approved_text'), false);

  const symbolCopy = classifyApprovedQualityRow({
    row: {
      id: 38,
      projectId: null,
      sourceScopeKey: 'BASE_GAME',
      dlcTag: null,
      englishText: '◂',
      vietnameseText: '◂',
      candidateScores: [currentCandidateScore('◂')],
    },
    glossaryEntries: [],
    freshness,
  });
  assert.equal(symbolCopy.warningReasons.includes('low_information_approved_text'), false);
  assert.equal(symbolCopy.warningReasons.includes('source_copy'), false);

  const numericLiteralCopy = classifyApprovedQualityRow({
    row: {
      id: 40,
      projectId: null,
      sourceScopeKey: 'BASE_GAME',
      dlcTag: null,
      englishText: '0',
      vietnameseText: '0',
      candidateScores: [currentCandidateScore('0')],
    },
    glossaryEntries: [],
    freshness,
  });
  assert.equal(numericLiteralCopy.warningReasons.includes('low_information_approved_text'), false);
  assert.equal(numericLiteralCopy.warningReasons.includes('source_copy'), false);
  assert.equal(numericLiteralCopy.severeReasons.includes('source_copy'), false);

  const placeholderOnlyCopy = classifyApprovedQualityRow({
    row: {
      id: 39,
      projectId: null,
      sourceScopeKey: 'BASE_GAME',
      dlcTag: null,
      englishText: '{0.String}\n{1.String}',
      vietnameseText: '{0.String}\n{1.String}',
      candidateScores: [currentCandidateScore('{0.String}\n{1.String}')],
    },
    glossaryEntries: [],
    freshness,
  });
  assert.equal(placeholderOnlyCopy.warningReasons.includes('source_copy'), false);
  assert.equal(placeholderOnlyCopy.severeReasons.includes('source_copy'), false);

  const nestedPlaceholderOnlyCopy = classifyApprovedQualityRow({
    row: {
      id: 2480,
      projectId: null,
      sourceScopeKey: 'BASE_GAME',
      dlcTag: null,
      englishText: '{0.Number} {S0.{S1.ObjectName}}{P0.{P1.ObjectName}}',
      vietnameseText: '{0.Number} {S0.{S1.ObjectName}}{P0.{P1.ObjectName}}',
      candidateScores: [currentCandidateScore('{0.Number} {S0.{S1.ObjectName}}{P0.{P1.ObjectName}}')],
    },
    glossaryEntries: [],
    freshness,
  });
  assert.equal(nestedPlaceholderOnlyCopy.warningReasons.includes('source_copy'), false);
  assert.equal(nestedPlaceholderOnlyCopy.severeReasons.includes('source_copy'), false);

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

  const householdPetsFalsePositive = classifyApprovedQualityRow({
    row: {
      id: 37,
      projectId: null,
      sourceScopeKey: 'BASE_GAME',
      dlcTag: null,
      englishText: 'Irish Setters get along well with household pets.',
      vietnameseText: 'Cho Irish Setter song tot voi thu cung trong nha.',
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
  assert.equal(householdPetsFalsePositive.severeReasons.includes('locked_glossary_missing'), false);
  assert.equal(householdPetsFalsePositive.needsRepair, false);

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

  const warningProperName = classifyApprovedWarningFinding(makeWarningFinding({
    translationId: 16,
    reasons: ['source_copy'],
    sourcePreview: 'Percy McSage',
    approvedPreview: 'Percy McSage',
  }));
  assert.equal(warningProperName.reviewCategory, 'acceptable_preserved_name');
  assert.equal(warningProperName.recommendedAction, 'keep');

  const warningSimsProperName = classifyApprovedWarningFinding(makeWarningFinding({
    translationId: 286,
    reasons: ['source_copy'],
    sourcePreview: 'Bam Sims',
    approvedPreview: 'Bam Sims',
  }));
  assert.equal(warningSimsProperName.reviewCategory, 'acceptable_preserved_name');
  assert.equal(warningSimsProperName.recommendedAction, 'keep');

  const warningNumericLabel = classifyApprovedWarningFinding(makeWarningFinding({
    translationId: 168,
    reasons: ['mixed_language'],
    sourcePreview: '24K Starter Home',
    approvedPreview: 'Nh\u00e0 kh\u1edfi \u0111\u1ea7u 24K',
  }));
  assert.equal(warningNumericLabel.reviewCategory, 'acceptable_stylized_text');
  assert.equal(warningNumericLabel.recommendedAction, 'keep');

  const warningFlashLoanword = classifyApprovedWarningFinding(makeWarningFinding({
    translationId: 375,
    reasons: ['mixed_language'],
    sourcePreview: 'Toggle the camera flash',
    approvedPreview: 'B\u1eadt/t\u1eaft \u0111\u00e8n flash c\u1ee7a m\u00e1y \u1ea3nh',
  }));
  assert.equal(warningFlashLoanword.reviewCategory, 'acceptable_loanword');
  assert.equal(warningFlashLoanword.recommendedAction, 'keep');

  const warningCreditLine = classifyApprovedWarningFinding(makeWarningFinding({
    translationId: 33885,
    reasons: ['english_dominant'],
    sourcePreview: '"Welcome To Your Life"\\nPerformed by Grouplove\\nWritten by C. Zucconi/R. Rabin',
    approvedPreview: '"Welcome To Your Life"\\n\u0110\u01b0\u1ee3c tr\u00ecnh b\u00e0y b\u1edfi Grouplove\\n\u0110\u01b0\u1ee3c s\u00e1ng t\u00e1c b\u1edfi C. Zucconi/R. Rabin',
  }));
  assert.equal(warningCreditLine.reviewCategory, 'acceptable_preserved_name');
  assert.equal(warningCreditLine.recommendedAction, 'keep');

  const warningGeographicName = classifyApprovedWarningFinding(makeWarningFinding({
    translationId: 36317,
    reasons: ['mixed_language'],
    sourcePreview: '\u00c5land Islands',
    approvedPreview: 'Qu\u1ea7n \u0111\u1ea3o \u00c5land',
  }));
  assert.equal(warningGeographicName.reviewCategory, 'acceptable_preserved_name');
  assert.equal(warningGeographicName.recommendedAction, 'keep');

  const warningProductName = classifyApprovedWarningFinding(makeWarningFinding({
    translationId: 42526,
    reasons: ['mixed_language'],
    sourcePreview: 'Galactic Vita-Water',
    approvedPreview: 'N\u01b0\u1edbc Vita Thi\u00ean H\u00e0',
  }));
  assert.equal(warningProductName.reviewCategory, 'acceptable_preserved_name');
  assert.equal(warningProductName.recommendedAction, 'keep');

  const warningLoanword = classifyApprovedWarningFinding(makeWarningFinding({
    translationId: 17,
    reasons: ['mixed_language'],
    sourcePreview: 'Own a Bar',
    approvedPreview: 'S\u1edf h\u1eefu m\u1ed9t qu\u00e1n bar',
  }));
  assert.equal(warningLoanword.reviewCategory, 'acceptable_loanword');
  assert.equal(warningLoanword.recommendedAction, 'keep');

  const warningLoanwordMissingScore = classifyApprovedWarningFinding(makeWarningFinding({
    translationId: 171,
    reasons: ['mixed_language', 'missing_candidate_score'],
    sourcePreview: 'Move Camera Up',
    approvedPreview: 'Di chuy\u1ec3n Camera l\u00ean',
  }));
  assert.equal(warningLoanwordMissingScore.reviewCategory, 'acceptable_loanword');
  assert.equal(warningLoanwordMissingScore.recommendedAction, 'quality_evaluate');

  const warningStylized = classifyApprovedWarningFinding(makeWarningFinding({
    translationId: 18,
    reasons: ['source_copy'],
    sourcePreview: 'ERMAHGERD, TERKEN TERZ!',
    approvedPreview: 'ERMAHGERD, TERKEN TERZ!',
  }));
  assert.equal(warningStylized.reviewCategory, 'acceptable_stylized_text');
  assert.equal(warningStylized.recommendedAction, 'keep');

  const warningMetadataOnly = classifyApprovedWarningFinding(makeWarningFinding({
    translationId: 19,
    reasons: ['missing_candidate_score'],
    sourcePreview: 'Hello',
    approvedPreview: 'Xin chao',
  }));
  assert.equal(warningMetadataOnly.reviewCategory, 'score_metadata_only');
  assert.equal(warningMetadataOnly.recommendedAction, 'quality_evaluate');

  const warningGlossary = classifyApprovedWarningFinding(makeWarningFinding({
    translationId: 20,
    reasons: ['locked_glossary_missing'],
    sourcePreview: 'Moodlet unlocked',
    approvedPreview: 'Da mo khoa tam trang',
    lockedMissing: ['Moodlet -> Moodlet'],
  }));
  assert.equal(warningGlossary.reviewCategory, 'needs_manual_edit');
  assert.equal(warningGlossary.recommendedAction, 'manual_edit');

  const warningSentenceCopy = classifyApprovedWarningFinding(makeWarningFinding({
    translationId: 21,
    reasons: ['source_copy'],
    sourcePreview: 'Create a Sim and customize their personality.',
    approvedPreview: 'Create a Sim and customize their personality.',
  }));
  assert.equal(warningSentenceCopy.reviewCategory, 'needs_ai_translate');
  assert.equal(warningSentenceCopy.recommendedAction, 'ai_translate');

  const parsedWarningReport = parseApprovedWarningReviewArgs(['--json', '--report', '.omx/reports/test-approved-warning-review.md']);
  assert.equal(parsedWarningReport.json, true);
  assert.equal(parsedWarningReport.reportPath, '.omx/reports/test-approved-warning-review.md');

  const source = readModuleSource('scripts/ops/approved-quality-sweep.ts');
  const fallbackSource = readModuleSource('scripts/ops/reevaluate-fallback-scores.ts');
  const warningReviewSource = readModuleSource('scripts/ops/approved-warning-review.ts');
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
  assert.match(warningReviewSource, /buildApprovedQualityAudit/);
  assert.match(warningReviewSource, /classifyApprovedWarningFinding/);
  assert.match(warningReviewSource, /acceptable_preserved_name/);
  assert.match(warningReviewSource, /score_metadata_only/);
  assert.match(warningReviewSource, /focusTranslationId=\$\{translationId\}/);
  assert.match(warningReviewSource, /approved-warning-review-\$\{stamp\}\.md/);

  // The quick term filter in front of the whole-word matching never hides a term the matcher would find.
  const classifyWithTerm = (
    englishText: string,
    vietnameseText: string,
    entry: { englishTerm: string; vietnameseTerm: string; sourceVariants?: string[] }
  ) =>
    classifyApprovedQualityRow({
      row: { id: 900, projectId: null, sourceScopeKey: 'BASE_GAME', dlcTag: null, englishText, vietnameseText, candidateScores: null },
      glossaryEntries: [{ ...entry, isLocked: true }],
      freshness,
    });
  const lotTerm = { englishTerm: 'Lot', vietnameseTerm: 'Lô Đất', sourceVariants: ['Lots'] };
  assert.deepEqual(classifyWithTerm('Two LOTS here', 'Hai nơi ở đây', lotTerm).lockedMissing, ['Lot -> Lô Đất']);
  assert.deepEqual(classifyWithTerm('Two lotus here', 'Hai hoa sen ở đây', lotTerm).lockedMissing, []);
  const entityTerm = { englishTerm: 'Cats &amp; Dogs', vietnameseTerm: 'Chó Mèo' };
  assert.deepEqual(classifyWithTerm('Play Cats & Dogs now', 'Chơi ngay bây giờ', entityTerm).lockedMissing, ['Cats &amp; Dogs -> Chó Mèo']);
  // "\u017F" matches "s" without case but lower-cases to itself, so such text must reach the real matcher.
  const posterTerm = { englishTerm: 'Poster', vietnameseTerm: 'Áp Phích' };
  assert.deepEqual(classifyWithTerm('Buy a Po\u017Fter', 'Mua một tấm tranh', posterTerm).lockedMissing, ['Poster -> Áp Phích']);
  // A term that stays English still counts as kept when it follows a literal line break.
  const keptTerm = { englishTerm: 'zorbix', vietnameseTerm: 'zorbix' };
  assert.equal(classifyWithTerm(String.raw`\nzorbix`, String.raw`\nzorbix`, keptTerm).languageStatus, 'vietnamese');
  // The same holds for text that lower-casing cannot compare, and for a word that ends at a "|suffix".
  const keptPoster = { englishTerm: 'poster', vietnameseTerm: 'poster' };
  assert.equal(classifyWithTerm('po\u017Fter', 'po\u017Fter', keptPoster).languageStatus, 'vietnamese');
  const keptSuffix = { englishTerm: 'esume', vietnameseTerm: 'esume' };
  assert.deepEqual(classifyWithTerm('menu|r\u00E9sume', 'xin esume', keptSuffix).riskFlags, []);

  // The sweep lints against the source export checks (#77), not the english_text kept from the last edit.
  const approvedRowsSql = approvedRowsQuery().toSQL().sql;
  assert.ok(approvedRowsSql.includes('"lot51_string_sources"'), 'sweep reads the Lot51 source text');
  assert.ok(approvedRowsSql.includes('"project_source_strings"'), 'sweep reads the project source text');
  assert.ok(approvedRowsSql.includes('= "translations"."file_id"'), 'source lookup binds to the outer row');

  console.log('approved quality sweep tests passed.');
}

void main();
