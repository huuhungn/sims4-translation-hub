import {
  formatDetailValue,
  formatDuration,
  formatOpsScoreLabel,
  getJobStatusLabel,
  isOpsScoreNotScored,
  isStoppedJob,
} from './job-format';
import {
  asRecord,
  collectReturnTimingRecords,
  readRagSourceCircuitSummary,
  readStringArray,
  readTimingBoolean,
  readTimingNumber,
  readTimingString,
} from './payload-readers';
import type { DetailTab, OpsJobDetail, OpsJobScoreDetail } from './types';

function formatTimedOutSources(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((source) => asRecord(source))
    .filter((source): source is Record<string, unknown> => Boolean(source))
    .map((source) => {
      const label = typeof source.label === 'string' ? source.label : 'unknown';
      const tier = typeof source.sourceTier === 'string' ? source.sourceTier : 'unknown';
      const timeout = typeof source.sourceTimeoutMs === 'number' ? `${formatDuration(source.sourceTimeoutMs)}` : 'unknown timeout';
      const warning = typeof source.warning === 'string' ? ` | ${source.warning}` : '';
      return `${label} (${tier}, ${timeout})${warning}`;
    });
}

function collectScoreWarnings(
  scores: OpsJobScoreDetail[],
  key: 'qualityWarnings' | 'operationalWarnings' | 'evidenceWarnings'
): string[] {
  return [...new Set(scores.flatMap((score) => Array.isArray(score[key]) ? score[key] ?? [] : []))];
}

function buildScoreSourceCacheStats(scores: OpsJobScoreDetail[]): Record<string, unknown> {
  const stats: Record<string, unknown> = {};
  for (const score of scores) {
    for (const [source, value] of Object.entries(score.sourceCacheStats ?? {})) {
      if (!stats[source]) {
        stats[source] = value;
      }
    }
  }
  return stats;
}

export function buildRagSourceHealthDetail(detail: OpsJobDetail | null): Record<string, unknown> | null {
  if (!detail) return null;

  const contextPack = asRecord(detail.rag.contextPack ?? null);
  const retrievalPlan = asRecord(contextPack?.retrievalPlan ?? null);
  const latencyBreakdown = asRecord(contextPack?.latencyBreakdown ?? null);
  const budgetProfile = asRecord(retrievalPlan?.budgetProfile ?? null);
  const progressCircuit = readRagSourceCircuitSummary(detail.job.progress);
  const returnCircuit = readRagSourceCircuitSummary(detail.job.returnValue);
  const sourceCircuitSummary = returnCircuit ?? progressCircuit;
  const timedOutSources = formatTimedOutSources(contextPack?.timedOutSources);
  const skippedOptionalSources = readStringArray(contextPack?.skippedOptionalSources);
  const qualityWarnings = [
    ...new Set([...readStringArray(contextPack?.qualityWarnings), ...collectScoreWarnings(detail.scores, 'qualityWarnings')]),
  ];
  const operationalWarnings = [
    ...new Set([...readStringArray(contextPack?.operationalWarnings), ...collectScoreWarnings(detail.scores, 'operationalWarnings')]),
  ];
  const evidenceWarnings = collectScoreWarnings(detail.scores, 'evidenceWarnings');
  const contextCompleteness =
    typeof contextPack?.contextCompleteness === 'string'
      ? contextPack.contextCompleteness
      : detail.scores.find((score) => score.contextCompleteness)?.contextCompleteness ?? null;
  const contextProfile =
    typeof contextPack?.contextProfile === 'string'
      ? contextPack.contextProfile
      : detail.scores.find((score) => score.contextProfile)?.contextProfile ?? null;
  const scoreSourceCacheStats = buildScoreSourceCacheStats(detail.scores);
  const degradedSignals = [
    ...new Set([...timedOutSources, ...skippedOptionalSources, ...qualityWarnings, ...operationalWarnings, ...evidenceWarnings]),
  ];

  if (
    detail.job.kind !== 'evaluation' &&
    !sourceCircuitSummary &&
    !budgetProfile &&
    timedOutSources.length === 0 &&
    skippedOptionalSources.length === 0 &&
    qualityWarnings.length === 0 &&
    operationalWarnings.length === 0 &&
    evidenceWarnings.length === 0 &&
    Object.keys(scoreSourceCacheStats).length === 0
  ) {
    return null;
  }

  return {
    contextCompleteness,
    contextProfile,
    sourceCircuitSummary: sourceCircuitSummary ?? 'Chưa ghi nhận tóm tắt mạch chấm điểm.',
    timeoutCounts: sourceCircuitSummary?.timeoutCounts ?? {},
    openCircuits: sourceCircuitSummary?.openSources ?? [],
    lastWarningPerSource: sourceCircuitSummary?.lastWarnings ?? {},
    skippedOptionalSources,
    timedOutSources,
    budgetProfile: budgetProfile ?? 'Gói ngữ cảnh này chưa ghi nhận hồ sơ ngân sách chấm điểm.',
    latencyBreakdown: latencyBreakdown ?? 'Chưa ghi nhận phân tích độ trễ.',
    qualityWarnings,
    operationalWarnings,
    evidenceWarnings,
    sourceCacheStats: Object.keys(scoreSourceCacheStats).length > 0 ? scoreSourceCacheStats : 'Chưa lưu thống kê cache nguồn.',
    degradedContextReason: degradedSignals.join('; ') || 'Chưa ghi nhận lý do RAG suy giảm.',
  };
}

