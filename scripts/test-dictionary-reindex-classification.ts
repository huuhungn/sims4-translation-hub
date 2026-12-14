import assert from 'node:assert/strict';
import { readModuleSource } from '../tests/_lib/module-source';

process.env.SKIP_ENV_VALIDATION = '1';

async function main() {
  const {
    buildDictionaryReferenceMissingDiagnostics,
    buildDictionaryEmbeddingAttempts,
    buildDictionaryEmbeddingInput,
    classifyDictionaryReferenceIndexError,
    DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION,
    validateDictionaryEmbeddingVector,
  } = await import('../services/dictionary-reference-memory.service');
  const { EMBEDDING_VECTOR_DIMENSIONS } = await import('../lib/embedding-config');
  const routeSource = readModuleSource('app/api/dictionary/reference-reindex/route.ts');
  const promptPageSource = readModuleSource('app/prompts/page.tsx');

  const nan = classifyDictionaryReferenceIndexError(
    new Error('Failed to embed text with Ollama: {"error":"failed to encode response: json: unsupported value: NaN"}')
  );
  assert.equal(nan.code, 'embedding_non_finite');
  assert.equal(nan.retryable, false);
  assert.equal(nan.infrastructure, false);

  const nanAfterFallback = classifyDictionaryReferenceIndexError(
    new Error('Dictionary embedding failed after full, source_only, raw_preserve, sentence_anchor, compact, keyword_anchor input fallback attempts. Last error: Failed to embed text with Ollama: {"error":"failed to encode response: json: unsupported value: NaN"}')
  );
  assert.equal(nanAfterFallback.code, 'embedding_non_finite');
  assert.equal(nanAfterFallback.retryable, false);
  assert.equal(nanAfterFallback.infrastructure, false);

  const nanAfterEndpointFallback = classifyDictionaryReferenceIndexError(
    new Error('Failed to embed text with Ollama after /api/embed and /api/embeddings fallback. Primary error: Failed to embed text with Ollama: {"error":"failed to encode response: json: unsupported value: NaN"}. Last error: Failed to embed text with Ollama legacy endpoint: 404 page not found')
  );
  assert.equal(nanAfterEndpointFallback.code, 'embedding_non_finite');
  assert.equal(nanAfterEndpointFallback.retryable, false);
  assert.equal(nanAfterEndpointFallback.infrastructure, false);

  const lowInformation = classifyDictionaryReferenceIndexError(
    new Error('Skipped low-information dictionary reference before embedding.')
  );
  assert.equal(lowInformation.code, 'skipped_low_information');
  assert.equal(lowInformation.retryable, false);
  assert.equal(lowInformation.infrastructure, false);

  const fetchFailed = classifyDictionaryReferenceIndexError(new Error('fetch failed'));
  assert.equal(fetchFailed.code, 'embedding_provider_unavailable');
  assert.equal(fetchFailed.retryable, true);
  assert.equal(fetchFailed.infrastructure, true);

  const database = classifyDictionaryReferenceIndexError(new Error('postgres relation does not exist'));
  assert.equal(database.code, 'database_error');
  assert.equal(database.retryable, true);
  assert.equal(database.infrastructure, true);

  const raw = 'He   lloo!';
  const input = buildDictionaryEmbeddingInput({ value: raw, pack: 'BASE_GAME', lang: 'English' });
  assert.equal(input.rawText, raw);
  assert.match(input.embeddingText, /He lloo!/);
  assert.doesNotMatch(input.embeddingText, /Helloo!/);
  assert.equal(input.embeddingInputVersion, DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION);
  assert.equal(input.lowInformation, false);
  assert.equal(DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION, 'dictionary-embedding-text-hygiene-v8-qwen3-4096');

  assert.doesNotThrow(() =>
    validateDictionaryEmbeddingVector('valid-qwen3-vector', Array.from({ length: EMBEDDING_VECTOR_DIMENSIONS }, () => 0))
  );
  assert.throws(
    () => validateDictionaryEmbeddingVector('old-bge-vector', Array.from({ length: 1024 }, () => 0)),
    /expected 4096/
  );
  assert.throws(
    () => validateDictionaryEmbeddingVector('nan-qwen3-vector', Array.from({ length: EMBEDDING_VECTOR_DIMENSIONS }, (_, index) => index === 7 ? Number.NaN : 0)),
    /non-finite/
  );

  const formatted = buildDictionaryEmbeddingInput({
    value: '<b>{0.String}</b> [Not a token phrase] [SIM_FIRST_NAME]',
    pack: 'EP01',
    lang: 'English',
  });
  assert.equal(formatted.rawText, '<b>{0.String}</b> [Not a token phrase] [SIM_FIRST_NAME]');
  assert.match(formatted.embeddingText, /SIM_TAG/);
  assert.match(formatted.embeddingText, /SIM_PLACEHOLDER/);
  assert.match(formatted.embeddingText, /Not a token phrase/);
  assert.match(formatted.embeddingText, /SIM_TOKEN/);

  const lowInfo = buildDictionaryEmbeddingInput({ value: '<b>{0.String}</b> [SIM_FIRST_NAME]', pack: 'BASE_GAME', lang: 'English' });
  assert.equal(lowInfo.lowInformation, true);

  const problematicLongText = buildDictionaryEmbeddingInput({
    value:
      "On the <b>My Bio</b> page you will see information about your Sim. Included is their <b>Sexual Orientation</b> and options for selecting which age group of Sims they are looking to meet. You will be able to select two traits from your Sim to highlight to other Sims and take a selfie that shows off your Sim. Selfies are a great way to display some personality for your Sim, but you might need to work on your <b>Photography Skill</b> if your pictures aren't turning out good.",
    pack: 'EP16',
    lang: 'English',
  });
  const attempts = buildDictionaryEmbeddingAttempts(problematicLongText);
  assert.deepEqual(
    attempts.map((attempt) => attempt.label),
    ['full', 'source_only', 'raw_preserve', 'sentence_anchor', 'compact', 'keyword_anchor', 'semantic_anchor']
  );
  const sentenceAnchor = attempts.find((attempt) => attempt.label === 'sentence_anchor');
  const keywordAnchor = attempts.find((attempt) => attempt.label === 'keyword_anchor');
  assert.ok(sentenceAnchor);
  assert.ok(keywordAnchor);
  assert.ok(sentenceAnchor.text.length <= 260);
  assert.match(keywordAnchor.text, /Sexual|Orientation|Photography/);

  const spongeBobText = buildDictionaryEmbeddingInput({
    value:
      "Perfect for storing treasures or bedtime essentials, this nightstand features eye-catching patterns reminiscent of the lively sea life in Bikini Bottom. Whether it's a place for jellyfishing gear or a cozy spot for a bedtime story, this nightstand is ready to bring a splash of joy and imagination to your little one's space.",
    pack: 'SP70',
    lang: 'English',
  });
  const spongeBobSemanticAnchor = buildDictionaryEmbeddingAttempts(spongeBobText).find((attempt) => attempt.label === 'semantic_anchor');
  assert.ok(spongeBobSemanticAnchor);
  assert.doesNotMatch(spongeBobSemanticAnchor.text, /\bPerfect\b/i);
  assert.match(spongeBobSemanticAnchor.text, /nightstand|Bikini|jellyfishing/);

  const diagnostics = buildDictionaryReferenceMissingDiagnostics({
    status: {
      totalDictionaryRows: 12,
      dictionaryRows: 10,
      embeddingRows: 7,
      indexedSources: 7,
      missingSources: 3,
      coveragePercent: 70,
      embeddingModel: 'test-model',
      vectorLocales: ['English'],
      isAllLocaleVectorIndex: false,
      isVectorReady: false,
      byLocale: [],
      byPack: [],
      embeddingInputVersion: DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION,
      currentIndexedSources: 7,
      staleSources: 2,
      byVersion: [],
      sanitizerSummary: {
        currentVersion: DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION,
        currentIndexedSources: 7,
        currentEmbeddingRows: 7,
        staleSources: 2,
        staleEmbeddingRows: 2,
        legacyEmbeddingRows: 0,
        currentCoveragePercent: 70,
      },
    },
    operationalStatus: {
      latestRun: null,
      currentRun: null,
      resumableRun: null,
      recentRuns: [],
      failureSummary: {
        totalFailures: 0,
        retryableFailures: 0,
        quarantinedFailures: 0,
        recentFailures: [],
        byErrorCode: [],
      },
      effectiveProgress: {
        totalIndexableSources: 10,
        indexedSources: 7,
        quarantinedSources: 1,
        retryableFailureSources: 1,
        lowInformationSources: 1,
        skippedRunSources: 1,
        removedRunSources: 0,
        failedRunSources: 0,
        processedEffective: 9,
        pendingSources: 1,
        coveragePercent: 70,
        effectiveProcessedPercent: 90,
      },
      resetAvailability: {
        canReset: true,
        blockers: [],
        activeJobs: 0,
        queuedJobs: 0,
      },
    },
  });
  assert.equal(diagnostics.pendingIndexableSources, 1);
  assert.equal(diagnostics.lowInformationSources, 1);
  assert.equal(diagnostics.quarantinedSources, 1);
  assert.equal(diagnostics.staleVersionSources, 2);
  assert.equal(diagnostics.queuedOrRunning, false);
  assert.equal(diagnostics.queueHasActiveWork, false);
  assert.equal(diagnostics.staleQueuedRunRecord, false);
  assert.deepEqual(diagnostics.samples.pendingIndexable, []);

  const staleQueuedRunDiagnostics = buildDictionaryReferenceMissingDiagnostics({
    status: {
      ...diagnostics,
      totalDictionaryRows: 12,
      dictionaryRows: 10,
      embeddingRows: 7,
      indexedSources: 7,
      coveragePercent: 70,
      embeddingModel: 'test-model',
      vectorLocales: ['English'],
      isAllLocaleVectorIndex: false,
      isVectorReady: false,
      byLocale: [],
      byPack: [],
      embeddingInputVersion: DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION,
      currentIndexedSources: 7,
      staleSources: 2,
      byVersion: [],
      sanitizerSummary: {
        currentVersion: DICTIONARY_REFERENCE_EMBEDDING_INPUT_VERSION,
        currentIndexedSources: 7,
        currentEmbeddingRows: 7,
        staleSources: 2,
        staleEmbeddingRows: 2,
        legacyEmbeddingRows: 0,
        currentCoveragePercent: 70,
      },
    },
    operationalStatus: {
      latestRun: null,
      currentRun: {
        runId: 'manual-stale',
        status: 'queued',
        mode: 'new',
        localeScope: 'English',
        packScope: null,
        cursor: null,
        currentSourceId: null,
        batchSize: 25,
        totalSources: 10,
        fetched: 0,
        processed: 0,
        indexed: 0,
        skipped: 0,
        removed: 0,
        failed: 0,
        progressPercent: 0,
        lastError: null,
        stoppedReason: null,
        startedAt: null,
        completedAt: null,
        createdAt: new Date(0).toISOString(),
        updatedAt: new Date(0).toISOString(),
      },
      resumableRun: null,
      recentRuns: [],
      failureSummary: {
        totalFailures: 0,
        retryableFailures: 0,
        quarantinedFailures: 0,
        recentFailures: [],
        byErrorCode: [],
      },
      effectiveProgress: {
        totalIndexableSources: 10,
        indexedSources: 7,
        quarantinedSources: 1,
        retryableFailureSources: 1,
        lowInformationSources: 1,
        skippedRunSources: 1,
        removedRunSources: 0,
        failedRunSources: 0,
        processedEffective: 9,
        pendingSources: 1,
        coveragePercent: 70,
        effectiveProcessedPercent: 90,
      },
      resetAvailability: {
        canReset: true,
        blockers: [],
        activeJobs: 0,
        queuedJobs: 0,
      },
    },
    queueHasActiveWork: false,
  });
  assert.equal(staleQueuedRunDiagnostics.queuedOrRunning, false);
  assert.equal(staleQueuedRunDiagnostics.queueHasActiveWork, false);
  assert.equal(staleQueuedRunDiagnostics.staleQueuedRunRecord, true);
  assert.match(routeSource, /missingDiagnostics/);
  assert.match(routeSource, /queueHasActiveWork/);
  assert.match(routeSource, /getDictionaryReferenceMissingDiagnosticsSamples\(5\)/);
  assert.match(promptPageSource, /dictionaryPendingSources > 0 \? 'Vì sao còn chờ' : 'Phân tích dòng thiếu thô'/);
  assert.match(promptPageSource, /vẫn cần lập chỉ mục vector/);
  assert.match(promptPageSource, /nằm ngoài độ phủ vector hiện tại, nhưng số đang chờ thực tế là 0/);
  assert.match(promptPageSource, /Bước tiếp theo: chạy hoặc tiếp tục lập chỉ mục lại từ điển/);
  assert.match(promptPageSource, /Không thấy tác vụ lập chỉ mục lại nào đang chạy/);
  assert.match(promptPageSource, /staleQueuedRunRecord/);
  assert.match(promptPageSource, /Chiến lược ngôn ngữ từ điển/);
  assert.match(promptPageSource, /Phạm vi chỉ mục vector/);
  assert.match(promptPageSource, /chỉ làm tham khảo chéo ngôn ngữ trong cùng instance/);
  assert.match(promptPageSource, /không thể tăng độ tin cậy tự động duyệt nếu không có bộ nhớ tiếng Việt đã duyệt/);
  assert.match(promptPageSource, /Độ phủ vector theo ngôn ngữ/);
  assert.match(promptPageSource, /function DictionaryMissingSampleDrilldown/);
  assert.match(promptPageSource, /Dòng mẫu/);
  assert.match(promptPageSource, /Lỗi bị cách ly/);
  assert.match(promptPageSource, /Chờ lập chỉ mục/);
  assert.match(promptPageSource, /Bỏ qua vì ít thông tin/);
  assert.match(promptPageSource, /Lỗi có thể thử lại/);

  console.log('dictionary reindex classification tests passed');
}

void main();
