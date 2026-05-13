import assert from 'node:assert/strict';
import type { AiContextPack } from '../services/ai-context-pack.service';
import type { DictionaryReferenceMatch } from '../services/dictionary-reference-memory.service';
import type { GameKnowledgeMatch } from '../services/game-knowledge.service';
import type { RagHealthReport } from '../services/rag-health.service';
import type { RagEvidenceItem, RagRetrievalResult } from '../services/rag-retrieval.service';

process.env.SKIP_ENV_VALIDATION = '1';
process.env.AUTO_APPROVE_MIN_SCORE_PERCENT = '95';
process.env.RAG_TRUST_MIN_MEMORY_ROWS = '50';
process.env.RAG_TRUST_MIN_EVAL_CASES = '50';
process.env.RAG_TRUST_MIN_RECALL_AT_SELECTED = '0.6';
process.env.RAG_TRUST_MIN_APPROVED_EVIDENCE_COVERAGE = '0.6';
process.env.RAG_TRUST_MAX_WARNING_RATE = '0.5';
process.env.OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
process.env.OLLAMA_FALLBACK_BASE_URLS = 'http://fallback.local:11434';

async function main() {
  const {
    applyCandidateCloseTiePolicy,
    compactContextPackForEvaluation,
    EvaluationTimeoutError,
    finalizeCandidateEvaluation,
    getEvaluationPromptMode,
    inspectTranslationCandidate,
    resolveConsistentTieBreakResults,
    shouldUseDeterministicWorkspaceScore,
    withEvaluationLlmTimeout,
  } = await import('../services/evaluation.service');
  const {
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
    getEvaluationRunJobId,
    getWorkspaceQueueTaskKind,
  } = await import('../lib/workspace-queue-utils');
  const {
    compareProtectedSyntax,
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
    findWorkspaceProtectedRanges,
    findWorkspaceTermRanges,
    replaceWorkspaceText,
  } = await import('../lib/workspace-text-utils');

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

  await assert.rejects(
    withEvaluationLlmTimeout(() => new Promise(() => undefined), 20, 'unit test timeout'),
    EvaluationTimeoutError
  );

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

  const criticalTimeoutWarning = 'source_timeout:approved_memory:RAG source approved_memory timed out after 10000ms.';
  const criticalSplit = splitRagWarnings([criticalTimeoutWarning], {
    selectedEvidence: [],
    sourceDiagnostics: [
      {
        label: 'approved_memory',
        sourceTier: 'critical',
        sourceTimeoutMs: 10000,
        warning: criticalTimeoutWarning,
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
  }), 'full');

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
    await createOllamaFetch(5000, { useFallbackBaseUrls: true })('http://127.0.0.1:11434/api/chat');
  } finally {
    globalThis.fetch = originalFetch;
  }
  assert.deepEqual(attemptedUrls, [
    'http://127.0.0.1:11434/api/chat',
    'http://fallback.local:11434/api/chat',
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

  console.log('evaluation guard tests passed');
}

void main();