export function buildEvaluationTimingDetail(detail: OpsJobDetail | null): Record<string, unknown> | null {
  if (!detail || detail.job.kind !== 'evaluation') return null;

  const progress = asRecord(detail.job.progress ?? null);
  const returnRecords = collectReturnTimingRecords(detail.job.returnValue);
  const scores = detail.scores.length > 0
    ? detail.scores
    : detail.batchTranslations.flatMap((item) => item.scores);

  const timing = {
    contextBuild: formatDuration(readTimingNumber(progress, returnRecords, scores, 'contextBuildMs')),
    ollamaQueueWait: formatDuration(readTimingNumber(progress, returnRecords, scores, 'ollamaQueueWaitMs')),
    llmEvaluation: formatDuration(readTimingNumber(progress, returnRecords, scores, 'llmEvalMs')),
    parse: formatDuration(readTimingNumber(progress, returnRecords, scores, 'parseMs')),
    retry: formatDuration(readTimingNumber(progress, returnRecords, scores, 'retryMs')),
    finalize: formatDuration(readTimingNumber(progress, returnRecords, scores, 'finalizeMs')),
    total: formatDuration(
      readTimingNumber(progress, returnRecords, scores, 'totalMs') ??
        detail.job.durationMs ??
        detail.job.ageMs
    ),
    llmAttemptCount: readTimingNumber(progress, returnRecords, scores, 'llmAttemptCount') ?? 0,
    llmScoredOptionCount: readTimingNumber(progress, returnRecords, scores, 'llmScoredOptionCount') ?? 0,
    deterministicScoredOptionCount:
      readTimingNumber(progress, returnRecords, scores, 'deterministicScoredOptionCount') ?? 0,
    missingLlmOptionCount: readTimingNumber(progress, returnRecords, scores, 'missingLlmOptionCount') ?? 0,
    fallbackReason: readTimingString(progress, returnRecords, scores, 'llmFallbackReason') ?? 'None',
    evaluationMode: readTimingString(progress, returnRecords, scores, 'evaluationMode') ?? 'unknown',
    pronounAdvisoryUsed: readTimingBoolean(progress, returnRecords, scores, 'pronounAdvisoryUsed') ?? null,
    retrySkipped: readTimingBoolean(progress, returnRecords, scores, 'retrySkipped') ?? null,
    qualityFallbackReason: readTimingString(progress, returnRecords, scores, 'qualityFallbackReason') ?? 'None',
  };

  const hasRecordedTiming =
    Object.values(timing).some((value) => typeof value === 'string' && value !== '-' && value !== 'None') ||
    timing.llmAttemptCount > 0 ||
    timing.llmScoredOptionCount > 0 ||
    timing.deterministicScoredOptionCount > 0 ||
    timing.missingLlmOptionCount > 0;

  return hasRecordedTiming ? timing : null;
}

