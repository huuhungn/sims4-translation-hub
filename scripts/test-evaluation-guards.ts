import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readModuleSource } from '../tests/_lib/module-source';
import type { AiContextPack } from '../services/ai-context-pack.service';
import type { DictionaryReferenceMatch } from '../services/dictionary-reference-memory.service';
import type { GameKnowledgeMatch } from '../services/game-knowledge.service';
import type { RagHealthReport } from '../services/rag-health.service';
import type { RagEvidenceItem, RagRetrievalResult } from '../services/rag-retrieval.service';
import type { WorkspaceOptionDto } from '../services/translation-suggestions.service';

process.env.SKIP_ENV_VALIDATION = '1';
process.env.AUTO_APPROVE_MIN_SCORE_PERCENT = '99';
process.env.RAG_TRUST_MIN_MEMORY_ROWS = '50';
process.env.RAG_TRUST_MIN_EVAL_CASES = '50';
process.env.RAG_TRUST_MIN_RECALL_AT_SELECTED = '0.6';
process.env.RAG_TRUST_MIN_APPROVED_EVIDENCE_COVERAGE = '0.6';
process.env.RAG_TRUST_MAX_WARNING_RATE = '0.5';
// Dead ports only, so an unmocked call can never reach a real Ollama; two hosts keep the fallback test's two candidates.
process.env.OLLAMA_BASE_URL = 'http://127.0.0.1:1';
process.env.OLLAMA_FALLBACK_BASE_URLS = 'http://localhost:1';
process.env.EVALUATION_CHAT_MODEL = '';

