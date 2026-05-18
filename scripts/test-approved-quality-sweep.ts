import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { CandidateScore } from '../types';

process.env.SKIP_ENV_VALIDATION = '1';

async function main() {
  const {
    classifyApprovedQualityRow,
    parseSweepArgs,
  } = await import('./ops/approved-quality-sweep');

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

  const source = readFileSync('scripts/ops/approved-quality-sweep.ts', 'utf8');
  assert.match(source, /\/api\/workspace\/batch-translate/);
  assert.match(source, /\/api\/workspace\/evaluate/);
  assert.match(source, /autoApprove: true/);
  assert.match(source, /forceApprove: true/);
  assert.doesNotMatch(source, /\.update\(translations\)/);

  console.log('approved quality sweep tests passed.');
}

void main();