export function getFailureSourceIds(failureSummary: Record<string, unknown> | null): string[] {
  const failures = failureSummary?.recentFailures;
  if (!Array.isArray(failures)) return [];

  return failures
    .map((failure) => asRecord(failure)?.sourceId)
    .filter((sourceId): sourceId is string => typeof sourceId === 'string' && sourceId.length > 0);
}

export function buildSourceOptionsBundle(detail: OpsJobDetail | null) {
  if (!detail) return null;
  if (detail.batchTranslations.length > 0) {
    return {
      job: {
        id: detail.job.id,
        kind: detail.job.kind,
        translationIds: detail.job.translationIds ?? [],
      },
      batchTranslations: detail.batchTranslations.map((item) => ({
        translationId: item.translationId,
        translation: item.translation
          ? {
              id: item.translation.id,
              instanceId: item.translation.instanceId,
              pack: item.translation.dlcTag ?? item.translation.sourceScopeKey,
              sourceScope: `${item.translation.sourceScopeKind}:${item.translation.sourceScopeKey}`,
              englishText: item.translation.englishText,
              currentVietnameseText: item.translation.vietnameseText,
              aiSuggestion: item.translation.aiSuggestion,
              status: item.translation.status,
            }
          : null,
        validationWarnings: item.validationWarnings,
        options: item.options.map((option) => ({
          optionKey: option.optionKey,
          source: option.sourceLabel,
          vietnameseText: option.suggestedText,
          scorePercent: option.scorePercent ?? null,
          absoluteScore: option.absoluteScore ?? null,
          relativeRank: option.relativeRank ?? null,
          qualityVerdict: option.qualityVerdict,
          score: option.score ?? null,
          reasoning: option.scoreReasoning ?? null,
          riskFlags: option.riskFlags ?? [],
          languageStatus: option.languageStatus ?? null,
          formatStatus: option.formatStatus ?? null,
          autoApproveEligible: Boolean(option.autoApproveEligible),
          autoApproveBlockedReason: option.autoApproveBlockedReason ?? null,
        })),
        scores: item.scores,
      })),
    };
  }

  return {
    translation: detail.translation
      ? {
          id: detail.translation.id,
          instanceId: detail.translation.instanceId,
          pack: detail.translation.dlcTag ?? detail.translation.sourceScopeKey,
          sourceScope: `${detail.translation.sourceScopeKind}:${detail.translation.sourceScopeKey}`,
          englishText: detail.translation.englishText,
        }
      : null,
    options: detail.options.map((option) => ({
      optionKey: option.optionKey,
      source: option.sourceLabel,
      vietnameseText: option.suggestedText,
      scorePercent: option.scorePercent ?? null,
      absoluteScore: option.absoluteScore ?? null,
      relativeRank: option.relativeRank ?? null,
      qualityVerdict: option.qualityVerdict,
      score: option.score ?? null,
      reasoning: option.scoreReasoning ?? null,
      riskFlags: option.riskFlags ?? [],
      languageStatus: option.languageStatus ?? null,
      formatStatus: option.formatStatus ?? null,
      autoApproveEligible: Boolean(option.autoApproveEligible),
      autoApproveBlockedReason: option.autoApproveBlockedReason ?? null,
    })),
  };
}

export function getDictionaryReindexRunIdFromDetail(detail: OpsJobDetail | null): string | null {
  if (!detail || detail.job.kind !== 'dictionary_reference_index') return null;
  if (detail.job.dictionaryReindexRunId) return detail.job.dictionaryReindexRunId;
  const data = asRecord(detail.job.data);
  const runId = data?.runId;
  if (typeof runId === 'string' && runId.trim().length > 0) return runId;

  const id = detail.job.id;
  const rootPrefix = 'dictionary-reference-index-reindex_all-';
  if (id.startsWith(rootPrefix) && id.endsWith('-root')) {
    return id.slice(rootPrefix.length, -'-root'.length) || null;
  }

  const batchPrefix = 'dictionary-reference-index-reindex-';
  const uuidSuffix = /-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (id.startsWith(batchPrefix) && uuidSuffix.test(id)) {
    return id.slice(batchPrefix.length).replace(uuidSuffix, '') || null;
  }

  return null;
}