async function main() {
  const {
    applyCandidateCloseTiePolicy: serviceApplyCandidateCloseTiePolicy,
    compactContextPackForEvaluation,
    EVALUATION_RAG_BUDGET_PROFILE,
    EvaluationTimeoutError,
    finalizeCandidateEvaluation: serviceFinalizeCandidateEvaluation,
    getEvaluationPromptMode,
    parseWorkspaceOptionBatchEvaluationOutput,
    reconcileWorkspaceOptionBatchScores,
    resolveConsistentTieBreakResults,
    withEvaluationLlmTimeout,
  } = await import('../services/evaluation.service');
  const {
    applyCandidateCloseTiePolicy,
    finalizeCandidateEvaluation: finalizeCandidateEvaluationAt,
  } = await import('../domain/evaluation/candidate-policy');
  const finalizeCandidateEvaluation: typeof serviceFinalizeCandidateEvaluation = (englishText, vietnameseText, draft, options) =>
    finalizeCandidateEvaluationAt(englishText, vietnameseText, draft, 95, options);
  const { validateReasoningGroundingWithMetadata } = await import('../domain/evaluation/deterministic-checks');
  const { inspectTranslationCandidate, shouldUseDeterministicWorkspaceScore } = await import('../domain/evaluation/safety');
  const {
    createRagSourceCircuitBreaker,
    getRagContextCompleteness,
    splitRagWarnings,
  } = await import('../services/rag-retrieval.service');
  const {
    sanitizeOpsJobProgressForState,
  } = await import('../services/ops.service');
  const {
    buildRagMemoryTrustReport,
  } = await import('../services/rag-health.service');
  const {
    collectTranslationIdsFromJob,
    getEvaluationChunkJobId,
    getEvaluationRunJobId,
    getWorkspaceBulkAiJobId,
    getWorkspaceQueueTaskKind,
  } = await import('../lib/workspace-queue-utils');
  const {
    compareProtectedSyntax,
    hasGenderBranch,
    repairGeneratedProtectedSyntax,
  } = await import('../lib/protected-syntax');
  const {
    createOllamaFetch,
  } = await import('../services/ollama.service');
  const {
    validateBatchTranslationResult,
  } = await import('../services/batch-translation.service');
  const {
    buildEvaluationMetadata,
  } = await import('../lib/evaluation-metadata');
  const {
    getEvaluationChatModelName,
  } = await import('../lib/evaluation-model');
  const {
    getRagContextProfile,
    getRagContextProfileSettings,
  } = await import('../lib/rag-profile');
  const {
    findWorkspaceProtectedRanges,
    findWorkspaceTermRanges,
    replaceWorkspaceText,
  } = await import('../lib/workspace-text-utils');
  const {
    buildTranslationReviewAudit,
    getApprovalWarnings,
  } = await import('../lib/translation-review-audit');
  const {
    SIMS_LOT_EXCLUDE_PATTERN,
    sourceHasTerm,
    targetHasTerm,
  } = await import('../lib/glossary-matching');
  const {
    dedupeWorkspaceOptionsForDisplay,
    isForceApprovalEligibleCandidate,
    approvalReasonKey,
    warningOverrideReasonsByApproval,
  } = await import('../services/translation-suggestions.service');
  const {
    buildWorkspaceFocusHref,
    buildWorkspaceScopedHref,
    getWorkspaceScopeSearchParams,
  } = await import('../lib/workspace-url');
  const {
    shouldDeferUnchangedPetBreedAutoApproval,
    UNCHANGED_PET_BREED_AUTO_APPROVAL_DEFERRAL,
  } = await import('../lib/automation-approval-guards');

  const source =
    'You can review this information and helpful <b>Lessons</b> any time from the <b>Help Center</b> button!';
  const goodVietnamese =
    'Ban co the xem lai thong tin nay va cac <b>Bai Hoc</b> huu ich bat cu luc nao tu nut <b>Trung Tam Tro Giup</b>!';

  const legacyWorkspaceParams = new URLSearchParams(
    'translationId=42567&focusTranslationId=42567&kind=vanilla&projectId=11111111-1111-1111-1111-111111111111&status=approved&q=Hot%20Sauce&packs=BASE_GAME'
  );
  assert.equal(
    getWorkspaceScopeSearchParams(legacyWorkspaceParams).toString(),
    'kind=vanilla&projectId=11111111-1111-1111-1111-111111111111&packs=BASE_GAME'
  );
  assert.equal(
    buildWorkspaceScopedHref('/workspace', legacyWorkspaceParams),
    '/workspace?kind=vanilla&projectId=11111111-1111-1111-1111-111111111111&packs=BASE_GAME'
  );
  assert.equal(
    buildWorkspaceFocusHref({
      translationId: 42567,
      instanceId: '0x00B3DEDB',
      pack: 'BASE_GAME',
    }),
    '/workspace?focusInstanceId=0x00B3DEDB&focusTranslationId=42567&focusPack=BASE_GAME'
  );
  assert.equal(
    shouldDeferUnchangedPetBreedAutoApproval({
      sourceText: 'British Shorthair',
      bestCandidate: {
        id: 'HIST-2277',
        text: 'British Shorthair',
        score: 10,
        scorePercent: 98,
        absoluteScore: 98,
        rank: 1,
        reasoning: 'Candidate preserves a likely proper name that should remain unchanged.',
        autoApproveEligible: true,
        formatStatus: 'pass',
      },
      candidateScores: [
        {
          id: 'HIST-2277',
          text: 'British Shorthair',
          score: 10,
          scorePercent: 98,
          absoluteScore: 98,
          rank: 1,
          reasoning: 'Candidate preserves a likely proper name that should remain unchanged.',
          autoApproveEligible: true,
          formatStatus: 'pass',
        },
        {
          id: 'SUG-40601',
          text: 'Mèo Anh lông ngắn',
          score: 9,
          scorePercent: 85,
          absoluteScore: 85,
          rank: 2,
          reasoning: 'Vietnamese pet breed label with classifier.',
          autoApproveEligible: false,
          formatStatus: 'pass',
        },
      ],
    }),
    true,
    UNCHANGED_PET_BREED_AUTO_APPROVAL_DEFERRAL
  );
  assert.equal(
    shouldDeferUnchangedPetBreedAutoApproval({
      sourceText: 'Cocker Spaniel',
      bestCandidate: {
        id: 'HIST-2318',
        text: 'Cocker Spaniel',
        score: 10,
        scorePercent: 98,
        absoluteScore: 98,
        rank: 1,
        reasoning: 'Candidate preserves a likely proper name that should remain unchanged.',
        autoApproveEligible: true,
        formatStatus: 'pass',
      },
      candidateScores: [
        {
          id: 'HIST-2318',
          text: 'Cocker Spaniel',
          score: 10,
          scorePercent: 98,
          absoluteScore: 98,
          rank: 1,
          reasoning: 'Candidate preserves a likely proper name that should remain unchanged.',
          autoApproveEligible: true,
          formatStatus: 'pass',
        },
        {
          id: 'SUG-85355',
          text: 'Ch\u00f3 Cocker Spaniel',
          score: 9,
          scorePercent: 90,
          absoluteScore: 90,
          rank: 2,
          reasoning: 'Vietnamese dog breed label with classifier.',
          autoApproveEligible: false,
          formatStatus: 'pass',
        },
      ],
    }),
    true,
    'Cocker Spaniel should be deferred when a Ch\u00f3-prefixed candidate exists'
  );
  assert.equal(
    shouldDeferUnchangedPetBreedAutoApproval({
      sourceText: 'British Shorthair',
      bestCandidate: {
        id: 'SUG-40601',
        text: 'Mèo Anh lông ngắn',
        score: 9,
        scorePercent: 85,
        absoluteScore: 85,
        rank: 1,
        reasoning: 'Vietnamese pet breed label with classifier.',
        autoApproveEligible: true,
        formatStatus: 'pass',
      },
      candidateScores: [],
    }),
    false
  );

  const originalGeneralModel = process.env.OLLAMA_CHAT_MODEL;
  const originalEvaluationModel = process.env.EVALUATION_CHAT_MODEL;
  process.env.OLLAMA_CHAT_MODEL = 'general-chat-model:unit';
  process.env.EVALUATION_CHAT_MODEL = '';
  assert.equal(getEvaluationChatModelName(), 'general-chat-model:unit');
  process.env.EVALUATION_CHAT_MODEL = 'fast-evaluator:unit';
  assert.equal(getEvaluationChatModelName(), 'fast-evaluator:unit');
  if (originalGeneralModel === undefined) {
    delete process.env.OLLAMA_CHAT_MODEL;
  } else {
    process.env.OLLAMA_CHAT_MODEL = originalGeneralModel;
  }
  if (originalEvaluationModel === undefined) {
    delete process.env.EVALUATION_CHAT_MODEL;
  } else {
    process.env.EVALUATION_CHAT_MODEL = originalEvaluationModel;
  }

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

  const protectedOnlyCopy = finalizeCandidateEvaluation(
    '{0.DateShort}_{0.TimeLong}',
    '{0.DateShort}_{0.TimeLong}',
    perfectDraft
  );
  assert.equal(protectedOnlyCopy.languageStatus, 'vietnamese');
  assert.equal(protectedOnlyCopy.formatStatus, 'pass');
  assert.deepEqual(protectedOnlyCopy.riskFlags, []);
  assert.equal(protectedOnlyCopy.autoApproveEligible, true);
  assert.equal(
    shouldUseDeterministicWorkspaceScore(
      inspectTranslationCandidate('{0.DateShort}_{0.TimeLong}', '{0.DateShort}_{0.TimeLong}')
    ),
    true
  );

  const row23881Source =
    'Use this tool to review household stories, neighborhood changes, and long event details before continuing.';
  const row23881EnglishHeavy =
    'Use this tool to review household stories, neighborhood changes, and long event details before tiep tuc.';
  const row23881Vietnamese =
    'Ban co the xem lai thong tin nay va cac bai hoc huu ich bat cu luc nao tu nut Trung Tam Tro Giup.';
  const row23881EnglishScore = finalizeCandidateEvaluation(row23881Source, row23881EnglishHeavy, perfectDraft);
  const row23881VietnameseScore = finalizeCandidateEvaluation(row23881Source, row23881Vietnamese, perfectDraft);
  assert.ok(
    row23881EnglishScore.riskFlags.includes('english_dominant') ||
      row23881EnglishScore.riskFlags.includes('source_copy')
  );
  assert.ok(row23881EnglishScore.scorePercent <= 30);
  assert.equal(row23881EnglishScore.autoApproveEligible, false);
  assert.ok(row23881VietnameseScore.scorePercent > row23881EnglishScore.scorePercent);
  assert.equal(row23881VietnameseScore.languageStatus, 'vietnamese');
  const browseWebLoanword = inspectTranslationCandidate('Browse Web', 'Duyệt Web');
  assert.equal(browseWebLoanword.languageStatus, 'vietnamese');
  assert.deepEqual(browseWebLoanword.riskFlags, []);
  const orderPizzaLoanword = inspectTranslationCandidate('Order Pizza', 'Đặt Pizza');
  assert.equal(orderPizzaLoanword.languageStatus, 'vietnamese');
  assert.deepEqual(orderPizzaLoanword.riskFlags, []);
  const row23881RankedFixture = [
    { id: 'SUG-437228', scorePercent: row23881EnglishScore.scorePercent },
    { id: 'SUG-455071', scorePercent: row23881VietnameseScore.scorePercent },
  ].sort((left, right) => right.scorePercent - left.scorePercent);
  assert.equal(row23881RankedFixture[0].id, 'SUG-455071');

  const row23879DegradedSafe = {
    id: 'SUG-23879',
    text: row23881Vietnamese,
    score: 9,
    scorePercent: 85,
    absoluteScore: 85,
    relativeRank: 1,
    qualityVerdict: 'excellent' as const,
    reasoning: 'Good Vietnamese candidate with degraded RAG only.',
    rank: 1,
    rubric: perfectDraft.rubric,
    riskFlags: [],
    languageStatus: 'vietnamese' as const,
    formatStatus: 'pass' as const,
    autoApproveEligible: false,
    autoApproveBlockedReason: 'RAG context is degraded and requires manual review before auto-approve.',
    contextCompleteness: 'degraded_review_required' as const,
  };
  assert.equal(isForceApprovalEligibleCandidate(row23879DegradedSafe), true);
  assert.equal(isForceApprovalEligibleCandidate({ ...row23879DegradedSafe, scorePercent: 84, absoluteScore: 84 }), false);
  assert.equal(isForceApprovalEligibleCandidate({ ...row23879DegradedSafe, riskFlags: ['english_dominant'] }), false);
  assert.equal(isForceApprovalEligibleCandidate({ ...row23879DegradedSafe, riskFlags: ['close_tie'] }), true);

  const groundedHallucination = finalizeCandidateEvaluation(source, goodVietnamese, perfectDraft, {
    groundingWarnings: ['Trung Tam Tro Giup Sai'],
  });
  assert.ok(groundedHallucination.riskFlags.includes('grounding_hallucination'));
  assert.equal(groundedHallucination.autoApproveEligible, false);
  assert.ok(groundedHallucination.scorePercent >= 90);
  const presentReasoningGrounding = validateReasoningGroundingWithMetadata(
    goodVietnamese,
    'The phrase "Bai Hoc" appears in the candidate.'
  );
  assert.deepEqual(presentReasoningGrounding.groundingWarnings, []);
  const labeledCandidateReasoning = validateReasoningGroundingWithMetadata(
    'Đối tượng đã được bán.',
    'The source is "Object sold." and the option is "VI: Đối tượng đã được bán.".'
  );
  assert.deepEqual(labeledCandidateReasoning.groundingWarnings, []);
  const evidencePhraseGrounding = validateReasoningGroundingWithMetadata(
    'Ảnh chụp màn hình',
    'Approved memory provides "Xem ảnh chụp màn hình"; the candidate uses "Ảnh chụp màn hình".'
  );
  assert.deepEqual(evidencePhraseGrounding.groundingWarnings, []);
  const absentReasoningGrounding = validateReasoningGroundingWithMetadata(
    goodVietnamese,
    'The phrase "Trung Tam Tro Giup Sai" appears in the candidate.'
  );
  assert.deepEqual(absentReasoningGrounding.groundingWarnings, ['Trung Tam Tro Giup Sai']);
  const ellipsisGrounding = validateReasoningGroundingWithMetadata(
    'Trốn thoát khỏi cuộc sống thường nhật và tận hưởng lối sống thư thái giữa những bãi biển.',
    'The phrase "Trốn thoát khỏi cuộc sống thường nhật..." appears in the candidate.'
  );
  assert.deepEqual(ellipsisGrounding.groundingWarnings, []);
  const englishMetaGrounding = validateReasoningGroundingWithMetadata(
    'Mở tấm màn bí ẩn để khám phá bí mật về cuộc sống Sim phong phú hơn.',
    'The evaluator wrote "This candidate is critically flawed because it changes tags like Vĩnh Biệt and Thiện hay Ác in the list."'
  );
  assert.deepEqual(englishMetaGrounding.groundingWarnings, []);
  const crossOptionGrounding = validateReasoningGroundingWithMetadata(
    'Học hành chăm chỉ và thể hiện tinh thần học đường.',
    'Compared with another option, "Gặp Gỡ, Giao Lưu, và Khám Phá" is less relevant here.',
    { referenceTexts: ['Gặp Gỡ, Giao Lưu, và Khám Phá'] }
  );
  assert.deepEqual(crossOptionGrounding.groundingWarnings, []);
  const templatePhraseGrounding = validateReasoningGroundingWithMetadata(
    'Đạt Cấp Độ 6 Kỹ Năng Lập Trình',
    'The evaluator says this follows the "Đạt Cấp Độ X Kỹ Năng Y" structure and maps "Skill => Kỹ Năng".'
  );
  assert.deepEqual(templatePhraseGrounding.groundingWarnings, []);
  const bracketTemplateGrounding = validateReasoningGroundingWithMetadata(
    'Đạt Cấp Độ 2 Kỹ Năng Hội Họa',
    'This is the expected "Đạt Cấp Độ 2 [Skill] [Subject]" UI pattern.'
  );
  assert.deepEqual(bracketTemplateGrounding.groundingWarnings, []);
  const adjectiveTemplateGrounding = validateReasoningGroundingWithMetadata(
    '{0.SimFirstName} quá đói để làm việc này lúc này!',
    'The structure "quá [adjective] để làm việc này lúc này!" is natural Vietnamese for this context.'
  );
  assert.deepEqual(adjectiveTemplateGrounding.groundingWarnings, []);
  const inlineEllipsisGrounding = validateReasoningGroundingWithMetadata(
    'Âm nhạc chỉ là một chút... khác biệt.',
    'The candidate text is "Âm nhạc chỉ là một chút... khác biệt." It captures "Âm nhạc chỉ là một chút khác biệt" cleanly.'
  );
  assert.deepEqual(inlineEllipsisGrounding.groundingWarnings, []);
  const alternativeTermGrounding = validateReasoningGroundingWithMetadata(
    'Xoay Camera',
    'Camera translates well to "Camera" or "MÃ¡y áº£nh", but "Xoay Camera" is the most natural UI phrasing.'
  );
  assert.deepEqual(alternativeTermGrounding.groundingWarnings, []);
  const escapedNewlineGrounding = validateReasoningGroundingWithMetadata(
    'Muc Tieu Chinh:\\nKet Hon!',
    'The candidate uses "Muc Tieu Chinh: Ket Hon" and preserves the source line break.'
  );
  assert.deepEqual(escapedNewlineGrounding.groundingWarnings, []);
  const orderedGapGrounding = validateReasoningGroundingWithMetadata(
    'KhÃ´ng gÃ¬ nÃ³i lÃªn NgÃ y ThÃ¡nh Patrick rÃµ hÆ¡n viá»‡c khuyáº¿n khÃ­ch má»™t Meduso tu á»«ng á»±c má»™t ly pháº©m mÃ u thá»±c pháº©m xanh.',
    'The phrase "KhÃ´ng gÃ¬ nÃ³i lÃªn rÃµ hÆ¡n" is natural Vietnamese for this context.'
  );
  assert.deepEqual(orderedGapGrounding.groundingWarnings, []);
  const placeholderGapGrounding = validateReasoningGroundingWithMetadata(
    'Má»™t báº¥t ngá» ngá»t ngÃ o! {0.SimFirstName} Ä‘Ã£ má»Ÿ ra Holiday Cracker Ä‘á»ƒ khÃ¡m phÃ¡ má»™t miáº¿ng káº¹o bÃªn trong. {M0.He}{F0.She} hoÃ n toÃ n khÃ´ng thá»ƒ Ä‘áº·t ngÃ³n tay {M0.his}{F0.her} vÃ o hÆ°Æ¡ng vá»‹ máº·c dÃ¹ ...',
    'The flow "hoÃ n toÃ n khÃ´ng thá»ƒ Ä‘áº·t ngÃ³n tay vÃ o hÆ°Æ¡ng vá»‹ máº·c dÃ¹" is very natural.'
  );
  assert.deepEqual(placeholderGapGrounding.groundingWarnings, []);
  const preservedUiGlyph = inspectTranslationCandidate('◂', '◂');
  assert.equal(preservedUiGlyph.languageStatus, 'vietnamese');
  assert.ok(!preservedUiGlyph.riskFlags.includes('source_copy'));
  assert.match(preservedUiGlyph.deterministicPassReason ?? '', /neutral UI symbol/);
  const preservedNumericLiteral = inspectTranslationCandidate('0', '0');
  assert.equal(preservedNumericLiteral.languageStatus, 'vietnamese');
  assert.ok(!preservedNumericLiteral.riskFlags.includes('source_copy'));
  assert.match(preservedNumericLiteral.deterministicPassReason ?? '', /numeric or symbol literal/);
  const loanwordBar = inspectTranslationCandidate('Own a Bar', 'Sở hữu một quán bar');
  assert.equal(loanwordBar.languageStatus, 'vietnamese');
  assert.ok(!loanwordBar.riskFlags.includes('mixed_language'));
  const productEditionName = inspectTranslationCandidate('The Sims 4 BETA', 'Phiên bản The Sims 4 BETA');
  assert.equal(productEditionName.languageStatus, 'vietnamese');
  assert.ok(!productEditionName.riskFlags.includes('english_dominant'));
  const hipHopLoanword = inspectTranslationCandidate('Hip Hop Music', 'Nhạc Hip Hop');
  assert.equal(hipHopLoanword.languageStatus, 'vietnamese');
  assert.ok(!hipHopLoanword.riskFlags.includes('english_dominant'));
  const listenBluesLoanword = inspectTranslationCandidate('Listen to Blues', 'Nghe Nháº¡c Blues');
  assert.equal(listenBluesLoanword.languageStatus, 'vietnamese');
  assert.ok(!listenBluesLoanword.riskFlags.includes('mixed_language'));
  const coatMarkingsLiteral = finalizeCandidateEvaluation('Coat Markings', 'Dấu Áo', perfectDraft);
  assert.ok(coatMarkingsLiteral.riskFlags.includes('literal_mistranslation'));
  assert.ok(coatMarkingsLiteral.scorePercent <= 35);
  assert.equal(coatMarkingsLiteral.autoApproveEligible, false);
  const coatMarkingsPreferred = finalizeCandidateEvaluation('Coat Markings', 'Hoa Văn Bộ Lông', perfectDraft);
  assert.ok(!coatMarkingsPreferred.riskFlags.includes('literal_mistranslation'));
  assert.ok(coatMarkingsPreferred.scorePercent >= 98);
  const mischiefMagicBad = finalizeCandidateEvaluation('Mischief Magic', 'Ma Thuật Tàn Ác', perfectDraft);
  assert.ok(mischiefMagicBad.riskFlags.includes('literal_mistranslation'));
  assert.ok(mischiefMagicBad.scorePercent <= 35);
  assert.equal(mischiefMagicBad.autoApproveEligible, false);
  const mischiefMagicPreferred = finalizeCandidateEvaluation('Mischief Magic', 'Ma Thuật Tinh Quái', perfectDraft);
  assert.ok(!mischiefMagicPreferred.riskFlags.includes('literal_mistranslation'));
  assert.ok(mischiefMagicPreferred.scorePercent >= 98);
  const untamedMagicBad = finalizeCandidateEvaluation('Untamed Magic', 'Ma Thuật Bí Ẩn', perfectDraft);
  assert.ok(untamedMagicBad.riskFlags.includes('literal_mistranslation'));
  assert.ok(untamedMagicBad.scorePercent <= 35);
  const untamedMagicPreferred = finalizeCandidateEvaluation('Untamed Magic', 'Ma Thuật Hoang Dã', perfectDraft);
  assert.ok(!untamedMagicPreferred.riskFlags.includes('literal_mistranslation'));
  assert.ok(untamedMagicPreferred.scorePercent >= 98);
  const sugarSkullsCandy = finalizeCandidateEvaluation('Sugar Skulls', 'Kẹo Sọ Đường', perfectDraft);
  assert.ok(sugarSkullsCandy.riskFlags.includes('literal_mistranslation'));
  assert.ok(sugarSkullsCandy.scorePercent <= 55);
  assert.equal(sugarSkullsCandy.autoApproveEligible, false);
  const sugarSkullsBox = finalizeCandidateEvaluation('Sugar Skulls', 'Hộp Sọ Đường', perfectDraft);
  assert.ok(sugarSkullsBox.riskFlags.includes('literal_mistranslation'));
  assert.ok(sugarSkullsBox.scorePercent <= 55);
  const sugarSkullsPreferred = finalizeCandidateEvaluation('Sugar Skulls', 'Đầu Lâu Đường', perfectDraft);
  assert.ok(!sugarSkullsPreferred.riskFlags.includes('literal_mistranslation'));
  assert.ok(sugarSkullsPreferred.scorePercent >= 98);
  const plantSimChallengePreferred = finalizeCandidateEvaluation(
    'PlantSim Challenge',
    'Thử Thách Sim Thực Vật',
    perfectDraft
  );
  assert.ok(!plantSimChallengePreferred.riskFlags.includes('literal_mistranslation'));
  assert.ok(plantSimChallengePreferred.scorePercent >= 98);
  const plantSimChallengeTree = finalizeCandidateEvaluation('PlantSim Challenge', 'Thử Thách Sim Cây', perfectDraft);
  assert.ok(plantSimChallengeTree.scorePercent <= 84);
  assert.equal(plantSimChallengeTree.autoApproveEligible, false);
  const plantSimChallengeCurrent = finalizeCandidateEvaluation(
    'PlantSim Challenge',
    'Thử Thách Sim Người Cây',
    perfectDraft
  );
  assert.ok(plantSimChallengeCurrent.scorePercent <= 84);
  const magicBeansPreferred = finalizeCandidateEvaluation('Magic Beans', 'Đậu Thần', perfectDraft);
  assert.ok(magicBeansPreferred.scorePercent >= 98);
  const magicBeansGeneric = finalizeCandidateEvaluation('Magic Beans', 'Đậu Ma Thuật', perfectDraft);
  assert.ok(magicBeansGeneric.scorePercent <= 84);
  const plantSimLongSource =
    'The PlantSim Challenge ends in <span class="timeremaining">{3.Number} days and {2.Number} hours.</span>\\n\\nComplete this collection by talking to PlantSims, and gathering Magic Beans from them based upon their current emotional state.\\n\\nTo learn more and get your very own Magic PlantSim Stump, Call Jasmine Holiday, and when she arrives, Ask About PlantSim Challenge.';
  const plantSimLongPreferred = finalizeCandidateEvaluation(
    plantSimLongSource,
    'Thử Thách Sim Thực Vật kết thúc sau <span class="timeremaining">{3.Number} ngày và {2.Number} giờ.</span>\\n\\nHoàn thành bộ sưu tập này bằng cách trò chuyện với các Sim Thực Vật và thu thập Đậu Thần từ họ dựa trên trạng thái cảm xúc hiện tại của họ.\\n\\nĐể tìm hiểu thêm và nhận Gốc Cây Sim Thực Vật Thần Bí của riêng bạn, hãy gọi Jasmine Holiday, và khi cô ấy đến, hãy Hỏi Về Thử Thách Sim Thực Vật.',
    perfectDraft
  );
  assert.ok(plantSimLongPreferred.scorePercent >= 98);
  const plantSimLongCurrent = finalizeCandidateEvaluation(
    plantSimLongSource,
    'Thử Thách Sim Người Cây kết thúc sau <span class="timeremaining">{3.Number} ngày và {2.Number} giờ.</span>\\n\\nHoàn thành bộ sưu tập này bằng cách nói chuyện với Sim Người Cây, và thu thập Đậu Thần từ họ dựa trên trạng thái cảm xúc hiện tại của mình.\\n\\nĐể tìm hiểu thêm và có được Gốc Sim Người Cây Thần Bí của riêng bạn, hãy gọi cho Jasmine Holiday, và khi cô ấy đến, hãy hỏi về Thử Thách Sim Người Cây.',
    perfectDraft
  );
  assert.ok(plantSimLongCurrent.scorePercent <= 84);
  const countryDecorSource =
    "Transform your Sims' home with country-inspired decor featuring gingham fabrics, colorful rugs and lively succulents!";
  const countryDecorLiteral = finalizeCandidateEvaluation(
    countryDecorSource,
    "Biến đổi ngôi nhà của Sim với phong cách trang trí lấy cảm hứng từ đất nước với vải gingham, thảm đầy màu sắc và mọng nước sống động!",
    perfectDraft
  );
  assert.ok(countryDecorLiteral.riskFlags.includes('literal_mistranslation'));
  assert.ok(countryDecorLiteral.scorePercent <= 35);
  assert.equal(countryDecorLiteral.autoApproveEligible, false);
  const countryDecorPreferred = finalizeCandidateEvaluation(
    countryDecorSource,
    "Biến đổi ngôi nhà của Sim bằng phong cách trang trí đồng quê với vải gingham, thảm đầy màu sắc và cây mọng nước sinh động!",
    perfectDraft
  );
  assert.ok(!countryDecorPreferred.riskFlags.includes('literal_mistranslation'));
  const exoticFruitTypo = inspectTranslationCandidate('Any Exotic Fruit', 'Trái Cây Nhập Nhẩu Bất Kỳ');
  assert.ok(exoticFruitTypo.riskFlags.includes('literal_mistranslation'));
  assert.equal(exoticFruitTypo.maxScorePercent, 35);
  const exoticFruitPreferred = inspectTranslationCandidate('Any Exotic Fruit', 'Bất kỳ loại trái cây ngoại lai nào');
  assert.ok(!exoticFruitPreferred.riskFlags.includes('literal_mistranslation'));
  const preservedVenueWord = inspectTranslationCandidate('Art CafÃ© Cafeteira', 'QuÃ¡n cÃ  phÃª nghá»‡ thuáº­t Cafeteira');
  assert.equal(preservedVenueWord.languageStatus, 'vietnamese');
  assert.ok(!preservedVenueWord.riskFlags.includes('mixed_language'));
  const preservedLoreMinerals = inspectTranslationCandidate(
    'Amethyst is composed of equal parts Oxypin and Volenton.',
    'Tháº¡ch anh tÃ­m Ä‘Æ°á»£c cáº¥u thÃ nh tá»« Oxypin vÃ  Volenton vá»›i tá»· lá»‡ báº±ng nhau.'
  );
  assert.equal(preservedLoreMinerals.languageStatus, 'vietnamese');
  assert.ok(!preservedLoreMinerals.riskFlags.includes('mixed_language'));
  const preservedDimensionCode = inspectTranslationCandidate('4x4 Home', 'NhÃ  4x4');
  assert.equal(preservedDimensionCode.languageStatus, 'vietnamese');
  assert.ok(!preservedDimensionCode.riskFlags.includes('mixed_language'));
  const cameraFlashLoanword = inspectTranslationCandidate('Toggle the camera flash', 'Báº­t/táº¯t Ä‘Ã¨n flash cá»§a mÃ¡y áº£nh');
  assert.equal(cameraFlashLoanword.languageStatus, 'vietnamese');
  assert.ok(!cameraFlashLoanword.riskFlags.includes('mixed_language'));
  const bullTerrierBreed = inspectTranslationCandidate('Bull Terrier', 'ChÃ³ Bull Terrier');
  assert.equal(bullTerrierBreed.languageStatus, 'vietnamese');
  assert.ok(!bullTerrierBreed.riskFlags.includes('mixed_language'));
  const pipeCommandContext = inspectTranslationCandidate(
    'Use GSI to add a moodlet or |sims.add_buff',
    'Sá»­ dá»¥ng GSI Ä‘á»ƒ thÃªm má»™t Moodlet hoáº·c |sims.add_buff'
  );
  assert.equal(pipeCommandContext.languageStatus, 'vietnamese');
  assert.ok(!pipeCommandContext.riskFlags.includes('english_dominant'));
  const noCcGalleryTerm = inspectTranslationCandidate('Modern terrace nocc', 'SÃ¢n thÆ°á»£ng hiá»‡n Ä‘áº¡i nocc');
  assert.equal(noCcGalleryTerm.languageStatus, 'vietnamese');
  assert.ok(!noCcGalleryTerm.riskFlags.includes('mixed_language'));
  const stillEnglishDominant = inspectTranslationCandidate('Listen to Music', 'Listen to Music');
  assert.ok(stillEnglishDominant.riskFlags.includes('source_copy'));

  const simsGlossary = [
    {
      id: 1,
      englishTerm: 'Sims',
      vietnameseTerm: 'Sims',
      rulesContext: 'Plural game identity/proper term. Keep unchanged.',
    },
  ];
  const glossaryPreservedSims = finalizeCandidateEvaluation('4-6 Sims', '4-6 Sims', perfectDraft, {
    glossaryMatches: simsGlossary,
  });
  assert.equal(glossaryPreservedSims.languageStatus, 'vietnamese');
  assert.deepEqual(glossaryPreservedSims.riskFlags, []);
  assert.equal(glossaryPreservedSims.scorePercent, 100);
  assert.equal(glossaryPreservedSims.absoluteScore, 100);
  assert.equal(glossaryPreservedSims.qualityVerdict, 'excellent');

  const glossaryMissingSims = finalizeCandidateEvaluation('4-6 Sims', '4-6 Sims', perfectDraft);
  assert.equal(glossaryMissingSims.languageStatus, 'source_copy');
  assert.ok(glossaryMissingSims.riskFlags.includes('source_copy'));
  assert.ok(glossaryMissingSims.scorePercent <= 20);

  const changedGlossaryTerm = inspectTranslationCandidate('4-6 Sims', '4-6 Sim', {
    glossaryMatches: simsGlossary,
  });
  assert.equal(changedGlossaryTerm.languageStatus, 'unknown');
  assert.deepEqual(changedGlossaryTerm.riskFlags, []);

  const unchangedGenericWord = finalizeCandidateEvaluation('Earn Â§10,000', 'Earn Â§10,000', perfectDraft, {
    glossaryMatches: simsGlossary,
  });
  assert.equal(unchangedGenericWord.languageStatus, 'source_copy');
  assert.ok(unchangedGenericWord.riskFlags.includes('source_copy'));

  const preservedSingleName = finalizeCandidateEvaluation('Kevin', 'Kevin', perfectDraft);
  assert.equal(preservedSingleName.languageStatus, 'vietnamese');
  assert.deepEqual(preservedSingleName.riskFlags, []);
  assert.equal(preservedSingleName.scorePercent, 100);
  const preservedSingleNameSafety = inspectTranslationCandidate('Kevin', 'Kevin');
  assert.equal(shouldUseDeterministicWorkspaceScore(preservedSingleNameSafety), true);
  assert.ok(preservedSingleNameSafety.deterministicPassReason);

  assert.equal(getRagContextProfile('WooHoo'), 'compact_label');
  assert.equal(getRagContextProfile('(From Eating Excellent Gummy Bear Pancakes)'), 'compact_label');
  assert.equal(getRagContextProfile('Make {1.Number} B.F.F.s'), 'compact_label');
  assert.equal(getRagContextProfile('<b>Hello</b>'), 'long_marketing_or_tagged');
  assert.equal(
    getRagContextProfile(
      'Intro copy.\\n\\n<font color="#1A81E1">Expansion Pack Features:</font>\\n\\n<ul><li>Feature</li></ul>'
    ),
    'long_marketing_or_tagged'
  );

  const preservedPlaceName = finalizeCandidateEvaluation('Guam', 'Guam', perfectDraft);
  assert.equal(preservedPlaceName.languageStatus, 'vietnamese');
  assert.deepEqual(preservedPlaceName.riskFlags, []);

  const preservedMultiWordName = finalizeCandidateEvaluation('Casa Del Sol', 'Casa Del Sol', perfectDraft);
  assert.equal(preservedMultiWordName.languageStatus, 'vietnamese');
  assert.deepEqual(preservedMultiWordName.riskFlags, []);

  const preservedCamelName = finalizeCandidateEvaluation('CletusBobs', 'CletusBobs', perfectDraft);
  assert.equal(preservedCamelName.languageStatus, 'vietnamese');
  assert.deepEqual(preservedCamelName.riskFlags, []);

  const preservedAmpersandNames = finalizeCandidateEvaluation('Vernon & Gladys Morse', 'Vernon & Gladys Morse', perfectDraft);
  assert.equal(preservedAmpersandNames.languageStatus, 'vietnamese');
  assert.deepEqual(preservedAmpersandNames.riskFlags, []);

  const genericTitleCasePhrase = finalizeCandidateEvaluation('Bull Terrier', 'Bull Terrier', perfectDraft);
  assert.equal(genericTitleCasePhrase.languageStatus, 'source_copy');
  assert.ok(genericTitleCasePhrase.riskFlags.includes('source_copy'));

  const homestyleCookingSourceCopy = finalizeCandidateEvaluation('Homestyle Cooking', 'Homestyle Cooking', perfectDraft);
  assert.equal(homestyleCookingSourceCopy.languageStatus, 'source_copy');
  assert.ok(homestyleCookingSourceCopy.riskFlags.includes('source_copy'));
  assert.ok(homestyleCookingSourceCopy.scorePercent <= 20);

  const strangerVilleNotesSourceCopy = finalizeCandidateEvaluation('StrangerVille Notes', 'StrangerVille Notes', perfectDraft);
  assert.equal(strangerVilleNotesSourceCopy.languageStatus, 'source_copy');
  assert.ok(strangerVilleNotesSourceCopy.riskFlags.includes('source_copy'));
  assert.ok(strangerVilleNotesSourceCopy.scorePercent <= 20);

  const sadMemorySourceCopy = finalizeCandidateEvaluation('Sad Memory', 'Sad Memory', perfectDraft);
  assert.equal(sadMemorySourceCopy.languageStatus, 'source_copy');
  assert.ok(sadMemorySourceCopy.riskFlags.includes('source_copy'));
  assert.ok(sadMemorySourceCopy.scorePercent <= 20);

  const familySourceCopy = finalizeCandidateEvaluation('Family', 'Family', perfectDraft);
  assert.equal(familySourceCopy.languageStatus, 'source_copy');
  assert.ok(familySourceCopy.riskFlags.includes('source_copy'));

  const camperSourceCopy = finalizeCandidateEvaluation('Camper', 'Camper', perfectDraft);
  assert.equal(camperSourceCopy.languageStatus, 'source_copy');
  assert.ok(camperSourceCopy.riskFlags.includes('source_copy'));
  assert.ok(camperSourceCopy.scorePercent <= 20);

  const camperVietnamese = finalizeCandidateEvaluation('Camper', 'Nguoi Cam Trai', perfectDraft);
  assert.equal(camperVietnamese.languageStatus, 'vietnamese');
  assert.deepEqual(camperVietnamese.riskFlags, []);

  const placeholderLoreExpansion = finalizeCandidateEvaluation(
    'American Longhair description. Jill to change this.',
    'Chu meo long dai My dau tien la san pham tu cuoc gap go huyen thoai giua meo Ba Tu dep nhu mo va meo long ngan My vui tinh, nham truyen cho the he sau mau bac quy gia.',
    perfectDraft
  );
  assert.ok(placeholderLoreExpansion.riskFlags.includes('grounding_hallucination'));
  assert.equal(placeholderLoreExpansion.autoApproveEligible, false);

  const placeholderFaithful = finalizeCandidateEvaluation(
    'American Longhair description. Jill to change this.',
    'M\u00f4 t\u1ea3 gi\u1ed1ng m\u00e8o American Longhair. Jill s\u1ebd ch\u1ec9nh l\u1ea1i ph\u1ea7n n\u00e0y.',
    perfectDraft
  );
  assert.equal(placeholderFaithful.languageStatus, 'vietnamese');
  assert.deepEqual(placeholderFaithful.riskFlags, []);

  const relationshipActionSourceCopy = finalizeCandidateEvaluation('Listen to Blues', 'Listen to Blues', perfectDraft);
  assert.equal(relationshipActionSourceCopy.languageStatus, 'source_copy');
  assert.ok(relationshipActionSourceCopy.riskFlags.includes('source_copy'));

  const seashellsSourceCopy = finalizeCandidateEvaluation('Seashells', 'Seashells', perfectDraft);
  assert.equal(seashellsSourceCopy.languageStatus, 'source_copy');
  assert.ok(seashellsSourceCopy.riskFlags.includes('source_copy'));
  assert.ok(seashellsSourceCopy.scorePercent <= 20);

  const buriedTreasureSourceCopy = finalizeCandidateEvaluation('Buried Treasure', 'Buried Treasure', perfectDraft);
  assert.equal(buriedTreasureSourceCopy.languageStatus, 'source_copy');
  assert.ok(buriedTreasureSourceCopy.riskFlags.includes('source_copy'));
  assert.ok(buriedTreasureSourceCopy.scorePercent <= 20);

  const microscopePrintsSourceCopy = finalizeCandidateEvaluation('Microscope Prints', 'Microscope Prints', perfectDraft);
  assert.equal(microscopePrintsSourceCopy.languageStatus, 'source_copy');
  assert.ok(microscopePrintsSourceCopy.riskFlags.includes('source_copy'));
  assert.ok(microscopePrintsSourceCopy.scorePercent <= 20);

  const broomsSourceCopy = finalizeCandidateEvaluation('Brooms', 'Brooms', perfectDraft);
  assert.equal(broomsSourceCopy.languageStatus, 'source_copy');
  assert.ok(broomsSourceCopy.riskFlags.includes('source_copy'));
  assert.ok(broomsSourceCopy.scorePercent <= 20);

  const wandsSourceCopy = finalizeCandidateEvaluation('Wands', 'Wands', perfectDraft);
  assert.equal(wandsSourceCopy.languageStatus, 'source_copy');
  assert.ok(wandsSourceCopy.riskFlags.includes('source_copy'));
  assert.ok(wandsSourceCopy.scorePercent <= 20);

  const spaceRocksSourceCopy = finalizeCandidateEvaluation('Space Rocks', 'Space Rocks', perfectDraft);
  assert.equal(spaceRocksSourceCopy.languageStatus, 'source_copy');
  assert.ok(spaceRocksSourceCopy.riskFlags.includes('source_copy'));
  assert.ok(spaceRocksSourceCopy.scorePercent <= 20);

  const blueSourceCopy = finalizeCandidateEvaluation('Blue', 'Blue', perfectDraft);
  assert.equal(blueSourceCopy.languageStatus, 'source_copy');
  assert.ok(blueSourceCopy.riskFlags.includes('source_copy'));
  assert.ok(blueSourceCopy.scorePercent <= 20);

  const nestedPluralPlaceholderOnly = finalizeCandidateEvaluation(
    '{0.Number} {S0.{S1.ObjectName}}{P0.{P1.ObjectName}}',
    '{0.Number} {S0.{S1.ObjectName}}{P0.{P1.ObjectName}}',
    perfectDraft
  );
  assert.equal(nestedPluralPlaceholderOnly.languageStatus, 'vietnamese');
  assert.deepEqual(nestedPluralPlaceholderOnly.riskFlags, []);

  const weakHotSauceDraft = {
    score: 78,
    rubric: {
      meaningAccuracy: 78,
      vietnameseNaturalness: 78,
      terminologyConsistency: 78,
      simsTone: 78,
      formatIntegrity: 100,
      contextFit: 78,
    },
    reasoning: 'LLM draft score.',
  };
  const preferredHotSauce = finalizeCandidateEvaluation('Hot Sauce', 'Tương Ớt', weakHotSauceDraft);
  assert.equal(preferredHotSauce.languageStatus, 'vietnamese');
  assert.deepEqual(preferredHotSauce.riskFlags, []);
  assert.ok(preferredHotSauce.scorePercent >= 98);
  assert.equal(preferredHotSauce.qualityVerdict, 'excellent');

  const sentenceCaseHotSauce = finalizeCandidateEvaluation('Hot Sauce', 'Tương ớt', perfectDraft);
  assert.ok(sentenceCaseHotSauce.scorePercent <= 94);
  assert.equal(sentenceCaseHotSauce.autoApproveEligible, false);

  const acceptableHotSauce = finalizeCandidateEvaluation('Hot Sauce', 'Nước Sốt Cay', {
    ...weakHotSauceDraft,
    score: 60,
  });
  assert.equal(acceptableHotSauce.languageStatus, 'vietnamese');
  assert.deepEqual(acceptableHotSauce.riskFlags, []);
  assert.ok(acceptableHotSauce.scorePercent >= 90);

  const literalHotSauce = finalizeCandidateEvaluation('Hot Sauce', 'Sốt nóng', perfectDraft);
  assert.ok(literalHotSauce.riskFlags.includes('literal_mistranslation'));
  assert.ok(literalHotSauce.scorePercent <= 35);
  assert.ok(literalHotSauce.absoluteScore <= 35);
  assert.equal(literalHotSauce.qualityVerdict, 'bad');
  assert.equal(literalHotSauce.autoApproveEligible, false);
  assert.equal(shouldUseDeterministicWorkspaceScore(inspectTranslationCandidate('Hot Sauce', 'Sốt nóng')), true);

  const preferredDiagonalIntersection = finalizeCandidateEvaluation(
    'Invalid Diagonal Intersection.',
    'Giao Điểm Đường Chéo Không Hợp Lệ.',
    weakHotSauceDraft
  );
  assert.equal(preferredDiagonalIntersection.languageStatus, 'vietnamese');
  assert.deepEqual(preferredDiagonalIntersection.riskFlags, []);
  assert.ok(preferredDiagonalIntersection.scorePercent >= 98);

  const sentenceCaseDiagonalIntersection = finalizeCandidateEvaluation(
    'Invalid Diagonal Intersection.',
    'Giao điểm đường chéo không hợp lệ.',
    perfectDraft
  );
  assert.ok(sentenceCaseDiagonalIntersection.scorePercent <= 94);

  const lessPreciseDiagonalIntersection = finalizeCandidateEvaluation(
    'Invalid Diagonal Intersection.',
    'Giao điểm chéo không hợp lệ.',
    perfectDraft
  );
  assert.ok(lessPreciseDiagonalIntersection.scorePercent <= 88);

  const preferredFlatRoundRoof = finalizeCandidateEvaluation(
    'Roof - Flat Round',
    'Mái Nhà - Phẳng Tròn',
    weakHotSauceDraft
  );
  assert.equal(preferredFlatRoundRoof.formatStatus, 'pass');
  assert.deepEqual(preferredFlatRoundRoof.riskFlags, []);
  assert.ok(preferredFlatRoundRoof.scorePercent >= 98);
  assert.equal(preferredFlatRoundRoof.qualityVerdict, 'excellent');

  const missingRoofSeparator = finalizeCandidateEvaluation(
    'Roof - Flat Round',
    'Mái Nhà Phẳng Tròn',
    perfectDraft
  );
  assert.equal(missingRoofSeparator.formatStatus, 'mismatch');
  assert.ok(missingRoofSeparator.riskFlags.includes('format_mismatch'));
  assert.ok(missingRoofSeparator.scorePercent <= 50);
  assert.ok((missingRoofSeparator.absoluteScore ?? 100) <= 50);
  assert.equal(missingRoofSeparator.autoApproveEligible, false);

  const currentFlatRoundRoofWinner = finalizeCandidateEvaluation(
    'Roof - Flat Round',
    'Mái Phẳng Hình Tròn',
    perfectDraft
  );
  assert.equal(currentFlatRoundRoofWinner.formatStatus, 'mismatch');
  assert.ok(currentFlatRoundRoofWinner.scorePercent <= 50);

  const wooHooGlossary = [
    {
      id: 2,
      englishTerm: 'WooHoo',
      vietnameseTerm: 'WooHoo',
      rulesContext: 'Simlish/game-specific interaction. Keep unchanged.',
    },
  ];
  const glossaryPreservedWooHoo = finalizeCandidateEvaluation('(From WooHoo)', '(From WooHoo)', perfectDraft, {
    glossaryMatches: wooHooGlossary,
  });
  assert.equal(glossaryPreservedWooHoo.languageStatus, 'vietnamese');
  assert.deepEqual(glossaryPreservedWooHoo.riskFlags, []);
  const missingWooHooGlossary = finalizeCandidateEvaluation('(From WooHoo)', '(From WooHoo)', perfectDraft);
  assert.equal(missingWooHooGlossary.languageStatus, 'source_copy');

  const glossaryAwareBatchValidation = validateBatchTranslationResult(
    { englishText: '4-6 Sims' },
    '4-6 Sims',
    'Glossary-preserved Sims term.',
    { glossaryMatches: simsGlossary }
  );
  assert.equal(glossaryAwareBatchValidation.validation, null);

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

  // Square brackets: a spaced note stays translated; a token the AI turned into words is put back.
  const bracketNote = repairGeneratedProtectedSyntax('A tunnel [insert witty comment here].', 'Một đường hầm [chèn lời bình dí dỏm vào đây].');
  assert.equal(bracketNote.text, 'Một đường hầm [chèn lời bình dí dỏm vào đây].');
  assert.equal(bracketNote.comparison.matches, true);
  const bracketToken = repairGeneratedProtectedSyntax('[PH] said hi', '[CHỜ ĐIỀN] chào');
  assert.equal(bracketToken.text, '[PH] chào');
  assert.equal(bracketToken.comparison.matches, true);
  const blackedOut = repairGeneratedProtectedSyntax('[REDACTED] said hi', '[BẢO MẬT] chào');
  assert.equal(blackedOut.text, '[BẢO MẬT] chào', 'a blacked-out word is text, so its translation stays');
  assert.equal(blackedOut.comparison.matches, true);
  const bracketMixed = repairGeneratedProtectedSyntax('[PH] then [insert a joke]', '[chèn trò đùa]');
  assert.equal(bracketMixed.comparison.matches, false, 'a dropped token next to a note is not guessed back');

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

  // Gender branches may carry Vietnamese words, but the branch letters and slot must still match.
  const genderSource = '{0.SimFirstName} misses {M0.his}{F0.her} friend. {M0.He}{F0.She} is sad.';
  assert.equal(
    compareProtectedSyntax(genderSource, '{0.SimFirstName} nhớ bạn {M0.của cậu ấy}{F0.của cô ấy}. {M0.Cậu ấy}{F0.Cô ấy} buồn.').matches,
    true
  );
  assert.equal(compareProtectedSyntax(genderSource, '{0.SimFirstName} nhớ bạn {M0.his}{F0.her}. {M0.He}{F0.She} buồn.').matches, true);
  assert.equal(compareProtectedSyntax(genderSource, '{0.SimFirstName} nhớ bạn {M1.của cậu ấy}{F1.của cô ấy}. {M0.Cậu ấy}{F0.Cô ấy} buồn.').matches, false);
  assert.equal(compareProtectedSyntax(genderSource, '{0.SimFirstName} nhớ bạn {F0.của cô ấy}{M0.của cậu ấy}. {M0.Cậu ấy}{F0.Cô ấy} buồn.').matches, true);
  assert.equal(compareProtectedSyntax(genderSource, '{0.SimFirstName} nhớ bạn {M0.của cậu ấy}. {M0.Cậu ấy}{F0.Cô ấy} buồn.').matches, false);
  // A whole gender pair may be left out (a repeated possessive) and placeholders may move; a lone branch or an extra pair still fails.
  const omittedPair = compareProtectedSyntax(genderSource, '{0.SimFirstName} nhớ bạn mình. {M0.Cậu ấy}{F0.Cô ấy} buồn.');
  assert.equal(omittedPair.matches, true);
  assert.deepEqual(omittedPair.missing, []);
  assert.equal(compareProtectedSyntax(genderSource, '{0.SimFirstName} nhớ bạn mình. Buồn quá.').matches, true);
  assert.equal(compareProtectedSyntax(genderSource, 'Bạn ấy nhớ bạn mình. {M0.Cậu ấy}{F0.Cô ấy} buồn.').matches, false);
  assert.equal(compareProtectedSyntax(genderSource, '{0.SimFirstName} nhớ bạn mình. {F0.Cô ấy} buồn.').matches, false);
  assert.equal(
    compareProtectedSyntax(genderSource, '{M0.Cậu ấy}{F0.Cô ấy} và {0.SimFirstName} nhớ bạn mình.').matches,
    true
  );
  assert.equal(
    compareProtectedSyntax(genderSource, '{0.SimFirstName} nhớ bạn {M0.cậu ấy}{F0.cô ấy}. {M0.Cậu ấy}{F0.Cô ấy} buồn {M0.lắm}{F0.lắm}.').matches,
    false
  );
  assert.equal(compareProtectedSyntax('{M0.<b>Happy</b>}{F0.<b>Happy</b>} day', 'Ngày vui').matches, false);
  assert.equal(compareProtectedSyntax('{M0.he}{F0.she}\\n{M0.his}{F0.her}', '\\n{M0.của cậu ấy}{F0.của cô ấy}').matches, true);
  assert.equal(compareProtectedSyntax('{M0.he} {F0.she}', 'Bạn ấy').matches, false);
  // A dropped pair plus a lost line break is not repaired, because the break could land on the wrong branch.
  for (const [source, candidate] of [
    ['Hi {M0.he}{F0.she}\\n{M0.his}{F0.her} dog', 'Chào {M0.chó cậu}{F0.chó cô}'],
    ['{M0.he}{F0.she}\\n{M0.his}{F0.her}', '{M0.của cậu ấy}{F0.của cô ấy}'],
  ]) {
    const repaired = repairGeneratedProtectedSyntax(source, candidate).text;
    assert.equal(repaired, candidate);
    assert.equal(compareProtectedSyntax(source, repaired).matches, false);
  }
  assert.equal(compareProtectedSyntax('{M0.he}{F0.she} met {M0.his}{F0.her} friend', '{M0.Cậu ấy}{F0.Cô ấy} gặp bạn').matches, true);
  // Long strings with many protected items must not overflow the stack.
  const manyTags = '<b>a</b>'.repeat(4000);
  assert.equal(compareProtectedSyntax(manyTags, manyTags).matches, true);
  // An omitted pair before later branches with the same keys must not steal them.
  assert.equal(compareProtectedSyntax('{M0.his}{F0.her} friend: {M0.He} / {F0.She}', 'Bạn: {M0.Anh ấy} / {F0.Cô ấy}').matches, true);
  assert.equal(compareProtectedSyntax('{0.SimFirstName} won', '{0.TênSim} thắng').matches, false);
  assert.equal(
    repairGeneratedProtectedSyntax(genderSource, '{0.SimFirstName} nhớ bạn {M0.của cậu ấy}{F0.của cô ấy}. {M0.Cậu ấy}{F0.Cô ấy} buồn.').text,
    '{0.SimFirstName} nhớ bạn {M0.của cậu ấy}{F0.của cô ấy}. {M0.Cậu ấy}{F0.Cô ấy} buồn.'
  );
  // Protected syntax inside a branch, nested branches and other letters still have to match exactly.
  assert.equal(compareProtectedSyntax('{M0.<b>Happy</b>}{F0.<b>Happy</b>}', '{M0.<b>Vui</b>}{F0.<b>Vui</b>}').matches, true);
  assert.equal(compareProtectedSyntax('{M0.<b>Happy</b>}{F0.<b>Happy</b>}', '{M0.Vui}{F0.Vui}').matches, false);
  assert.equal(compareProtectedSyntax('{M0.§100 tip}{F0.§100 tip}', '{M0.§999 boa}{F0.§999 boa}').matches, false);
  assert.equal(compareProtectedSyntax('{M0.{0.SimFirstName}}', '{M0.{0.TênSim}}').matches, false);
  assert.equal(compareProtectedSyntax('{N0.x}', '{N1.y}').matches, false);
  assert.equal(compareProtectedSyntax('{M0.Hello\\nworld}{F0.Hello world}', '{M0.Xin\\nchào}{F0.Xin chào}').matches, true);
  assert.equal(compareProtectedSyntax('{M0.Hello\\nworld}{F0.Hello world}', '{M0.Xin chào}{F0.Xin\\nchào}').matches, false);
  // Number, setting and they branches are translated like gender ones.
  assert.equal(compareProtectedSyntax('{1.Number} {S1.Cat}{P1.Cats}', '{1.Number} {S1.con mèo}{P1.con mèo}').matches, true);
  assert.equal(compareProtectedSyntax('{T0.Mess Around}{DAE0.WooHoo}', '{T0.Tình Tứ}{DAE0.Ân Ái}').matches, true);
  assert.equal(compareProtectedSyntax('{S.Fish Taco}{P.Fish Tacos}', '{S.Bánh Taco Cá}{P.Bánh Taco Cá}').matches, true);
  assert.equal(compareProtectedSyntax('{S.Fish Taco}{P.Fish Tacos}', '{S0.Bánh Taco Cá}{P0.Bánh Taco Cá}').matches, false);
  assert.equal(compareProtectedSyntax('{M0.he}{F0.she}{N0.they}', '{M0.anh ấy}{F0.cô ấy}{N0.họ}').matches, true);
  assert.equal(compareProtectedSyntax('{M0.he}{F0.she}{N0.they}', '{M0.anh ấy}{F0.cô ấy}').matches, false);
  // Placeholders may move between the same tags, but never across a tag.
  assert.equal(compareProtectedSyntax('{0.SimFirstName} gave {1.SimFirstName} a gift.', '{1.SimFirstName} nhận quà từ {0.SimFirstName}.').matches, true);
  assert.equal(compareProtectedSyntax('<b>{0.SimFirstName}</b> won', '<b></b>{0.SimFirstName} thắng').matches, false);
  assert.equal(compareProtectedSyntax('<b>a</b><i>b</i>', '<i>b</i><b>a</b>').matches, false);
  assert.equal(compareProtectedSyntax('{0.String} %s {1.String}', '{0.String} {1.String} %s').matches, false);
  // A {N.SimPronoun...} token may be left out or written as a plain branch group of its slot, nothing else.
  assert.equal(compareProtectedSyntax('{0.SimFirstName} lost {0.SimPronounPossessiveDependent} keys.', '{0.SimFirstName} làm mất chìa khoá.').matches, true);
  assert.equal(compareProtectedSyntax('Tell {0.SimPronounObjective|xxUpper} now.', 'Nói với {M0.cậu ấy}{F0.cô ấy} ngay.').matches, true);
  assert.equal(compareProtectedSyntax('Tell {0.SimPronounObjective} now.', 'Nói với {M1.cậu ấy}{F1.cô ấy} ngay.').matches, false);
  assert.equal(compareProtectedSyntax('Tell {0.SimPronounObjective} now.', 'Nói với {M0.cậu ấy} ngay.').matches, false);
  assert.equal(compareProtectedSyntax('Tell {0.SimFirstName} now.', 'Nói ngay.').matches, false);
  // A pronoun token may only become a full M/F gender group.
  assert.equal(compareProtectedSyntax('Tell {0.SimPronounObjective} now.', 'Nói với {X0.a}{Y0.b} ngay.').matches, false);
  assert.equal(compareProtectedSyntax('Tell {0.SimPronounObjective} now.', 'Nói với {S0.him}{P0.them} ngay.').matches, false);
  assert.equal(compareProtectedSyntax('Tell {0.SimPronounObjective} now.', 'Nói với {M0.him}{N0.them} ngay.').matches, false);
  // {P0.ObjectName} is a token, not a branch with words.
  const graft = 'Graft with {P0.ObjectName} to get {P1.ObjectName}';
  assert.equal(compareProtectedSyntax(graft, 'Ghép với {P0.cây} để có {P1.hoa}').matches, false);
  assert.equal(compareProtectedSyntax(graft, 'Ghép với {P0.ObjectName} để có {P1.ObjectName}').matches, true);
  assert.equal(hasGenderBranch(graft), false);
  // A gender or slotless branch whose English word happens to be a field name is still translatable.
  assert.equal(compareProtectedSyntax('{M0.Money}{F0.Money}', '{M0.Tiền}{F0.Tiền}').matches, true);
  assert.equal(compareProtectedSyntax('{S.String}{P.Strings}', '{S.Dây}{P.Dây}').matches, true);
  // Gender and numbered verb groups may be dropped; noun and name branches may not.
  assert.equal(compareProtectedSyntax('{0.SimFirstName} {S0.is}{P0.are} happy', '{0.SimFirstName} vui').matches, true);
  assert.equal(compareProtectedSyntax('{0.SimFirstName} {S0.needs}{P0.need} food', '{0.SimFirstName} cần đồ ăn').matches, true);
  assert.equal(compareProtectedSyntax('{1.Number} {S1.Cat}{P1.Cats}', '{1.Number}').matches, false);
  // Adjacent gender and number branches are separate units, and a dropped verb never takes a required noun's match.
  assert.equal(compareProtectedSyntax('{M0.his}{F0.her}{S0.Cat}{P0.Cats}', '{S0.mèo}{P0.mèo}').matches, true);
  assert.equal(
    compareProtectedSyntax('{0.SimFirstName} {S0.is}{P0.are} watching {S0.Cat}{P0.Cats}', '{0.SimFirstName} xem {S0.mèo}{P0.mèo}').matches,
    true
  );
  assert.equal(compareProtectedSyntax("Let's {T0.Mess Around}{DAE0.WooHoo}!", 'Cùng nào!').matches, false);
  assert.equal(compareProtectedSyntax('{0.SimFirstName} ate {S.Fish Taco}{P.Fish Tacos}', '{0.SimFirstName} đã ăn').matches, false);
  // A repeated letter starts a new group, so one of two adjacent pairs may still be dropped.
  assert.equal(compareProtectedSyntax('{M0.his }{F0.her }{M0.brother}{F0.sister}', '{M0.anh trai}{F0.chị gái}').matches, true);
  // Line breaks are not guessed into a candidate whose placeholders moved.
  assert.equal(
    repairGeneratedProtectedSyntax('{0.SimFirstName}\\n{1.SimFirstName} won', '{1.SimFirstName} thua {0.SimFirstName}').text,
    '{1.SimFirstName} thua {0.SimFirstName}'
  );
  // Repair leaves a valid reordered candidate alone instead of swapping its placeholders back by position.
  assert.equal(
    repairGeneratedProtectedSyntax('{0.SimFirstName} gave {1.SimFirstName} a gift.', '{1.SimFirstName} nhận quà từ {0.SimFirstName}.').text,
    '{1.SimFirstName} nhận quà từ {0.SimFirstName}.'
  );
  // Case-sensitive tag attributes are still restored by repair, outside and inside gender branches.
  assert.equal(
    repairGeneratedProtectedSyntax('Read <a href="https://example.com/Help">this</a>.', 'Đọc <a href="https://example.com/help">mục này</a>.').text,
    'Đọc <a href="https://example.com/Help">mục này</a>.'
  );
  assert.equal(compareProtectedSyntax('{M0.<a href="/Help">he</a>}', '{M0.<a href="/help">cậu ấy</a>}').matches, false);
  // A dropped line break next to a translated branch is restored and keeps the Vietnamese words.
  const repairedGenderBreak = repairGeneratedProtectedSyntax('Hello\\n{M0.he}{F0.she} left.', 'Xin chào {M0.cậu ấy}{F0.cô ấy} đã đi.');
  assert.equal(repairedGenderBreak.text, 'Xin chào\\n{M0.cậu ấy}{F0.cô ấy} đã đi.');
  assert.equal(repairedGenderBreak.comparison.matches, true);
  assert.equal(
    repairGeneratedProtectedSyntax('{M0.He}{F0.She} left.\\nBye.', '{M0.Cậu ấy}{F0.Cô ấy} đã đi. Tạm biệt.').comparison.matches,
    false
  );

  const marketingSourceWithLiteralBreaks =
    'Intro copy.\\n\\n<font color="#1A81E1">Expansion Pack Features:</font>\\n\\n<ul type="circle"><li>An Endless Journey</li></ul>\\n\\nFooter <span class="link"><a href="event:https://www.ea.com/legal/user-agreement">EA User Agreement</a></span>.';
  const marketingCandidateOneLine =
    'Mo dau. <font color="#1A81E1">Tinh nang Goi Mo Rong:</font> <ul type="circle"><li>Hanh Trinh Vo Tan</li></ul> Chan trang <span class="link"><a href="event:https://www.ea.com/legal/user-agreement">Thoa Thuan Nguoi Dung EA</a></span>.';
  const repairedMarketingBreaks = repairGeneratedProtectedSyntax(
    marketingSourceWithLiteralBreaks,
    marketingCandidateOneLine
  );
  assert.equal(repairedMarketingBreaks.comparison.matches, true);
  assert.ok(repairedMarketingBreaks.text.includes('\\n\\n<font color="#1A81E1">'));
  assert.ok(repairedMarketingBreaks.text.includes('</font>\\n\\n<ul type="circle">'));
  assert.ok(repairedMarketingBreaks.text.includes('</ul>\\n\\nChan trang'));
  assert.deepEqual(repairedMarketingBreaks.comparison.lineBreaks.source, [
    '\\n',
    '\\n',
    '\\n',
    '\\n',
    '\\n',
    '\\n',
  ]);
  // A real CRLF source matches an LF translation (editor saves LF), but not an escaped \n or a missing break.
  assert.equal(compareProtectedSyntax('Line one.\r\nLine two.\r\n', 'Dòng một.\nDòng hai.\n').matches, true);
  assert.equal(compareProtectedSyntax('Line one.\r\nLine two.', 'Dòng một.\\nDòng hai.').matches, false);
  assert.equal(compareProtectedSyntax('Line one.\r\nLine two.', 'Dòng một. Dòng hai.').matches, false);
  assert.equal(repairGeneratedProtectedSyntax('Line one.\r\nLine two.', 'Dòng một.\nDòng hai.').changed, false);

  const closeTieCandidates: Parameters<typeof applyCandidateCloseTiePolicy>[0] = [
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
  ];
  const tiedScores = applyCandidateCloseTiePolicy(closeTieCandidates, 95);
  assert.equal(tiedScores[0].autoApproveEligible, false);
  assert.equal(tiedScores[1].autoApproveEligible, false);
  assert.ok(tiedScores[0].riskFlags?.includes('close_tie'));
  assert.ok(tiedScores[1].riskFlags?.includes('close_tie'));

  // The service wrappers pass env.AUTO_APPROVE_MIN_SCORE_PERCENT to the domain policy and return the same result.
  const envMinScorePercent = Number(process.env.AUTO_APPROVE_MIN_SCORE_PERCENT);
  for (const score of [10, 9.5, 9.4]) {
    const draft = { ...perfectDraft, score };
    assert.deepEqual(
      serviceFinalizeCandidateEvaluation(source, goodVietnamese, draft),
      finalizeCandidateEvaluationAt(source, goodVietnamese, draft, envMinScorePercent)
    );
  }
  assert.deepEqual(
    serviceApplyCandidateCloseTiePolicy(closeTieCandidates),
    applyCandidateCloseTiePolicy(closeTieCandidates, envMinScorePercent)
  );
  const thresholdDraft = { ...perfectDraft, score: 9.5 };
  assert.equal(finalizeCandidateEvaluationAt(source, goodVietnamese, thresholdDraft, 95).autoApproveEligible, true);
  assert.equal(finalizeCandidateEvaluationAt(source, goodVietnamese, thresholdDraft, 96).autoApproveEligible, false);
  assert.deepEqual(applyCandidateCloseTiePolicy(closeTieCandidates, 99), closeTieCandidates);

  await assert.rejects(
    withEvaluationLlmTimeout(() => new Promise(() => undefined), 20, 'unit test timeout'),
    EvaluationTimeoutError
  );

  const malformedBatchEvaluationOutput = `\`\`\`json
{
  "optionScores": {
    "suggestion:455063": {
      "score": 90,
      "rubric": {
        "meaningAccuracy": 100,
        "vietnameseNaturalness": 90,
        "terminologyConsistency": 95,
        "simsTone": 95,
        "formatIntegrity": 100,
        "contextFit": 100
      },
      "reasoning": "Strong option."
    }
    "suggestion:109774": {
      "score": 30,
      "rubric": {
        "meaningAccuracy": 70,
        "vietnameseNaturalness": 50,
        "terminologyConsistency": 60,
        "simsTone": 70,
        "formatIntegrity": 10,
        "contextFit": 50
      },
      "reasoning": "Critical format failure."
    }
  }
}
\`\`\``;
  const recoveredBatchScores = parseWorkspaceOptionBatchEvaluationOutput(malformedBatchEvaluationOutput, [
    'suggestion:455063',
    'suggestion:109774',
  ]);
  assert.equal(recoveredBatchScores.optionScores.length, 2);
  assert.equal(recoveredBatchScores.optionScores[0].optionKey, 'suggestion:455063');
  assert.equal(recoveredBatchScores.optionScores[0].score, 90);
  assert.equal(recoveredBatchScores.optionScores[0].reasoning, 'Strong option.');
  assert.equal(recoveredBatchScores.optionScores[1].optionKey, 'suggestion:109774');
  assert.equal(recoveredBatchScores.optionScores[1].rubric.formatIntegrity, 10);
  assert.equal(recoveredBatchScores.optionScores[1].reasoning, 'Critical format failure.');

  const malformedBatchWithQualityVerdictTail = `"suggestion:455073": {
    "score": 95,
    "rubric": {
      "meaningAccuracy": 100,
      "vietnameseNaturalness": 95,
      "terminologyConsistency": 95,
      "simsTone": 95,
      "formatIntegrity": 100,
      "contextFit": 95
    },
    "reasoning": "This candidate is excellent."
  }, "qualityVerdict": "excellent"}, "suggestion:109757": {
    "score": 75,
    "rubric": {
      "meaningAccuracy": 85,
      "vietnameseNaturalness": 75,
      "terminologyConsistency": 85,
      "simsTone": 75,
      "formatIntegrity": 90,
      "contextFit": 85
    },
    "reasoning": "Other option mentions \\"Luyen Tap Trong Lop Gap Go\\"."
  }`;
  const recoveredQualityTail = parseWorkspaceOptionBatchEvaluationOutput(malformedBatchWithQualityVerdictTail, [
    'suggestion:455073',
    'suggestion:109757',
  ]);
  assert.equal(recoveredQualityTail.optionScores[0].optionKey, 'suggestion:455073');
  assert.equal(recoveredQualityTail.optionScores[0].reasoning, 'This candidate is excellent.');
  assert.ok(!recoveredQualityTail.optionScores[0].reasoning.includes('suggestion:109757'));

  const partialBatchReconciliation = reconcileWorkspaceOptionBatchScores(
    { optionScores: [recoveredBatchScores.optionScores[0]] },
    ['suggestion:455063', 'suggestion:109774']
  );
  assert.deepEqual(
    partialBatchReconciliation.acceptedScores.map((score) => score.optionKey),
    ['suggestion:455063']
  );
  assert.deepEqual(partialBatchReconciliation.missingOptionKeys, ['suggestion:109774']);
  assert.ok(partialBatchReconciliation.warnings.some((warning) => warning.includes('LLM omitted 1')));

  const duplicateAndUnknownReconciliation = reconcileWorkspaceOptionBatchScores(
    {
      optionScores: [
        recoveredBatchScores.optionScores[0],
        recoveredBatchScores.optionScores[0],
        { ...recoveredBatchScores.optionScores[1], optionKey: 'suggestion:unknown' },
      ],
    },
    ['suggestion:455063', 'suggestion:109774']
  );
  assert.deepEqual(
    duplicateAndUnknownReconciliation.acceptedScores.map((score) => score.optionKey),
    ['suggestion:455063']
  );
  assert.deepEqual(duplicateAndUnknownReconciliation.missingOptionKeys, ['suggestion:109774']);
  assert.ok(duplicateAndUnknownReconciliation.warnings.some((warning) => warning.includes('duplicate')));
  assert.ok(duplicateAndUnknownReconciliation.warnings.some((warning) => warning.includes('unknown')));

  const staleQueuedProgress = sanitizeOpsJobProgressForState(
    {
      stage: 'failed',
      completed: 0,
      total: 5,
      message: 'Previous worker attempt failed.',
    },
    'waiting'
  ) as Record<string, unknown>;
  assert.equal(staleQueuedProgress.stage, 'queued');
  assert.equal(staleQueuedProgress.previousStage, 'failed');
  assert.equal(staleQueuedProgress.previousMessage, 'Previous worker attempt failed.');

  const runJobId = getEvaluationRunJobId(2117);
  assert.match(runJobId, /^eval-translation-2117-[a-z0-9]+-[a-z0-9]+$/);
  assert.equal(getWorkspaceQueueTaskKind({ id: runJobId, data: { translationId: 2117 } }), 'evaluation');
  assert.deepEqual(collectTranslationIdsFromJob({ id: runJobId, data: {} }), [2117]);
  assert.equal(getWorkspaceQueueTaskKind({ id: 'custom-job-id', data: { translationId: 2117 } }), 'evaluation');
  const evalChunkJobId = getEvaluationChunkJobId(0, [183, 11611, 13205]);
  assert.match(evalChunkJobId, /^eval-chunk-[0-9]+-0-183-11611-13205$/);
  assert.equal(
    getWorkspaceQueueTaskKind({
      id: evalChunkJobId,
      data: { taskKind: 'evaluation', translationIds: [183, 11611, 13205] },
    }),
    'evaluation'
  );
  assert.deepEqual(
    collectTranslationIdsFromJob({ id: evalChunkJobId, data: { translationIds: [183, 11611, 13205] } }),
    [183, 11611, 13205]
  );
  assert.equal(
    getWorkspaceQueueTaskKind({
      id: 'batch-translate-chunk-unit-0-183-11611',
      data: { taskKind: 'batch_translate', translationIds: [183, 11611] },
    }),
    'batch_translate'
  );
  assert.equal(
    getWorkspaceQueueTaskKind({
      id: getWorkspaceBulkAiJobId('evaluate'),
      data: { operation: 'evaluate', filters: {}, chunkSize: 10 },
    }),
    'bulk_ai'
  );

  const trustedOperationalOnly = buildRagMemoryTrustReport(
    {
      semanticMemoryRows: 100,
      approvedTranslations: 100,
      missingApprovedMemory: 0,
    },
    {
      retrievalVersion: 'unit-test',
      rerank: {
        enabled: true,
        strategy: 'test',
        timeoutMs: 1,
        modelName: 'test',
      },
      traces: {
        total: 10,
        latestAt: null,
        warningTraces: 10,
        rerankUsed: 0,
        rerankFallbacks: 10,
        averageLatencyMs: null,
      },
      evaluationCases: {
        total: 50,
        latestUpdatedAt: null,
      },
      latestMetrics: {
        runId: 1,
        createdAt: new Date(0).toISOString(),
        retrievalVersion: 'unit-test',
        evaluatedCases: 50,
        metrics: {
          recallAtSelected: 1,
          approvedEvidenceCoverage: 1,
          warningRate: 1,
          qualityWarningRate: 0,
          operationalWarningRate: 1,
          rerankFallbackRate: 1,
        },
      },
    } satisfies RagHealthReport['ragQuality']
  );
  assert.equal(trustedOperationalOnly.memoryTrustState, 'trusted');

  const blockedQualityWarnings = buildRagMemoryTrustReport(
    {
      semanticMemoryRows: 100,
      approvedTranslations: 100,
      missingApprovedMemory: 0,
    },
    {
      retrievalVersion: 'unit-test',
      rerank: {
        enabled: true,
        strategy: 'test',
        timeoutMs: 1,
        modelName: 'test',
      },
      traces: {
        total: 10,
        latestAt: null,
        warningTraces: 10,
        rerankUsed: 0,
        rerankFallbacks: 0,
        averageLatencyMs: null,
      },
      evaluationCases: {
        total: 50,
        latestUpdatedAt: null,
      },
      latestMetrics: {
        runId: 2,
        createdAt: new Date(0).toISOString(),
        retrievalVersion: 'unit-test',
        evaluatedCases: 50,
        metrics: {
          recallAtSelected: 1,
          approvedEvidenceCoverage: 1,
          warningRate: 1,
          qualityWarningRate: 1,
          operationalWarningRate: 0,
          rerankFallbackRate: 0,
        },
      },
    } satisfies RagHealthReport['ragQuality']
  );
  assert.equal(blockedQualityWarnings.memoryTrustState, 'bootstrap');

  const strongApprovedEvidence: RagEvidenceItem[] = [
    {
      id: 'approved:1',
      kind: 'approved_memory',
      trustLevel: 'high',
      sourceLabel: 'Approved semantic memory',
      englishText: 'The Lofty Looker',
      vietnameseText: 'Cua so nhin tu loft',
      referenceText: 'Cua so nhin tu loft',
      pack: 'BASE_GAME',
      locale: null,
      instanceId: '0x001D4404',
      translationId: 1,
      memoryId: 1,
      sourceId: null,
      distance: 0.01,
      vectorSimilarity: 0.99,
      lexicalOverlap: 1,
      packScopeScore: 1,
      exactSourceScore: 0,
      protectedSyntaxScore: 1,
      provenanceScore: 0.92,
      recencyScore: 1,
      fusionScore: 0.9,
      selected: true,
      rationale: 'unit test evidence',
    },
  ];
  const optionalTimeoutWarning = 'source_timeout:dictionary_vector_lexical:RAG source dictionary_vector_lexical timed out after 8000ms.';
  const optionalSplit = splitRagWarnings([optionalTimeoutWarning], {
    selectedEvidence: strongApprovedEvidence,
    sourceDiagnostics: [
      {
        label: 'dictionary_vector_lexical',
        sourceTier: 'optional',
        sourceTimeoutMs: 8000,
        warning: optionalTimeoutWarning,
        latencyMs: 8000,
        cacheHit: false,
      },
    ],
  });
  assert.deepEqual(optionalSplit.qualityWarnings, []);
  assert.deepEqual(optionalSplit.operationalWarnings, [optionalTimeoutWarning]);
  assert.equal(
    getRagContextCompleteness({
      selectedEvidence: strongApprovedEvidence,
      qualityWarnings: optionalSplit.qualityWarnings,
      operationalWarnings: optionalSplit.operationalWarnings,
    }),
    'degraded_safe'
  );
  const ragMetadata = buildEvaluationMetadata({
    evaluationPrompt: 'unit',
    contextPack: {
      selectedEvidence: strongApprovedEvidence,
      evidenceWarnings: [optionalTimeoutWarning],
      qualityWarnings: optionalSplit.qualityWarnings,
      operationalWarnings: optionalSplit.operationalWarnings,
      contextCompleteness: 'degraded_safe',
      retrievalTrace: { retrievalVersion: 'unit-test' },
    },
  });
  assert.deepEqual(ragMetadata.qualityWarnings, []);
  assert.deepEqual(ragMetadata.operationalWarnings, [optionalTimeoutWarning]);
  assert.equal(ragMetadata.contextCompleteness, 'degraded_safe');
  const glossaryPinnedStrongMemoryMetadata = buildEvaluationMetadata({
    evaluationPrompt: 'unit',
    contextPack: {
      selectedEvidence: [
        {
          ...strongApprovedEvidence[0],
          id: 'glossary:trait',
          kind: 'glossary',
          trustLevel: 'critical',
          sourceLabel: 'Locked glossary',
          englishText: 'Trait',
          vietnameseText: 'Đặc Điểm',
          referenceText: 'Đặc Điểm',
        },
        ...strongApprovedEvidence,
      ],
      evidenceWarnings: [],
      qualityWarnings: [],
      operationalWarnings: [],
      contextCompleteness: 'complete',
      retrievalTrace: { retrievalVersion: 'unit-test' },
    },
  });
  assert.equal(glossaryPinnedStrongMemoryMetadata.ragTrustLevel, 'high');

  const ragCircuit = createRagSourceCircuitBreaker({ threshold: 2 });
  assert.equal(ragCircuit.shouldSkip('dictionary_vector_lexical'), false);
  ragCircuit.recordWarning('dictionary_vector_lexical', optionalTimeoutWarning);
  assert.equal(ragCircuit.shouldSkip('dictionary_vector_lexical'), false);
  ragCircuit.recordWarning('dictionary_vector_lexical', optionalTimeoutWarning);
  assert.equal(ragCircuit.shouldSkip('dictionary_vector_lexical'), true);
  assert.deepEqual(ragCircuit.snapshot().openSources, ['dictionary_vector_lexical']);
  assert.deepEqual(ragCircuit.snapshot().thresholds, {
    approved_memory: 2,
    dictionary_vector_lexical: 2,
    cross_encoder_rerank: 2,
  });
  const evaluationRagCircuit = createRagSourceCircuitBreaker({
    thresholds: {
      approved_memory: 2,
      dictionary_vector_lexical: 1,
      cross_encoder_rerank: 1,
    },
  });
  evaluationRagCircuit.recordWarning('cross_encoder_rerank', 'source_timeout:cross_encoder_rerank:timed out');
  evaluationRagCircuit.recordWarning('dictionary_vector_lexical', optionalTimeoutWarning);
  assert.deepEqual(evaluationRagCircuit.snapshot().openSources.sort(), [
    'cross_encoder_rerank',
    'dictionary_vector_lexical',
  ]);
  assert.equal(EVALUATION_RAG_BUDGET_PROFILE.label, 'evaluation_hybrid_reliable');
  assert.ok((EVALUATION_RAG_BUDGET_PROFILE.criticalSourceTimeoutMs ?? 0) >= 18000);
  assert.ok((EVALUATION_RAG_BUDGET_PROFILE.dictionaryVectorTimeoutMs ?? 0) >= 8000);
  assert.ok((EVALUATION_RAG_BUDGET_PROFILE.rerankTimeoutMs ?? 0) >= 6000);
  const circuitSplit = splitRagWarnings(['source_circuit_open:dictionary_vector_lexical'], {
    selectedEvidence: strongApprovedEvidence,
    sourceDiagnostics: [],
  });
  assert.deepEqual(circuitSplit.qualityWarnings, []);
  assert.deepEqual(circuitSplit.operationalWarnings, ['source_circuit_open:dictionary_vector_lexical']);

  const criticalTimeoutWarning = 'source_timeout:approved_memory:RAG source approved_memory timed out after 10000ms.';
  const criticalSplit = splitRagWarnings([criticalTimeoutWarning], {
    selectedEvidence: [],
    sourceDiagnostics: [
      {
        label: 'approved_memory',
        sourceTier: 'critical',
        sourceTimeoutMs: 10000,
        warning: criticalTimeoutWarning,
        latencyMs: 10000,
        cacheHit: false,
      },
    ],
  });
  assert.deepEqual(criticalSplit.qualityWarnings, [criticalTimeoutWarning]);
  assert.deepEqual(criticalSplit.operationalWarnings, []);
  assert.equal(
    getRagContextCompleteness({
      selectedEvidence: [],
      qualityWarnings: criticalSplit.qualityWarnings,
      operationalWarnings: criticalSplit.operationalWarnings,
    }),
    'degraded_review_required'
  );

  const dictionaryReferences: DictionaryReferenceMatch[] = [1, 2, 3, 4].map((index) => ({
    sourceId: String(index),
    instanceId: `0x${index}`,
    instanceIdShort: String(index),
    pack: 'BASE_GAME',
    locale: 'English',
    text: `Dictionary ${index}`,
    distance: 0.01 * index,
    matchType: 'vector' as const,
  }));
  const gameKnowledgeMatch: GameKnowledgeMatch = {
    id: 1,
    sourceType: 'tuning',
    sourceKey: 'unit',
    pack: 'BG',
    tuningType: 'object',
    tuningName: 'unit',
    title: 'Unit Game Knowledge',
    summary: 'Unrelated game knowledge',
    distance: 0.1,
  };
  const retrievalTrace: RagRetrievalResult = {
    retrievalVersion: 'unit-test',
    queryHash: 'unit',
    modelName: 'unit',
    embeddingModel: 'unit',
    latencyMs: 1,
    evidence: strongApprovedEvidence,
    selectedEvidence: strongApprovedEvidence,
    evidenceWarnings: [],
    qualityWarnings: [],
    operationalWarnings: [],
    timedOutSources: [],
    contextCompleteness: 'complete',
    contextProfile: 'compact_label',
    retrievalPlan: {
      contextProfile: 'compact_label',
      reason: 'unit',
      dictionaryLimit: 3,
      selectedEvidenceLimit: 6,
      skippedOptionalSources: [],
      routingReasons: ['unit routing'],
    },
    latencyBreakdown: {
      glossaryMs: 1,
      approvedMemoryMs: 1,
      exactReferenceMs: 1,
      dictionaryVectorMs: 1,
      gameKnowledgeMs: 0,
      rerankMs: 0,
      totalMs: 1,
    },
    skippedOptionalSources: [],
    cacheHits: [],
    sourceCacheStats: {},
    rerank: {
      requested: false,
      used: false,
      reason: 'unit',
      selectedIds: ['approved:1'],
      warning: null,
      latencyMs: 0,
    },
    glossaryMatches: [],
    approvedMemoryMatches: [],
    exactDictionaryReferences: [],
    vectorDictionaryReferences: dictionaryReferences,
  };
  const sourceNameContextPack: AiContextPack = {
      sourceMeta: 'translationId: 1',
      formatRules: 'None',
      glossaryText: 'None',
      approvedMemory: '1. approved one\n\n2. approved two\n\n3. approved three',
      crossLocaleExactReferences: '[cross-locale-exact:English] The Lofty Looker',
      dictionaryContext: [
        'Dictionary references are context clues only.',
        '[dictionary-vector:English] The Lofty Looker',
        '[dictionary-vector:English] The Looker',
        '[dictionary-vector:English] Look',
        '[dictionary-vector:English] Lookin good',
      ].join('\n'),
      qualityHintsText: 'None',
      candidateMemory: 'None',
      pronounContext: 'None',
      gameKnowledgeContext: 'Unrelated game knowledge',
      contextText: 'full context',
      approvedMemoryMatches: [],
      exactDictionaryReferences: [],
      vectorDictionaryReferences: dictionaryReferences,
      gameKnowledgeMatches: [gameKnowledgeMatch],
      retrievalTrace,
      selectedEvidence: strongApprovedEvidence,
      evidenceWarnings: [],
      qualityWarnings: [],
      operationalWarnings: [],
      timedOutSources: [],
      contextCompleteness: 'complete',
      contextProfile: 'compact_label',
      retrievalPlan: retrievalTrace.retrievalPlan,
      latencyBreakdown: {
        ...retrievalTrace.latencyBreakdown,
        contextBuildMs: 1,
        gameKnowledgeMs: 0,
      },
      skippedOptionalSources: [],
      cacheHits: [],
      sourceCacheStats: {},
      qualityHints: [],
      rerankUsed: false,
      glossaryMatches: [],
  };
  const compactPack = compactContextPackForEvaluation(sourceNameContextPack, 'The Lofty Looker');
  assert.equal(compactPack.gameKnowledgeContext, 'None');
  assert.equal(compactPack.gameKnowledgeMatches.length, 0);
  assert.equal(compactPack.approvedMemory.split(/\n\n/).length, 2);
  assert.equal((compactPack.dictionaryContext.match(/^\[dictionary-/gm) ?? []).length, 3);
  assert.equal(compactPack.vectorDictionaryReferences.length, 3);
  assert.equal(getEvaluationPromptMode('The Lofty Looker', { glossaryMatches: [] }), 'compact');
  assert.equal(getEvaluationPromptMode('Hello {0.SimFirstName}', { glossaryMatches: [] }), 'full');
  assert.equal(getEvaluationPromptMode('The Lofty Looker', {
    glossaryMatches: [{
      id: 1,
      englishTerm: 'Lofty',
      vietnameseTerm: 'Tren cao',
      rulesContext: 'Unit locked term.',
    }],
  }), 'compact');
  const compactProfileSettings = getRagContextProfileSettings('compact_label');
  assert.equal(compactProfileSettings.dictionaryLimit, 3);
  assert.equal(compactProfileSettings.selectedEvidenceLimit, 6);
  assert.equal(compactProfileSettings.allowGameKnowledge, false);
  assert.equal(compactProfileSettings.allowRerank, false);
  const normalProfileSettings = getRagContextProfileSettings('normal_ui');
  assert.equal(normalProfileSettings.dictionaryLimit, 8);
  assert.equal(normalProfileSettings.allowGameKnowledge, true);
  const longProfileSettings = getRagContextProfileSettings('long_marketing_or_tagged');
  assert.equal(longProfileSettings.dictionaryLimit, 12);
  assert.equal(longProfileSettings.allowGameKnowledge, true);

  const protectedReplace = replaceWorkspaceText({
    text: 'Xin chao {0.SimFirstName}, mo <b>Help</b> tai https://ea.com va giu §2,000.',
    findWhat: '{0.SimFirstName}',
    replaceWith: '{1.SimFirstName}',
  });
  assert.equal(protectedReplace.text, 'Xin chao {0.SimFirstName}, mo <b>Help</b> tai https://ea.com va giu §2,000.');
  assert.equal(protectedReplace.replacementCount, 0);
  assert.equal(protectedReplace.skippedProtectedCount, 1);

  const normalReplace = replaceWorkspaceText({
    text: 'WooHoo va woohoo khong nam trong token {DAE1.WooHoo}.',
    findWhat: 'woohoo',
    replaceWith: 'WooHoo',
  });
  assert.equal(normalReplace.text, 'WooHoo va WooHoo khong nam trong token {DAE1.WooHoo}.');
  assert.equal(normalReplace.replacementCount, 2);
  assert.equal(normalReplace.skippedProtectedCount, 1);

  const glossaryRanges = findWorkspaceTermRanges(
    'Break out the candles! WooHoo and WooHooing are different.',
    'WooHoo'
  );
  assert.deepEqual(glossaryRanges.map((range) => 'Break out the candles! WooHoo and WooHooing are different.'.slice(range.start, range.end)), ['WooHoo']);

  const vietnameseGlossaryText = 'Tính năng Gói Mở Rộng khác với Gói Mở Rộngness.';
  const vietnameseGlossaryRanges = findWorkspaceTermRanges(vietnameseGlossaryText, 'Gói Mở Rộng');
  assert.deepEqual(
    vietnameseGlossaryRanges.map((range) => vietnameseGlossaryText.slice(range.start, range.end)),
    ['Gói Mở Rộng']
  );

  const newlineRanges = findWorkspaceProtectedRanges('First\\n\\nSecond\n\nThird');
  assert.deepEqual(
    newlineRanges.map((range) => ({
      kind: range.kind,
      value: 'First\\n\\nSecond\n\nThird'.slice(range.start, range.end),
    })),
    [
      { kind: 'line_break', value: '\\n\\n' },
      { kind: 'line_break', value: '\n\n' },
    ]
  );

  const lineBreakReplace = replaceWorkspaceText({
    text: 'First\\n\\nSecond\n\nThird',
    findWhat: '\n',
    replaceWith: ' ',
  });
  assert.equal(lineBreakReplace.text, 'First\\n\\nSecond\n\nThird');
  assert.equal(lineBreakReplace.replacementCount, 0);
  assert.equal(lineBreakReplace.skippedProtectedCount, 2);

  const unsafeLineBreakReplace = replaceWorkspaceText({
    text: 'First\n\nSecond',
    findWhat: '\n',
    replaceWith: ' ',
    includeProtectedSyntax: true,
  });
  assert.equal(unsafeLineBreakReplace.text, 'First  Second');
  assert.equal(unsafeLineBreakReplace.replacementCount, 2);

  const glossaryBoundaryText = 'WooHoo {DAE1.WooHoo} WooHooty (From WooHoo) WooHoo Partners';
  const glossaryBoundaryRanges = findWorkspaceTermRanges(
    glossaryBoundaryText,
    'WooHoo',
    findWorkspaceProtectedRanges(glossaryBoundaryText)
  );
  assert.deepEqual(
    glossaryBoundaryRanges.map((range) => glossaryBoundaryText.slice(range.start, range.end)),
    ['WooHoo', 'WooHoo', 'WooHoo']
  );

  assert.equal(shouldUseDeterministicWorkspaceScore(inspectTranslationCandidate('Eat', 'Eat')), true);
  assert.equal(shouldUseDeterministicWorkspaceScore(inspectTranslationCandidate('Eat', 'An')), false);

  assert.deepEqual(
    resolveConsistentTieBreakResults(
      { winnerId: 'A', reasoning: 'A is more natural.' },
      { winnerId: 'A', reasoning: 'A still wins.' }
    ),
    { winnerId: 'A', reasoning: 'A is more natural. Position-swap check agreed.' }
  );
  assert.equal(
    resolveConsistentTieBreakResults(
      { winnerId: 'A', reasoning: 'A is more natural.' },
      { winnerId: 'B', reasoning: 'B wins after swap.' }
    ),
    null
  );

  const originalFetch = globalThis.fetch;
  const attemptedUrls: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    attemptedUrls.push(url);
    if (url.includes('127.0.0.1')) {
      throw new Error('primary unavailable');
    }
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  try {
    await createOllamaFetch(5000, { useFallbackBaseUrls: true })('http://127.0.0.1:1/api/chat');
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.deepEqual(attemptedUrls, [
    'http://127.0.0.1:1/api/chat',
    'http://localhost:1/api/chat',
  ]);

  const batchSource = 'Hello <b>{0.SimFirstName}</b>!';
  const batchSourceCopy = validateBatchTranslationResult(
    { englishText: batchSource },
    batchSource,
    'Unit test batch output.'
  );
  assert.equal(batchSourceCopy.validation?.languageStatus, 'source_copy');
  assert.ok(batchSourceCopy.validation?.riskFlags.includes('source_copy'));

  const batchFormatMismatch = validateBatchTranslationResult(
    { englishText: batchSource },
    'Xin chao {0.SimFirstName}!',
    'Unit test batch output.'
  );
  assert.equal(batchFormatMismatch.validation?.formatStatus, 'mismatch');
  assert.ok(batchFormatMismatch.validation?.riskFlags.includes('format_mismatch'));

  const makeWorkspaceOption = (
    overrides: Partial<WorkspaceOptionDto> &
      Pick<WorkspaceOptionDto, 'id' | 'rawId' | 'optionKey' | 'source' | 'suggestedText'>
  ): WorkspaceOptionDto => {
    const createdAt = overrides.createdAt ?? new Date('2026-05-14T00:00:00.000Z');
    const sourceLabel =
      overrides.sourceLabel ??
      (overrides.source === 'ai'
        ? 'AI'
        : overrides.source === 'tm'
          ? 'Translation Memory'
          : overrides.source === 'history'
            ? 'Upload'
            : 'Manual Draft');
    return {
      kind: 'suggestion',
      translationId: 46780,
      status: 'ready',
      errorMessage: null,
      completedAt: null,
      createdBy: overrides.source === 'ai' ? 'system' : 'vietnamese-simple-import',
      createdAt,
      updatedAt: overrides.updatedAt ?? createdAt,
      ...overrides,
      sourceLabel,
      text: overrides.text ?? overrides.suggestedText,
      originLabels: overrides.originLabels ?? [],
    };
  };

  const uploadedDuplicate = makeWorkspaceOption({
    id: 1,
    rawId: 1,
    optionKey: 'suggestion:1',
    source: 'human',
    suggestedText: 'Mo tam man bi an',
    createdBy: 'vietnamese-simple-import',
    sourceLabel: 'Manual Draft',
  });
  const aiDuplicate = makeWorkspaceOption({
    id: 2,
    rawId: 2,
    optionKey: 'suggestion:2',
    source: 'ai',
    suggestedText: uploadedDuplicate.suggestedText,
    createdBy: 'system',
    sourceLabel: 'AI',
  });
  const mergedUploadAi = dedupeWorkspaceOptionsForDisplay([uploadedDuplicate, aiDuplicate]);
  assert.equal(mergedUploadAi.length, 1);
  assert.equal(mergedUploadAi[0].optionKey, 'suggestion:1');
  assert.equal(mergedUploadAi[0].source, 'human');
  assert.deepEqual(mergedUploadAi[0].originLabels, ['Upload', 'AI']);

  // A warning-override reason on a history entry survives a merge into a same-text option, whichever wins.
  const historyWithReason = makeWorkspaceOption({
    id: -9,
    rawId: 9,
    optionKey: 'history:9',
    kind: 'history',
    source: 'history',
    suggestedText: uploadedDuplicate.suggestedText,
    sourceLabel: 'Version History',
    warningOverrideReason: 'Name is intentionally untranslated.',
  });
  for (const order of [[uploadedDuplicate, historyWithReason], [historyWithReason, uploadedDuplicate]]) {
    const merged = dedupeWorkspaceOptionsForDisplay(order);
    assert.equal(merged.length, 1);
    assert.equal(merged[0].warningOverrideReason, 'Name is intentionally untranslated.');
  }
  assert.equal('warningOverrideReason' in mergedUploadAi[0], false);

  const approvedAt = new Date('2026-12-05T10:00:00.123Z');
  const reasons = warningOverrideReasonsByApproval([
    { details: { translationId: 1, version: 3, warningOverrideReason: '  Keep the brand name.  ' }, createdAt: approvedAt },
    { details: { translationId: 1, version: 4 }, createdAt: approvedAt },
    { details: { translationId: 1, version: '5', warningOverrideReason: 'wrong version type' }, createdAt: approvedAt },
    { details: { translationId: 1, version: 6, warningOverrideReason: '   ' }, createdAt: approvedAt },
    { details: null, createdAt: approvedAt },
    { details: 'not an object', createdAt: approvedAt },
  ]);
  assert.deepEqual([...reasons], [[approvalReasonKey(3, approvedAt), 'Keep the brand name.']]);
  // Unapprove then re-approve reuses version 3; the newer version row has a different timestamp, so no stale reason.
  assert.equal(reasons.get(approvalReasonKey(3, new Date('2026-12-05T11:00:00.000Z'))), undefined);

  const aiOnly = dedupeWorkspaceOptionsForDisplay([aiDuplicate]);
  assert.deepEqual(aiOnly[0].originLabels, ['AI']);

  const uploadOnly = dedupeWorkspaceOptionsForDisplay([uploadedDuplicate]);
  assert.deepEqual(uploadOnly[0].originLabels, ['Upload']);

  const aiSuggestionOnlyMatch = dedupeWorkspaceOptionsForDisplay(
    [uploadedDuplicate],
    uploadedDuplicate.suggestedText
  );
  assert.equal(aiSuggestionOnlyMatch[0].optionKey, 'suggestion:1');
  assert.deepEqual(aiSuggestionOnlyMatch[0].originLabels, ['Upload', 'AI']);

  const currentDraftHistory = makeWorkspaceOption({
    id: -42,
    rawId: 42,
    optionKey: 'history:42',
    kind: 'history',
    source: 'history',
    sourceLabel: 'Current Draft',
    suggestedText: 'Hiện Đang Vui Vẻ (không nên bị nhìn thấy)',
    createdBy: 'vietnamese-simple-import',
  });
  const caseVariantUpload = makeWorkspaceOption({
    id: 3,
    rawId: 3,
    optionKey: 'suggestion:3',
    source: 'human',
    sourceLabel: 'Manual Draft',
    suggestedText: 'Hiện đang Vui vẻ (không nên bị nhìn thấy)',
    createdBy: 'vietnamese-simple-import',
  });
  const currentDraftWins = dedupeWorkspaceOptionsForDisplay([caseVariantUpload, currentDraftHistory]);
  assert.equal(currentDraftWins.length, 1);
  assert.equal(currentDraftWins[0].optionKey, 'history:42');
  assert.equal(currentDraftWins[0].suggestedText, 'Hiện Đang Vui Vẻ (không nên bị nhìn thấy)');
  assert.ok(currentDraftWins[0].originLabels.includes('Current Draft'));

  const evaluationServiceSource = readModuleSource('services/evaluation.service.ts');
  const evaluationWorkerSource = readModuleSource('workers/evaluation.worker.ts');
  const aiContextPackServiceSource = readModuleSource('services/ai-context-pack.service.ts');
  const contextServiceSource = readModuleSource('services/context.service.ts');
  const ragRetrievalSource = readModuleSource('services/rag-retrieval.service.ts');
  const ragHealthSource = readModuleSource('services/rag-health.service.ts');
  const ragHealthWarmupRouteSource = readModuleSource('app/api/ai/rag-health/warmup/route.ts');
  const aiTasksPageSource = readModuleSource('app/ai-tasks/page.tsx');
  const envSource = readModuleSource('lib/env.ts');
  const evaluationModelSource = readModuleSource('lib/evaluation-model.ts');
  const evaluationMetadataSource = readModuleSource('lib/evaluation-metadata.ts');
  const glossaryImpactAuditServiceSource = readModuleSource('services/glossary-impact-audit.service.ts');
  const ollamaServiceSource = readModuleSource('services/ollama.service.ts');
  const semanticMemorySource = readModuleSource('services/semantic-memory.service.ts');
  const dictionaryReferenceSource = readModuleSource('services/dictionary-reference-memory.service.ts');
  const liveEvaluationRegressionSource = readModuleSource('scripts/live-evaluation-regression.ts');
  const workspaceEvaluateRouteSource = readModuleSource('app/api/workspace/evaluate/route.ts');
  const evaluationQualityReviewSource = readModuleSource('scripts/ops/evaluation-quality-review.ts');
  const qualityEvaluationRunSource = readModuleSource('scripts/ops/quality-evaluation-run.ts');
  const batchTranslationServiceSource = readModuleSource('services/batch-translation.service.ts');
  const generationServiceSource = readModuleSource('services/generation.service.ts');
  const batchTranslateRouteSource = readModuleSource('app/api/workspace/batch-translate/route.ts');
  const fullTranslateRouteSource = readModuleSource('app/api/workspace/full-translate/route.ts');
  const fullTranslateStopRouteSource = readModuleSource('app/api/workspace/full-translate/stop/route.ts');
  const fullTranslateSharedSource = readModuleSource('app/api/workspace/full-translate/shared.ts');
  const batchTranslateWorkerSource = readModuleSource('workers/batch-translate.worker.ts');
  const workspaceAiGenerationWorkerSource = readModuleSource('workers/workspace-ai-generation.worker.ts');
  const workspaceBulkAiWorkerSource = readModuleSource('workers/workspace-bulk-ai.worker.ts');
  const translationSuggestionsServiceSource = readModuleSource('services/translation-suggestions.service.ts');
  const queueSource = readModuleSource('lib/queue.ts');
  const dockerComposeSource = readFileSync('docker-compose.yml', 'utf8');
  assert.match(ragRetrievalSource, /pinRequiredEvidence\('glossary'\)/);
  assert.match(ragRetrievalSource, /preferredTranslationId: options\.includeSelfMemory \? translation\.id : undefined/);
  assert.match(ragRetrievalSource, /profileInfo\.profile === 'compact_label' \|\| options\.includeSelfMemory === true/);
  assert.match(semanticMemorySource, /preferredTranslationId\?: number/);
  assert.match(semanticMemorySource, /eq\(semanticTranslationMemory\.translationId, options\.preferredTranslationId\)/);
  assert.match(evaluationServiceSource, /Keeping unparsed options for the manual-review fallback/);
  assert.match(evaluationServiceSource, /return optionsToScore/);
  assert.match(evaluationServiceSource, /EVALUATION_LONG_SOURCE_COMPACT_MIN_LENGTH/);
  assert.match(evaluationServiceSource, /long_compact/);
  assert.match(evaluationServiceSource, /WORKSPACE_OPTION_RETRY_PROMPT_TEMPLATE/);
  assert.match(evaluationServiceSource, /llmAttemptCount/);
  assert.match(evaluationServiceSource, /llmScoredOptionCount/);
  assert.match(evaluationServiceSource, /deterministicScoredOptionCount/);
  assert.match(evaluationServiceSource, /missingLlmOptionCount/);
  assert.match(evaluationServiceSource, /llmFallbackReason/);
  // Workspace batch timeouts, `format: 'json'`, `think` and `num_predict` are fetch-body asserts in tests/evaluation-flow.test.ts.
  assert.match(evaluationServiceSource, /single-option quality rescue/);
  assert.match(evaluationServiceSource, /stillMissingAfterSingleOptionRescue/);
  assert.match(evaluationServiceSource, /scoreStatus: 'not_scored'/);
  assert.match(evaluationServiceSource, /llmOptionKeyByOptionKey/);
  assert.match(evaluationServiceSource, /`opt_\$\{index \+ 1\}`/);
  assert.match(evaluationServiceSource, /optionKeyByLlmOptionKey\.get\(score\.optionKey\)/);
  assert.match(evaluationServiceSource, /deepEvaluateReason/);
  assert.match(envSource, /EVALUATION_QUALITY_CONCURRENCY/);
  assert.match(envSource, /EVALUATION_DEEP_CONCURRENCY/);
  assert.match(dockerComposeSource, /EVALUATION_QUALITY_CONCURRENCY/);
  assert.match(dockerComposeSource, /EVALUATION_DEEP_CONCURRENCY/);
  assert.match(evaluationWorkerSource, /withEvaluationModeSlot\(evaluationMode/);
  assert.match(evaluationWorkerSource, /qualityEvaluationConcurrency/);
  assert.match(evaluationWorkerSource, /deepEvaluationConcurrency/);
  assert.match(evaluationServiceSource, /WORKSPACE_FORCE_SAFE_FALLBACK_SCORE_PERCENT/);
  assert.match(evaluationServiceSource, /shouldUseForceApprovalSafetyFallback/);
  assert.match(evaluationServiceSource, /hasForceApprovalSafetyFallbackCandidate/);
  assert.match(translationSuggestionsServiceSource, /parseCandidateScoreId/);
  assert.match(translationSuggestionsServiceSource, /\^\(SUG\|HIST\)-/);
  assert.match(translationSuggestionsServiceSource, /approveTranslationSuggestion\(\{ suggestionId: optionRef\.rawId, approvedBy, explicit: forceApprove \}\)/);
  assert.match(translationSuggestionsServiceSource, /alreadyProtected && input\.forceApprove !== true/);
  assert.match(evaluationServiceSource, /skipLlmRetry/);
  assert.match(evaluationServiceSource, /forceSkipPronounAdvisory/);
  assert.match(evaluationServiceSource, /evaluationMode/);
  assert.match(evaluationServiceSource, /qualityFallbackReason/);
  assert.match(evaluationServiceSource, /The evaluator did not return a usable score/);
  assert.match(evaluationServiceSource, /EVALUATION_LONG_SOURCE_AUTO_APPROVE_REVIEW_MIN_LENGTH/);
  assert.match(evaluationServiceSource, /Long source text \(\$\{sourceText\.trim\(\)\.length\} chars\) requires manual review before auto-approve/);
  assert.match(evaluationServiceSource, /pronounAdvisoryUsed/);
  assert.match(evaluationServiceSource, /buildDeferredWorkspaceDraft/);
  assert.match(evaluationServiceSource, /quality evaluation prompt budget/);
  assert.match(evaluationServiceSource, /Quality-first evaluation fell back to manual review/);
  assert.match(evaluationServiceSource, /forceManualReviewReason/);
  assert.match(aiContextPackServiceSource, /suppressCandidateMemory\?: boolean/);
  assert.match(aiContextPackServiceSource, /options\.suppressCandidateMemory[\s\S]*\? 'None'[\s\S]*: formatCandidateMemory/);
  assert.match(evaluationServiceSource, /suppressCandidateMemory: true/);
  assert.match(evaluationServiceSource, /buildManualReviewDeferredWorkspaceDraft/);
  assert.match(evaluationServiceSource, /rowDeadlineAtMs/);
  assert.match(evaluationServiceSource, /getRowDeadlineFallbackReason/);
  assert.match(evaluationServiceSource, /capAttemptTimeoutForRowDeadline/);
  assert.match(evaluationServiceSource, /buildManualReviewOnlyContextPack/);
  assert.match(evaluationServiceSource, /row_timeout_context_skipped/);
  assert.match(evaluationServiceSource, /shouldUseManualReviewOnlyContext/);
  assert.match(evaluationWorkerSource, /useForceApprovalSafetyFallback: forceApprove/);
  assert.match(evaluationWorkerSource, /rowTimeoutMs/);
  assert.match(evaluationWorkerSource, /isLatencySensitiveEvaluationSource/);
  assert.match(evaluationWorkerSource, /evaluationMode !== 'latency'/);
  assert.match(envSource, /BATCH_TRANSLATE_CHUNK_SIZE/);
  assert.match(envSource, /BATCH_TRANSLATE_CONTEXT_CONCURRENCY/);
  assert.match(envSource, /BATCH_TRANSLATE_FALLBACK_CONCURRENCY/);
  assert.match(envSource, /BATCH_TRANSLATE_LLM_TIMEOUT_MS/);
  assert.match(envSource, /BATCH_TRANSLATE_BATCH_RETRY_ATTEMPTS/);
  assert.match(envSource, /BATCH_TRANSLATE_FALLBACK_ROW_TIMEOUT_MS/);
  assert.match(envSource, /TRANSLATION_DRAFT_MODEL/);
  assert.match(envSource, /TRANSLATION_DRAFT_PROFILE/);
  assert.match(envSource, /OLLAMA_UNLOAD_EMBED_BEFORE_CHAT/);
  assert.match(envSource, /OLLAMA_MODEL_UNLOAD_TIMEOUT_MS/);
  assert.match(batchTranslateRouteSource, /chunkSize: z\.number\(\)\.int\(\)\.positive\(\)\.max\(50\)\.optional\(\)/);
  assert.match(batchTranslateRouteSource, /draftModelName: z\.string\(\)\.trim\(\)\.min\(1\)\.max\(120\)\.nullable\(\)\.optional\(\)/);
  assert.match(batchTranslateRouteSource, /getRequestedChunkSize/);
  assert.match(batchTranslateRouteSource, /env\.BATCH_TRANSLATE_CHUNK_SIZE/);
  assert.match(batchTranslateRouteSource, /draftModelName/);
  assert.match(workspaceBulkAiWorkerSource, /env\.BATCH_TRANSLATE_CHUNK_SIZE/);
  assert.match(workspaceBulkAiWorkerSource, /draftModelName: data\.draftModelName/);
  assert.match(batchTranslationServiceSource, /mapWithConcurrency/);
  assert.match(batchTranslationServiceSource, /getTranslationDraftModelName/);
  assert.match(batchTranslationServiceSource, /draftProfile === 'translategemma'/);
  assert.match(batchTranslationServiceSource, /generateTranslateGemmaTranslations/);
  assert.match(batchTranslationServiceSource, /buildAiContextPack\(translation, \{\s*action: 'batch_translation'/);
  assert.match(batchTranslationServiceSource, /invokeConfiguredChatText/);
  assert.match(batchTranslationServiceSource, /modelName: draftModelName/);
  assert.match(batchTranslationServiceSource, /invokeConfiguredChatTextWithSlotResult/);
  assert.match(batchTranslationServiceSource, /chatResult\.modelName/);
  assert.match(batchTranslationServiceSource, /getConfiguredChatRuntimeModelName/);
  assert.match(generationServiceSource, /draftProfile === 'translategemma'/);
  assert.match(generationServiceSource, /buildTranslateGemmaPrompt/);
  assert.match(generationServiceSource, /modelName: draftModelName/);
  assert.match(generationServiceSource, /GeneratedTranslationResult/);
  assert.match(generationServiceSource, /invokeConfiguredChatTextWithSlotResult/);
  assert.match(generationServiceSource, /chatResult\.provider/);
  assert.match(batchTranslationServiceSource, /getBatchTranslateContextConcurrency/);
  assert.match(batchTranslationServiceSource, /getBatchTranslateFallbackConcurrency/);
  assert.match(batchTranslationServiceSource, /getBatchTranslateLlmTimeoutMs/);
  assert.match(batchTranslationServiceSource, /getBatchTranslateBatchRetryAttempts/);
  assert.match(batchTranslationServiceSource, /getBatchTranslateFallbackRowTimeoutMs/);
  assert.match(batchTranslationServiceSource, /onContextRowStart/);
  assert.match(batchTranslationServiceSource, /onLlmHeartbeat/);
  assert.match(batchTranslationServiceSource, /onFallbackRowStart/);
  assert.match(batchTranslationServiceSource, /llmTimeoutMs: getBatchTranslateFallbackRowTimeoutMs\(\)/);
  assert.doesNotMatch(batchTranslationServiceSource, /const fallbackResults = await Promise\.all/);
  assert.match(batchTranslateWorkerSource, /stage: 'building_context'/);
  assert.match(batchTranslateWorkerSource, /stage: 'waiting_for_chat_slot'/);
  assert.match(batchTranslateWorkerSource, /getConfiguredChatRuntimeModelName/);
  assert.match(batchTranslateWorkerSource, /llmElapsedMs/);
  assert.match(batchTranslateWorkerSource, /stage: 'generating_fallback'/);
  assert.match(workspaceAiGenerationWorkerSource, /generateFallbackTranslationWithMetadata/);
  assert.match(workspaceAiGenerationWorkerSource, /getConfiguredChatRuntimeModelName/);
  assert.match(workspaceAiGenerationWorkerSource, /stage: 'waiting_for_chat_slot'/);
  assert.match(evaluationWorkerSource, /EVALUATION_QUALITY_ROW_TIMEOUT_MS/);
  assert.match(evaluationWorkerSource, /EVALUATION_QUALITY_MAX_LLM_OPTIONS/);
  assert.match(evaluationServiceSource, /EVALUATION_QUALITY_LONG_ROW_MIN_LENGTH/);
  assert.match(evaluationWorkerSource, /evaluationMode === 'quality' \|\| evaluationMode === 'deep'[\s\S]*batch: getEvaluationWorkspaceBatchLlmTimeoutMs\(evaluationMode\)/);
  assert.match(evaluationWorkerSource, /evaluation_deep/);
  assert.match(evaluationWorkerSource, /EVALUATION_DEEP_ROW_TIMEOUT_MS/);
  assert.match(evaluationWorkerSource, /EVALUATION_DEEP_MAX_LLM_OPTIONS/);
  assert.match(evaluationWorkerSource, /const rowDeadlineAtMs = evaluationMode === 'quality'[\s\S]*\? undefined/);
  assert.match(evaluationWorkerSource, /evaluation_quality_hybrid_reliable/);
  assert.match(evaluationWorkerSource, /criticalSourceTimeoutMs: 18_000/);
  assert.match(evaluationWorkerSource, /dictionaryVectorTimeoutMs: 24_000/);
  assert.match(evaluationWorkerSource, /rerankTimeoutMs: 8_000/);
  assert.match(evaluationWorkerSource, /dictionary_vector_lexical:\s*3/);
  assert.match(evaluationWorkerSource, /forceSkipPronounAdvisory/);
  assert.match(evaluationWorkerSource, /latency_fallback_reason/);
  assert.doesNotMatch(evaluationWorkerSource, /quality_fallback_reason: source length .*quality evaluation LLM budget/);
  assert.match(evaluationWorkerSource, /evaluation_row_deadline/);
  assert.match(evaluationWorkerSource, /ROW_TIMEOUT_LONG_SOURCE_MANUAL_REVIEW_MIN_LENGTH = 900/);
  assert.match(evaluationWorkerSource, /rowTimingReports/);
  assert.match(evaluationWorkerSource, /approvedMemoryMs/);
  assert.match(evaluationWorkerSource, /dictionaryVectorMs/);
  assert.match(evaluationWorkerSource, /approvalStatus: 'skipped'/);
  assert.match(evaluationWorkerSource, /failedIds\.push/);
  assert.match(evaluationWorkerSource, /finalizeMs/);
  assert.match(evaluationWorkerSource, /stage: 'waiting_for_chat_slot'/);
  assert.match(contextServiceSource, /createHash\('sha256'\)/);
  assert.match(contextServiceSource, /update\(text\)/);
  assert.doesNotMatch(contextServiceSource, /slice\(0,\s*512\)/);
  assert.match(semanticMemorySource, /function buildExactSelect\(\)/);
  assert.match(semanticMemorySource, /eq\(semanticTranslationMemory\.englishText, trimmedEnglish\)/);
  assert.match(semanticMemorySource, /if \(results\.length > 0\) \{\s*return results;\s*\}/);
  assert.match(semanticMemorySource, /exactOnly\?: boolean/);
  assert.match(semanticMemorySource, /if \(options\?\.exactOnly\) \{\s*return \[\];\s*\}/);
  assert.match(semanticMemorySource, /embedTextWithOllama\(packContext \+ trimmedEnglish/);
  assert.match(ollamaServiceSource, /unloadEmbeddingModelBeforeChat/);
  assert.match(ollamaServiceSource, /keep_alive: 0/);
  assert.match(ollamaServiceSource, /OLLAMA_UNLOAD_EMBED_BEFORE_CHAT/);
  assert.match(ragRetrievalSource, /new AbortController/);
  assert.match(ragRetrievalSource, /controller\.abort/);
  assert.match(ragRetrievalSource, /initialSnapshot\?\.timeoutCounts\?\.approved_memory/);
  assert.match(ragRetrievalSource, /sourceCircuitBreaker\?\.shouldSkip\('approved_memory'\)/);
  assert.match(ragRetrievalSource, /source_circuit_open:\$\{label\}/);
  assert.match(ragRetrievalSource, /getSemanticTranslationMatches\(translation\.englishText, \{/);
  assert.match(ragRetrievalSource, /timeoutMs: sourceTimeouts\.critical/);
  assert.match(ragRetrievalSource, /exactOnly: profileInfo\.profile === 'compact_label'/);
  assert.match(ragRetrievalSource, /getDictionaryReferenceMatches\(\{/);
  assert.match(ragRetrievalSource, /timeoutMs: sourceTimeouts\.dictionaryVector/);
  assert.match(ragRetrievalSource, /hasExactApprovedMemorySourceMatch/);
  assert.match(ragRetrievalSource, /hasExactDictionaryReferenceSourceMatch/);
  assert.doesNotMatch(ragRetrievalSource, /profileInfo\.profile === 'compact_label' && hasExactDictionaryReferenceSourceMatch/);
  assert.match(ragRetrievalSource, /: hasExactDictionaryReferenceSourceMatch\(translation, exactDictionaryReferences\)/);
  assert.match(ragRetrievalSource, /skippedRedundantOptionalSource/);
  assert.match(ragRetrievalSource, /getRagCacheDiagnostics/);
  assert.match(ragRetrievalSource, /recordRagCacheEvent/);
  assert.match(glossaryImpactAuditServiceSource, /GlossaryImpactEvaluationEvidence/);
  assert.match(glossaryImpactAuditServiceSource, /recommendedNextAction/);
  assert.match(glossaryImpactAuditServiceSource, /HARD_BLOCKER_FLAGS/);
  assert.match(glossaryImpactAuditServiceSource, /source_circuit_open:/);
  assert.match(glossaryImpactAuditServiceSource, /format_mismatch/);
  assert.match(glossaryImpactAuditServiceSource, /grounding_hallucination/);
  assert.match(ragHealthSource, /ollamaChat/);
  assert.match(ragHealthSource, /warmupRagOllamaModels/);
  assert.match(ragHealthSource, /RagOllamaWarmupResult/);
  assert.match(ragHealthSource, /getEvaluationChatModelName/);
  assert.match(ragHealthSource, /getConfiguredEvaluationChatModelName/);
  assert.match(ragHealthSource, /evaluationChatModel/);
  assert.match(ragHealthSource, /usesDedicatedEvaluationModel/);
  assert.match(ragHealthSource, /getOllamaChatSlotSnapshot/);
  assert.match(ragHealthSource, /formatOllamaBusyReason/);
  assert.match(ragHealthSource, /isOllamaModelLoaded/);
  assert.match(ragHealthSource, /\/api\/ps/);
  assert.match(ragHealthSource, /not currently loaded/);
  assert.match(ragHealthSource, /listOpsJobs\(\{ kind: 'bulk_ai'/);
  assert.match(ragHealthSource, /status: 'skipped_busy'/);
  assert.match(ragHealthSource, /evaluationDiagnostics/);
  assert.match(ragHealthSource, /timeoutSourceLeader/);
  assert.match(ragHealthSource, /loadedModelStatus/);
  assert.match(ragHealthSource, /localChatSlots/);
  assert.match(ragHealthSource, /evaluationQueue/);
  assert.match(ragHealthSource, /approvedMemorySkippedRows/);
  assert.match(ragHealthSource, /qualityFallbackRows/);
  assert.match(ragHealthSource, /latencyFallbackRows/);
  assert.match(ragHealthSource, /retrievalTraceDiagnostics/);
  assert.match(ragHealthSource, /checkOllamaChatModel/);
  assert.match(ragHealthSource, /getEvaluationLatencyDiagnostics/);
  assert.match(ragHealthSource, /getRetrievalTraceDiagnostics/);
  assert.match(ragHealthSource, /cacheDiagnostics/);
  assert.match(ragHealthSource, /rowTimingReports/);
  assert.match(ragHealthSource, /sourceCircuitSummary/);
  assert.match(ragHealthSource, /ragRetrievalTraces\.rerankResult/);
  assert.match(ragHealthWarmupRouteSource, /POST/);
  assert.match(ragHealthWarmupRouteSource, /warmupRagOllamaModels/);
  assert.match(ollamaServiceSource, /format\?: string \| Record<string, unknown>/);
  assert.match(ollamaServiceSource, /think\?: boolean/);
  assert.match(ollamaServiceSource, /getConfiguredChatRuntimeModelName/);
  assert.match(ollamaServiceSource, /invokeConfiguredChatTextWithSlotResult/);
  assert.match(ollamaServiceSource, /invokeOpenModelChatText/);
  assert.match(ollamaServiceSource, /OPENMODEL_RATE_LIMIT_KEY/);
  assert.match(ollamaServiceSource, /waitForOpenModelRateLimit/);
  assert.match(ollamaServiceSource, /getConfiguredChatProviderOrder/);
  assert.match(ollamaServiceSource, /openmodel/);
  assert.match(aiTasksPageSource, /Làm nóng mô hình/);
  assert.match(aiTasksPageSource, /Lần làm nóng Ollama gần nhất/);
  assert.match(aiTasksPageSource, /\/api\/ai\/rag-health\/warmup/);
  assert.match(aiTasksPageSource, /Tình trạng nhà cung cấp AI/);
  assert.match(aiTasksPageSource, /Nhà cung cấp chat/);
  assert.match(aiTasksPageSource, /Nhà cung cấp RAG/);
  assert.match(aiTasksPageSource, /OpenModel/);
  assert.match(aiTasksPageSource, /requestsPerMinute/);
  assert.match(aiTasksPageSource, /waiting_for_chat_slot/);
  assert.match(aiTasksPageSource, /Đang chờ lượt từ nhà cung cấp chat/);
  assert.match(aiTasksPageSource, /Tỉ lệ trúng cache/);
  assert.match(envSource, /EVALUATION_CHAT_MODEL/);
  assert.match(envSource, /AI_CHAT_PROVIDER_ORDER/);
  assert.match(envSource, /OPENMODEL_CHAT_MODEL/);
  assert.match(envSource, /OPENMODEL_CHAT_MAX_REQUESTS_PER_MINUTE/);
  assert.match(dockerComposeSource, /OPENMODEL_CHAT_MAX_REQUESTS_PER_MINUTE: \$\{OPENMODEL_CHAT_MAX_REQUESTS_PER_MINUTE:-9\}/);
  assert.match(envSource, /OLLAMA_WARMUP_TIMEOUT_MS/);
  assert.match(envSource, /EVALUATION_DEFAULT_MODE/);
  assert.match(envSource, /EVALUATION_QUALITY_ROW_TIMEOUT_MS/);
  assert.match(envSource, /EVALUATION_QUALITY_LONG_ROW_MIN_LENGTH/);
  assert.match(envSource, /EVALUATION_QUALITY_MAX_LLM_OPTIONS: z\.coerce\.number\(\)\.int\(\)\.min\(1\)\.max\(12\)\.default\(2\)/);
  assert.match(evaluationServiceSource, /evaluationMode === 'quality'[\s\S]*Math\.max\(1, runtime\.maxLlmOptions \?\? EVALUATION_DEFAULT_LLM_OPTION_LIMIT\)/);
  assert.match(evaluationServiceSource, /option\.kind === 'history' \|\| sourceLabel\.includes\('upload'\) \|\| sourceLabel\.includes\('manual'\)[\s\S]*\? 12/);
  assert.match(envSource, /EVALUATION_DEEP_ROW_TIMEOUT_MS/);
  assert.match(envSource, /EVALUATION_DEEP_MAX_LLM_OPTIONS: z\.coerce\.number\(\)\.int\(\)\.min\(1\)\.max\(12\)\.default\(5\)/);
  assert.match(dockerComposeSource, /EVALUATION_QUALITY_MAX_LLM_OPTIONS: \$\{EVALUATION_QUALITY_MAX_LLM_OPTIONS:-2\}/);
  assert.match(dockerComposeSource, /EVALUATION_DEEP_MAX_LLM_OPTIONS: \$\{EVALUATION_DEEP_MAX_LLM_OPTIONS:-5\}/);
  assert.match(envSource, /EVALUATION_LONG_SOURCE_AUTO_APPROVE_REVIEW_MIN_LENGTH/);
  assert.match(evaluationModelSource, /getEvaluationChatModelName/);
  assert.match(evaluationModelSource, /OLLAMA_CHAT_MODEL/);
  assert.match(evaluationMetadataSource, /getEvaluationChatModelName/);
  assert.match(ollamaServiceSource, /modelName\?: string/);
  assert.match(ollamaServiceSource, /getConfiguredEvaluationChatModelName/);
  assert.match(ollamaServiceSource, /getOllamaChatSlotSnapshot/);
  assert.match(evaluationServiceSource, /getConfiguredEvaluationChatModelName/);
  assert.match(semanticMemorySource, /signal\?: AbortSignal/);
  assert.match(semanticMemorySource, /embedTextWithOllama\(packContext \+ trimmedEnglish, options\?\.timeoutMs/);
  assert.match(semanticMemorySource, /options\?\.signal\?\.aborted/);
  assert.match(dictionaryReferenceSource, /timeoutMs\?: number/);
  assert.match(dictionaryReferenceSource, /shouldUseLexicalDictionaryPreflight/);
  assert.match(dictionaryReferenceSource, /hasEnoughLexicalDictionaryPreflightMatches/);
  assert.match(dictionaryReferenceSource, /prefetchedLexicalRows/);
  assert.match(dictionaryReferenceSource, /return prefetchedLexicalRows\.slice\(0, limit\)/);
  assert.match(dictionaryReferenceSource, /embedDictionaryReferenceText\(queryInput, \{/);
  assert.match(dictionaryReferenceSource, /input\.signal\?\.aborted/);
  const auditPass = buildTranslationReviewAudit({
    sourceText: '<font color="#1E81E6"><b>Hello {0.SimFirstName}</b></font>\nTrait',
    targetText: '<font color="#1E81E6"><b>Xin chào {0.SimFirstName}</b></font>\nĐặc Điểm',
    glossaryEntries: [
      {
        englishTerm: 'Trait',
        vietnameseTerm: 'Đặc Điểm',
        rulesContext: 'Trait label',
        isLocked: true,
      },
    ],
  });
  assert.equal(auditPass.protectedSyntax.status, 'pass');
  assert.deepEqual(auditPass.glossaryAudit.lockedMissing, []);
  assert.deepEqual(auditPass.reviewBlockers, []);

  const auditBlocked = buildTranslationReviewAudit({
    sourceText: '<b>Hello {0.SimFirstName}</b>\nTrait',
    targetText: 'Xin chào Sim Trait',
    glossaryEntries: [
      {
        englishTerm: 'Trait',
        vietnameseTerm: 'Đặc Điểm',
        rulesContext: 'Trait label',
        isLocked: true,
      },
      {
        englishTerm: 'Moodlet',
        vietnameseTerm: 'Moodlet',
        rulesContext: 'Reference term',
        isLocked: false,
      },
    ],
  });
  assert.equal(auditBlocked.protectedSyntax.status, 'mismatch');
  assert.ok(auditBlocked.protectedSyntax.missing.some((item) => item.includes('{0.SimFirstName}')));
  assert.equal(auditBlocked.glossaryAudit.lockedMissing[0]?.englishTerm, 'Trait');
  assert.ok(auditBlocked.reviewBlockers.includes('format_mismatch'));
  assert.ok(auditBlocked.reviewBlockers.includes('locked_glossary_missing:Trait'));
  assert.deepEqual(getApprovalWarnings(auditPass), []);
  const blockedWarnings = getApprovalWarnings(auditBlocked);
  assert.ok(blockedWarnings.includes('Protected syntax does not match the source.'));
  assert.ok(blockedWarnings.includes('Locked glossary term missing: Trait -> Đặc Điểm'));
  const lintOnlyAudit = buildTranslationReviewAudit({ sourceText: 'Hello', targetText: 'Xin chào  bạn' });
  assert.equal(lintOnlyAudit.reviewBlockers.length, 0);
  assert.deepEqual(buildTranslationReviewAudit({ sourceText: 'Leave No Stone Unturned', targetText: 'Kh\uFFFDng B? S\uFFFDt' }).reviewBlockers, ['encoding_damage']);
  assert.deepEqual(getApprovalWarnings(lintOnlyAudit), lintOnlyAudit.lint.map((issue) => issue.message));
  assert.ok(getApprovalWarnings(lintOnlyAudit).length > 0);

  const auditReferenceOnly = buildTranslationReviewAudit({
    sourceText: 'Moodlet gained',
    targetText: 'Nhận Moodlet',
    glossaryEntries: [
      {
        englishTerm: 'Moodlet',
        vietnameseTerm: 'Moodlet',
        rulesContext: 'Reference term',
        isLocked: false,
      },
    ],
  });
  assert.equal(auditReferenceOnly.glossaryAudit.referenceMatched.length, 1);
  assert.deepEqual(auditReferenceOnly.reviewBlockers, []);

  const moodletLockedPass = buildTranslationReviewAudit({
    sourceText: 'Moodlet gained',
    targetText: 'Nhan Moodlet',
    glossaryEntries: [
      {
        englishTerm: 'Moodlet',
        vietnameseTerm: 'Moodlet',
        rulesContext: 'Sims-specific temporary mood/buff UI concept. Keep unchanged.',
        isLocked: true,
      },
    ],
  });
  assert.deepEqual(moodletLockedPass.glossaryAudit.lockedMissing, []);
  assert.deepEqual(moodletLockedPass.reviewBlockers, []);

  const moodletTranslatedVariant = buildTranslationReviewAudit({
    sourceText: 'Moodlet gained',
    targetText: 'Nhan Tam Trang moi',
    glossaryEntries: [
      {
        englishTerm: 'Moodlet',
        vietnameseTerm: 'Moodlet',
        rulesContext: 'Sims-specific temporary mood/buff UI concept. Keep unchanged.',
        isLocked: true,
      },
    ],
  });
  assert.equal(moodletTranslatedVariant.glossaryAudit.lockedMissing[0]?.englishTerm, 'Moodlet');
  assert.ok(moodletTranslatedVariant.reviewBlockers.includes('locked_glossary_missing:Moodlet'));

  const traitSentenceCasePass = buildTranslationReviewAudit({
    sourceText: 'Trait',
    targetText: 'dac diem',
    glossaryEntries: [
      {
        englishTerm: 'Trait',
        vietnameseTerm: 'Dac Diem',
        rulesContext: 'Trait label',
        isLocked: true,
      },
    ],
  });
  assert.deepEqual(traitSentenceCasePass.glossaryAudit.lockedMissing, []);

  const aspirationSentenceCasePass = buildTranslationReviewAudit({
    sourceText: 'Aspiration',
    targetText: 'khat vong',
    glossaryEntries: [
      {
        englishTerm: 'Aspiration',
        vietnameseTerm: 'Khat Vong',
        rulesContext: 'Aspiration label',
        isLocked: true,
      },
    ],
  });
  assert.deepEqual(aspirationSentenceCasePass.glossaryAudit.lockedMissing, []);

  const lotIdiomIgnored = buildTranslationReviewAudit({
    sourceText: 'That is a lot of clutter.',
    targetText: 'Do la rat nhieu do lon xon.',
    glossaryEntries: [
      {
        englishTerm: 'Lot',
        vietnameseTerm: 'Lo Dat',
        rulesContext: 'Build/world parcel term.',
        isLocked: true,
        excludePattern: SIMS_LOT_EXCLUDE_PATTERN,
        sourceVariants: ['Lots'],
      },
    ],
  });
  assert.deepEqual(lotIdiomIgnored.glossaryAudit.lockedMissing, []);
  assert.deepEqual(lotIdiomIgnored.reviewBlockers, []);

  const lotGameplayContextPass = buildTranslationReviewAudit({
    sourceText: 'No traits are assigned to this lot.',
    targetText: 'Khong co dac diem nao duoc gan cho lo dat nay.',
    glossaryEntries: [
      {
        englishTerm: 'Lot',
        vietnameseTerm: 'Lo Dat',
        rulesContext: 'Build/world parcel term.',
        isLocked: true,
        excludePattern: SIMS_LOT_EXCLUDE_PATTERN,
        sourceVariants: ['Lots'],
      },
    ],
  });
  assert.deepEqual(lotGameplayContextPass.glossaryAudit.lockedMissing, []);

  const lotsGameplayContextPass = buildTranslationReviewAudit({
    sourceText: 'Explore and save inspiring new Lots.',
    targetText: 'Kham pha va luu cac lo dat moi day cam hung.',
    glossaryEntries: [
      {
        englishTerm: 'Lot',
        vietnameseTerm: 'Lo Dat',
        rulesContext: 'Build/world parcel term.',
        isLocked: true,
        excludePattern: SIMS_LOT_EXCLUDE_PATTERN,
        sourceVariants: ['Lots'],
      },
    ],
  });
  assert.deepEqual(lotsGameplayContextPass.glossaryAudit.lockedMissing, []);
  const lotRule = { excludePattern: SIMS_LOT_EXCLUDE_PATTERN };
  assert.equal(sourceHasTerm('Trait', 'Portrait reference image'), false);
  assert.equal(sourceHasTerm('Trait', 'Trait reference label'), true);
  assert.equal(sourceHasTerm('Lot', 'That is a lot of clutter.', lotRule), false);
  assert.equal(sourceHasTerm('Lot', 'There are lots of rewards.', lotRule), false);
  assert.equal(sourceHasTerm('Lot', 'No traits are assigned to this lot.', lotRule), true);
  assert.equal(targetHasTerm('day la dac diem tot', 'Dac Diem'), true);
  assert.match(liveEvaluationRegressionSource, /46762/);
  assert.match(liveEvaluationRegressionSource, /assertAllTargetsReported/);
  assert.match(liveEvaluationRegressionSource, /RegressionProfile = 'core' \| 'quality-small' \| 'medium' \| 'broad' \| 'hardcase' \| 'stress'/);
  assert.match(liveEvaluationRegressionSource, /selectProfileRegressionRows/);
  assert.match(liveEvaluationRegressionSource, /QUALITY_SMALL_PROFILE_MIN_SOURCE_LENGTH = 250/);
  assert.match(liveEvaluationRegressionSource, /QUALITY_SMALL_PROFILE_DEFAULT_MAX_SOURCE_LENGTH = 700/);
  assert.match(liveEvaluationRegressionSource, /QUALITY_SMALL_PROFILE_DEFAULT_CHUNK_SIZE = 1/);
  assert.match(liveEvaluationRegressionSource, /QUALITY_SMALL_PROFILE_DEFAULT_ROW_TIMEOUT_MS = 120_000/);
  assert.match(liveEvaluationRegressionSource, /MEDIUM_PROFILE_MIN_SOURCE_LENGTH = 500/);
  assert.match(liveEvaluationRegressionSource, /MEDIUM_PROFILE_DEFAULT_MAX_SOURCE_LENGTH = 899/);
  assert.match(liveEvaluationRegressionSource, /MEDIUM_PROFILE_DEFAULT_CHUNK_SIZE = 1/);
  assert.match(liveEvaluationRegressionSource, /MEDIUM_PROFILE_DEFAULT_ROW_TIMEOUT_MS = 180_000/);
  assert.match(liveEvaluationRegressionSource, /const defaultLimit = profile === 'quality-small' \? 5 : profile === 'medium' \? 10 : 20/);
  assert.match(liveEvaluationRegressionSource, /type EvaluationMode = 'quality' \| 'balanced' \| 'latency' \| 'deep'/);
  assert.match(liveEvaluationRegressionSource, /args\.includes\('--deep'\)/);
  assert.match(liveEvaluationRegressionSource, /evaluationMode: args\.evaluationMode/);
  assert.match(liveEvaluationRegressionSource, /Evaluation mode:/);
  assert.match(liveEvaluationRegressionSource, /profile === 'medium'/);
  assert.match(liveEvaluationRegressionSource, /evaluationMode === 'deep' \|\| profile === 'stress'/);
  assert.match(liveEvaluationRegressionSource, /HARDCASE_PROFILE_DEFAULT_CHUNK_SIZE = 1/);
  assert.match(liveEvaluationRegressionSource, /HARDCASE_PROFILE_DEFAULT_ROW_TIMEOUT_MS = 120_000/);
  assert.match(liveEvaluationRegressionSource, /HARDCASE_ANCHOR_TRANSLATION_IDS = \[23881\]/);
  assert.match(liveEvaluationRegressionSource, /HARDCASE_PROFILE_PATTERNS/);
  assert.match(liveEvaluationRegressionSource, /source_copy_english_heavy/);
  assert.match(liveEvaluationRegressionSource, /section_symbol/);
  assert.match(liveEvaluationRegressionSource, /dlc_flavor_text/);
  assert.match(liveEvaluationRegressionSource, /BROAD_PROFILE_DEFAULT_MAX_SOURCE_LENGTH = 1000/);
  assert.match(liveEvaluationRegressionSource, /BROAD_PROFILE_DEFAULT_CHUNK_SIZE = 1/);
  assert.match(liveEvaluationRegressionSource, /BROAD_PROFILE_DEFAULT_ROW_TIMEOUT_MS = 60_000/);
  assert.match(liveEvaluationRegressionSource, /STRESS_PROFILE_DEFAULT_CHUNK_SIZE = 1/);
  assert.match(liveEvaluationRegressionSource, /rowTimeoutMs/);
  assert.match(liveEvaluationRegressionSource, /excludeLegalAndLicenseBoilerplate/);
  assert.match(liveEvaluationRegressionSource, /MEDIUM_PROFILE_PATTERNS/);
  assert.match(liveEvaluationRegressionSource, /license agreement/);
  assert.match(liveEvaluationRegressionSource, /not \(english_text ilike any/);
  assert.match(liveEvaluationRegressionSource, /args\.approve \? 'Evaluate \+ Approve' : 'Evaluate only'/);
  assert.match(liveEvaluationRegressionSource, /assertAllTargetsScored/);
  assert.match(workspaceEvaluateRouteSource, /evaluationMode: z\.enum\(\['quality', 'balanced', 'latency', 'deep'\]\)/);
  assert.match(workspaceEvaluateRouteSource, /effectiveAutoApprove = evaluationMode === 'deep' \? false : parsed\.autoApprove/);
  assert.match(workspaceEvaluateRouteSource, /effectiveForceApprove = evaluationMode === 'deep' \? false : parsed\.forceApprove/);
  assert.match(workspaceEvaluateRouteSource, /maxLlmOptions: z\.number\(\)\.int\(\)\.min\(1\)\.max\(12\)\.optional\(\)/);
  assert.match(workspaceEvaluateRouteSource, /maxLlmOptions: parsed\.maxLlmOptions/);
  assert.match(workspaceEvaluateRouteSource, /runCircuitKey: z\.string\(\)\.trim\(\)\.min\(1\)\.max\(120\)\.optional\(\)/);
  assert.match(workspaceEvaluateRouteSource, /runCircuitKey: parsed\.runCircuitKey/);
  assert.match(queueSource, /maxLlmOptions\?: number/);
  assert.match(queueSource, /runCircuitKey\?: string/);
  assert.match(queueSource, /'full_translate'/);
  assert.match(queueSource, /resume\?: boolean/);
  assert.match(workspaceBulkAiWorkerSource, /maxLlmOptions: data\.maxLlmOptions/);
  assert.match(workspaceBulkAiWorkerSource, /runCircuitKey: data\.runCircuitKey/);
  assert.match(workspaceBulkAiWorkerSource, /runFullTranslateAutomationJob/);
  assert.match(workspaceBulkAiWorkerSource, /ops:full-game-automation-run/);
  assert.match(workspaceBulkAiWorkerSource, /--resume/);
  assert.match(fullTranslateRouteSource, /export async function POST/);
  assert.match(fullTranslateRouteSource, /getWorkspaceBulkAiJobId\('full_translate'\)/);
  assert.match(fullTranslateRouteSource, /resumeLatest/);
  assert.match(fullTranslateRouteSource, /assertFullTranslatePreflightReady/);
  assert.match(fullTranslateRouteSource, /FULL_TRANSLATE_PREFLIGHT_FAILED/);
  assert.match(fullTranslateStopRouteSource, /export async function POST/);
  assert.match(fullTranslateStopRouteSource, /writeStopRequest/);
  assert.match(fullTranslateStopRouteSource, /after the current window\/checkpoint/);
  assert.match(fullTranslateSharedSource, /latestStopRequest/);
  assert.match(fullTranslateSharedSource, /\.stop\.json/);
  assert.match(aiTasksPageSource, /FullTranslatePanel/);
  assert.match(aiTasksPageSource, /\/api\/workspace\/full-translate/);
  assert.match(aiTasksPageSource, /\/api\/workspace\/full-translate\/stop/);
  assert.match(aiTasksPageSource, /Dừng an toàn/);
  assert.match(aiTasksPageSource, /getFullTranslateHealthBlocker/);
  assert.match(dockerComposeSource, /\.\/\.omx:\/app\/\.omx/);
  assert.match(evaluationWorkerSource, /loadRunCircuitSnapshot/);
  assert.match(evaluationWorkerSource, /persistRunCircuitSnapshot/);
  assert.match(evaluationWorkerSource, /runCircuitSummary/);
  assert.match(evaluationWorkerSource, /asPositiveMaxLlmOptions\(job\.data\.maxLlmOptions\)/);
  assert.match(evaluationWorkerSource, /maxLlmOptions: maxLlmOptions \?\? getMaxLlmOptionsForSource/);
  assert.match(evaluationWorkerSource, /normalizeRunCircuitKey\(job\.data\.runCircuitKey\)/);
  assert.match(ragRetrievalSource, /initialSnapshot/);
  assert.match(ragRetrievalSource, /const timeoutCounts: Record<RagOptionalCircuitSource, number>/);
  assert.match(evaluationServiceSource, /categorizeNotScoredReason/);
  assert.match(evaluationServiceSource, /notScoredReasonCategory/);
  assert.match(evaluationMetadataSource, /notScoredReasonCategory/);
  assert.match(qualityEvaluationRunSource, /DEFAULT_WINDOW_SIZE = 50/);
  assert.match(qualityEvaluationRunSource, /return 'needs-review'/);
  assert.match(qualityEvaluationRunSource, /DEFAULT_CHUNK_SIZE = 1/);
  assert.match(qualityEvaluationRunSource, /DEFAULT_ROW_TIMEOUT_MS = 180_000/);
  assert.match(qualityEvaluationRunSource, /function parseEvaluationMode/);
  assert.match(qualityEvaluationRunSource, /return 'quality'/);
  assert.match(qualityEvaluationRunSource, /autoApprove: false/);
  assert.match(qualityEvaluationRunSource, /forceApprove: false/);
  assert.match(qualityEvaluationRunSource, /runCircuitKey/);
  assert.match(qualityEvaluationRunSource, /path\.join\('\.omx', 'state', 'quality-eval-runs'\)/);
  assert.match(qualityEvaluationRunSource, /quality-eval-run-\$\{runId\}\.md/);
  assert.match(qualityEvaluationRunSource, /notScoredReasons/);
  assert.match(qualityEvaluationRunSource, /## Timeout Leaders/);
  assert.match(evaluationQualityReviewSource, /Evaluation Quality Review/);
  assert.match(evaluationQualityReviewSource, /KNOWN_QUALITY_TARGETS/);
  assert.match(evaluationQualityReviewSource, /Recommended next action/);

  console.log('evaluation guard tests passed');
}

void main();