export function buildLlmDebugBundle(detail: OpsJobDetail | null): string {
  if (!detail) return 'No AI task detail loaded.';

  const translation = detail.translation;
  const dictionaryOperations = asRecord(detail.rag.dictionaryOperations ?? null);
  const contextPack = asRecord(detail.rag.contextPack ?? null);
  const ragSourceHealth = buildRagSourceHealthDetail(detail);
  const qualityWarnings = Array.isArray(contextPack?.qualityWarnings)
    ? contextPack.qualityWarnings.filter((warning): warning is string => typeof warning === 'string')
    : [];
  const operationalWarnings = Array.isArray(contextPack?.operationalWarnings)
    ? contextPack.operationalWarnings.filter((warning): warning is string => typeof warning === 'string')
    : [];
  const timedOutSources = Array.isArray(contextPack?.timedOutSources)
    ? contextPack.timedOutSources
        .map((source) => asRecord(source))
        .filter((source): source is Record<string, unknown> => Boolean(source))
        .map((source) => {
          const label = typeof source.label === 'string' ? source.label : 'unknown';
          const tier = typeof source.sourceTier === 'string' ? source.sourceTier : 'unknown';
          const timeout = typeof source.sourceTimeoutMs === 'number' ? `${formatDuration(source.sourceTimeoutMs)}` : 'unknown timeout';
          const warning = typeof source.warning === 'string' ? ` | ${source.warning}` : '';
          return `${label} (${tier}, ${timeout})${warning}`;
        })
    : [];
  const contextCompleteness =
    typeof contextPack?.contextCompleteness === 'string' ? contextPack.contextCompleteness : 'unknown';
  const contextProfile = typeof contextPack?.contextProfile === 'string' ? contextPack.contextProfile : 'unknown';
  const latencyBreakdown = asRecord(contextPack?.latencyBreakdown ?? null);
  const retrievalPlan = asRecord(contextPack?.retrievalPlan ?? null);
  const skippedOptionalSources = Array.isArray(contextPack?.skippedOptionalSources)
    ? contextPack.skippedOptionalSources.filter((source): source is string => typeof source === 'string')
    : [];
  const cacheHits = Array.isArray(contextPack?.cacheHits)
    ? contextPack.cacheHits.filter((source): source is string => typeof source === 'string')
    : [];
  const latencySummary = latencyBreakdown
    ? Object.entries(latencyBreakdown)
        .filter(([, value]) => typeof value === 'number')
        .map(([key, value]) => `${key}: ${formatDuration(value as number)}`)
        .join(' | ')
    : 'unknown';
  const dictionaryRunId = getDictionaryReindexRunIdFromDetail(detail);
  const batchSourceLines = detail.batchTranslations.length > 0
    ? detail.batchTranslations
        .map((item, index) => {
          const t = item.translation;
          return [
            `### Batch item ${index + 1} | Translation ID ${item.translationId}`,
            t ? `Instance ID: ${t.instanceId}` : 'Instance ID: unknown',
            t ? `Scope: ${t.sourceScopeKind}:${t.sourceScopeKey}` : null,
            t ? `Pack: ${t.dlcTag ?? t.sourceScopeKey}` : null,
            item.validationWarnings.length > 0 ? `Validation warnings: ${item.validationWarnings.join('; ')}` : 'Validation warnings: none',
            'English:',
            t?.englishText ?? 'No translation source was found for this batch item.',
            'AI suggestion:',
            item.generatedText ?? t?.aiSuggestion ?? 'No generated text recorded.',
          ].filter(Boolean).join('\n');
        })
        .join('\n\n')
    : null;
  const batchScoreLines = detail.batchTranslations.length > 0
    ? detail.batchTranslations
        .map((item, index) => {
          const scored = item.scores.length > 0
            ? item.scores.map((score) => {
                const risks = (score.riskFlags ?? []).length > 0 ? (score.riskFlags ?? []).join(', ') : 'none';
                return [
                  `#### Score ${score.optionKey ?? `rank-${score.rank}`} | ${formatOpsScoreLabel(score)}`,
                  `Language: ${score.languageStatus ?? 'unknown'} | Format: ${score.formatStatus ?? 'unknown'} | Risks: ${risks}`,
                  score.autoApproveBlockedReason ? `Blocked: ${score.autoApproveBlockedReason}` : null,
                  'Vietnamese:',
                  score.text,
                  'Reasoning:',
                  score.reasoning || 'No reasoning recorded.',
                ].filter(Boolean).join('\n');
              }).join('\n\n')
            : item.options.map((option) => [
                `#### Option ${option.optionKey} | ${option.sourceLabel}`,
                option.suggestedText,
                option.absoluteScore != null || option.scorePercent != null
                  ? `Score: ${option.absoluteScore ?? option.scorePercent}/100`
                  : 'Score: not evaluated',
              ].join('\n')).join('\n\n');
          return [
            `### Batch item ${index + 1} | Translation ID ${item.translationId}`,
            scored || 'No options were recorded.',
          ].join('\n');
        })
        .join('\n\n')
    : null;
  const scoreLines = batchScoreLines ?? (detail.scores.length > 0
    ? detail.scores
        .map((score) => {
          const risks = (score.riskFlags ?? []).length > 0 ? (score.riskFlags ?? []).join(', ') : 'none';
          const blocked = score.autoApproveBlockedReason ? `\nBlocked: ${score.autoApproveBlockedReason}` : '';
          const scoreTiming = [
            typeof score.contextBuildMs === 'number' ? `context ${formatDuration(score.contextBuildMs)}` : null,
            typeof score.ollamaQueueWaitMs === 'number' ? `ollama wait ${formatDuration(score.ollamaQueueWaitMs)}` : null,
            typeof score.llmEvalMs === 'number' ? `LLM ${formatDuration(score.llmEvalMs)}` : null,
            typeof score.parseMs === 'number' ? `parse ${formatDuration(score.parseMs)}` : null,
            typeof score.retryMs === 'number' ? `retry ${formatDuration(score.retryMs)}` : null,
            typeof score.finalizeMs === 'number' ? `finalize ${formatDuration(score.finalizeMs)}` : null,
            typeof score.totalMs === 'number' ? `total ${formatDuration(score.totalMs)}` : null,
          ].filter(Boolean).join(' | ');
          return [
            `### Option ${score.optionKey ?? `rank-${score.rank}`} | Rank ${score.rank} | ${formatOpsScoreLabel(score)}`,
            `Source: ${score.sourceLabel ?? score.source ?? 'unknown'}`,
            `Language: ${score.languageStatus ?? 'unknown'} | Format: ${score.formatStatus ?? 'unknown'} | Context: ${score.contextCompleteness ?? 'unknown'} | Profile: ${score.contextProfile ?? 'unknown'} | Risks: ${risks}`,
            scoreTiming ? `Timing: ${scoreTiming}` : null,
            typeof score.deterministicOnly === 'boolean' ? `Deterministic only: ${score.deterministicOnly ? 'yes' : 'no'}` : null,
            typeof score.llmAttemptCount === 'number' ? `LLM attempts: ${score.llmAttemptCount}` : null,
            typeof score.llmScoredOptionCount === 'number' ? `LLM-scored options: ${score.llmScoredOptionCount}` : null,
            typeof score.deterministicScoredOptionCount === 'number' ? `Deterministic-scored options: ${score.deterministicScoredOptionCount}` : null,
            typeof score.missingLlmOptionCount === 'number' ? `Missing LLM options: ${score.missingLlmOptionCount}` : null,
            score.llmFallbackReason ? `LLM fallback: ${score.llmFallbackReason}` : null,
            isOpsScoreNotScored(score) ? `Not scored reason: ${score.notScoredReason ?? score.qualityFallbackReason ?? score.llmFallbackReason ?? 'retry evaluation'}` : null,
            `Auto-approve eligible: ${score.autoApproveEligible ? 'yes' : 'no'}${blocked}`,
            'Vietnamese:',
            score.text,
            'Reasoning:',
            score.reasoning || 'No reasoning recorded.',
            'Rubric JSON:',
            formatDetailValue(score.rubric),
          ].filter((line): line is string => line !== null).join('\n');
        })
        .join('\n\n')
    : detail.options
        .map((option) => [
          `### Option ${option.optionKey} | ${option.sourceLabel}`,
          option.suggestedText,
          option.absoluteScore != null || option.scorePercent != null
            ? `Score: ${option.absoluteScore ?? option.scorePercent}/100`
            : 'Score: not evaluated',
          option.scoreReasoning ? `Reasoning: ${option.scoreReasoning}` : null,
        ].filter(Boolean).join('\n'))
        .join('\n\n'));

  return [
    '# Sims 4 Translation Hub AI Task Debug Bundle',
    '',
    '## Job',
    `Job ID: ${detail.job.id}`,
    `Queue: ${detail.job.queueName}`,
    `Kind: ${detail.job.kind}`,
    `Status: ${getJobStatusLabel(detail.job)}`,
    `Runtime: ${formatDuration(detail.job.status === 'waiting' || detail.job.status === 'delayed' ? 0 : (detail.job.durationMs ?? detail.job.ageMs ?? 0))}`,
    detail.job.failedReason ? `${isStoppedJob(detail.job) ? 'Stop reason' : 'Failed reason'}: ${detail.job.failedReason}` : null,
    detail.job.previousAttemptError ? `Previous attempt warning: ${detail.job.previousAttemptError}` : null,
    dictionaryRunId ? `Dictionary reindex run ID: ${dictionaryRunId}` : null,
    '',
    '## Source',
    batchSourceLines ??
    (translation
      ? [
          `Translation ID: ${translation.id}`,
          `Instance ID: ${translation.instanceId}`,
          `Scope: ${translation.sourceScopeKind}:${translation.sourceScopeKey}`,
          `Pack: ${translation.dlcTag ?? translation.sourceScopeKey}`,
          'English:',
          translation.englishText,
        ].join('\n')
      : 'No translation source was found for this job.'),
    '',
    '## Candidate Scores / Options',
    scoreLines || 'No options were recorded.',
    '',
    '## RAG Reliability',
    `RAG source health: ${ragSourceHealth ? formatDetailValue(ragSourceHealth) : 'No RAG source health recorded.'}`,
    `Context completeness: ${contextCompleteness}`,
    `Context profile: ${contextProfile}`,
    `Retrieval plan: ${retrievalPlan ? formatDetailValue(retrievalPlan) : 'unknown'}`,
    `Latency breakdown: ${latencySummary}`,
    `Skipped optional source after timeout: ${skippedOptionalSources.length > 0 ? skippedOptionalSources.join(', ') : 'none'}`,
    `Cache hits: ${cacheHits.length > 0 ? cacheHits.join(', ') : 'none'}`,
    `Quality warnings: ${qualityWarnings.length > 0 ? qualityWarnings.join('; ') : 'none'}`,
    `Operational warnings: ${operationalWarnings.length > 0 ? operationalWarnings.join('; ') : 'none'}`,
    timedOutSources.length > 0 ? ['Timed out sources:', ...timedOutSources.map((source) => `- ${source}`)].join('\n') : 'Timed out sources: none',
    '',
    '## RAG Context JSON',
    formatDetailValue(detail.rag.contextPack ?? null),
    '',
    '## Dictionary Reindex Run JSON',
    formatDetailValue(dictionaryOperations ?? null),
    '',
    '## Raw Debug JSON',
    formatDetailValue(detail.debugBundle ?? detail),
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}

export function getDetailTabPayload(detail: OpsJobDetail | null, tab: DetailTab): unknown {
  if (!detail) return null;
  if (tab === 'summary') {
    return {
      job: detail.job,
      translation: detail.translation,
      batchTranslations: detail.batchTranslations,
      dictionaryIndex: detail.rag.dictionaryIndex,
    };
  }
  if (tab === 'scores') {
    return {
      translation: detail.translation
        ? {
            id: detail.translation.id,
            instanceId: detail.translation.instanceId,
            englishText: detail.translation.englishText,
          }
        : null,
      scores: detail.scores,
      options: detail.options,
      batchTranslations: detail.batchTranslations,
    };
  }
  if (tab === 'rag') return detail.rag;
  return detail;
}
