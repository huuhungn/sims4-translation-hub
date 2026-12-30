import type {
  EvaluationApprovalResult,
  EvaluationApprovalSummary,
  EvaluationRowTimingReport,
  OpsJobDetail,
  OpsJobScoreDetail,
  RagSourceCircuitSummary,
} from './types';

export function readProgressNumber(value: unknown, key: string): number | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const parsed = Number((value as Record<string, unknown>)[key]);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function readApprovalSummary(value: unknown): EvaluationApprovalSummary | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const summary = record.approvalSummary;
  if (summary && typeof summary === 'object' && !Array.isArray(summary)) {
    const summaryRecord = summary as Record<string, unknown>;
    const approved = Number(summaryRecord.approved);
    const blocked = Number(summaryRecord.blocked);
    const skipped = Number(summaryRecord.skipped);
    if ([approved, blocked, skipped].every(Number.isFinite)) {
      return { approved, blocked, skipped };
    }
  }

  const approved = Number(record.approvedCount);
  const blocked = Number(record.blockedCount);
  const skipped = Number(record.skippedCount);
  if ([approved, blocked, skipped].every(Number.isFinite)) {
    return { approved, blocked, skipped };
  }
  return null;
}

export function readApprovalResults(value: unknown): EvaluationApprovalResult[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  const record = value as Record<string, unknown>;
  const raw = Array.isArray(record.approvalResults) ? record.approvalResults : [];
  return raw.flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const itemRecord = item as Record<string, unknown>;
    const translationId = Number(itemRecord.translationId);
    const approvalStatus = itemRecord.approvalStatus;
    if (!Number.isFinite(translationId)) return [];
    if (approvalStatus !== 'approved' && approvalStatus !== 'blocked' && approvalStatus !== 'skipped') return [];
    return [{
      translationId,
      recommendedOptionKey: typeof itemRecord.recommendedOptionKey === 'string' ? itemRecord.recommendedOptionKey : null,
      autoApprovedOptionKey: typeof itemRecord.autoApprovedOptionKey === 'string' ? itemRecord.autoApprovedOptionKey : null,
      approvalStatus,
      blockedReason: typeof itemRecord.blockedReason === 'string' ? itemRecord.blockedReason : null,
    }];
  });
}

export function readStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0) : [];
}

function readNumberRecord(value: unknown): Record<string, number> {
  const record = asRecord(value);
  if (!record) return {};
  return Object.fromEntries(
    Object.entries(record)
      .map(([key, raw]) => [key, Number(raw)] as const)
      .filter(([, parsed]) => Number.isFinite(parsed))
  );
}

function readStringRecord(value: unknown): Record<string, string> {
  const record = asRecord(value);
  if (!record) return {};
  return Object.fromEntries(
    Object.entries(record).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
  );
}

export function readRagSourceCircuitSummary(value: unknown): RagSourceCircuitSummary | null {
  const record = asRecord(value);
  const summary = asRecord(record?.runCircuitSummary ?? record?.sourceCircuitSummary ?? value);
  if (!summary) return null;

  const threshold = Number(summary.threshold);
  const parsed: RagSourceCircuitSummary = {
    threshold: Number.isFinite(threshold) ? threshold : null,
    thresholds: readNumberRecord(summary.thresholds),
    timeoutCounts: readNumberRecord(summary.timeoutCounts),
    openSources: readStringArray(summary.openSources),
    lastWarnings: readStringRecord(summary.lastWarnings),
  };

  const hasData =
    parsed.threshold !== null ||
    Object.keys(parsed.thresholds).length > 0 ||
    Object.keys(parsed.timeoutCounts).length > 0 ||
    parsed.openSources.length > 0 ||
    Object.keys(parsed.lastWarnings).length > 0;
  return hasData ? parsed : null;
}

export function readRecordNumber(record: Record<string, unknown> | null, key: string): number | null {
  const parsed = Number(record?.[key]);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function collectReturnTimingRecords(value: unknown): Array<Record<string, unknown>> {
  const record = asRecord(value);
  if (!record) return [];
  const results = Array.isArray(record.results)
    ? record.results.map((item) => asRecord(item)).filter((item): item is Record<string, unknown> => Boolean(item))
    : [];
  return [record, ...results];
}

export function readTimingNumber(
  progress: Record<string, unknown> | null,
  returnRecords: Array<Record<string, unknown>>,
  scores: OpsJobScoreDetail[],
  key: keyof OpsJobScoreDetail | string
): number | null {
  const fromProgress = readRecordNumber(progress, key);
  if (fromProgress !== null) return fromProgress;
  for (const record of returnRecords) {
    const fromReturn = readRecordNumber(record, key);
    if (fromReturn !== null) return fromReturn;
  }
  for (const score of scores) {
    const value = score[key as keyof OpsJobScoreDetail];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      return value;
    }
  }
  return null;
}

export function readTimingString(
  progress: Record<string, unknown> | null,
  returnRecords: Array<Record<string, unknown>>,
  scores: OpsJobScoreDetail[],
  key: keyof OpsJobScoreDetail | string
): string | null {
  const fromProgress = progress?.[key];
  if (typeof fromProgress === 'string' && fromProgress.trim()) return fromProgress;
  for (const record of returnRecords) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value;
  }
  for (const score of scores) {
    const value = score[key as keyof OpsJobScoreDetail];
    if (typeof value === 'string' && value.trim()) return value;
  }
  return null;
}

export function readTimingBoolean(
  progress: Record<string, unknown> | null,
  returnRecords: Array<Record<string, unknown>>,
  scores: OpsJobScoreDetail[],
  key: keyof OpsJobScoreDetail | string
): boolean | null {
  const fromProgress = progress?.[key];
  if (typeof fromProgress === 'boolean') return fromProgress;
  for (const record of returnRecords) {
    const value = record[key];
    if (typeof value === 'boolean') return value;
  }
  for (const score of scores) {
    const value = score[key as keyof OpsJobScoreDetail];
    if (typeof value === 'boolean') return value;
  }
  return null;
}

function normalizeRowTimingReport(value: unknown): EvaluationRowTimingReport | null {
  const record = asRecord(value);
  if (!record) return null;
  const translationId = Number(record.translationId);
  if (!Number.isFinite(translationId)) return null;
  const readMs = (key: keyof EvaluationRowTimingReport): number | undefined => {
    const parsed = Number(record[key]);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
  };
  return {
    translationId,
    durationMs: readMs('durationMs'),
    contextBuildMs: readMs('contextBuildMs'),
    ragOnlyMs: readMs('ragOnlyMs'),
    approvedMemoryMs: readMs('approvedMemoryMs'),
    dictionaryVectorMs: readMs('dictionaryVectorMs'),
    rerankMs: readMs('rerankMs'),
    gameKnowledgeMs: readMs('gameKnowledgeMs'),
    llmEvalMs: readMs('llmEvalMs'),
    retryMs: readMs('retryMs'),
    fallbackReason: typeof record.fallbackReason === 'string' ? record.fallbackReason : null,
    evaluationMode:
      record.evaluationMode === 'quality' || record.evaluationMode === 'balanced' || record.evaluationMode === 'latency' || record.evaluationMode === 'deep'
        ? record.evaluationMode
        : undefined,
    thinkingEnabled: typeof record.thinkingEnabled === 'boolean' ? record.thinkingEnabled : undefined,
    pronounAdvisoryUsed: typeof record.pronounAdvisoryUsed === 'boolean' ? record.pronounAdvisoryUsed : undefined,
    llmScoredOptionCount: readMs('llmScoredOptionCount'),
    retrySkipped: typeof record.retrySkipped === 'boolean' ? record.retrySkipped : undefined,
    qualityFallbackReason: typeof record.qualityFallbackReason === 'string' ? record.qualityFallbackReason : null,
    approvedMemoryCircuitOpen: typeof record.approvedMemoryCircuitOpen === 'boolean' ? record.approvedMemoryCircuitOpen : undefined,
    timedOutSources: readStringArray(record.timedOutSources),
    skippedOptionalSources: readStringArray(record.skippedOptionalSources),
  };
}

export function readEvaluationRowTimingReports(detail: OpsJobDetail | null): EvaluationRowTimingReport[] {
  if (!detail || detail.job.kind !== 'evaluation') return [];
  const progressRecord = asRecord(detail.job.progress ?? null);
  const returnRecord = asRecord(detail.job.returnValue ?? null);
  const fromReturn = Array.isArray(returnRecord?.rowTimingReports) ? returnRecord.rowTimingReports : [];
  const fromProgress = Array.isArray(progressRecord?.rowTimingReports) ? progressRecord.rowTimingReports : [];
  const fromResults = Array.isArray(returnRecord?.results)
    ? returnRecord.results
        .map((item) => asRecord(item))
        .map((item) => item?.rowTiming)
    : [];
  const fromApprovals = [
    ...(Array.isArray(returnRecord?.approvalResults) ? returnRecord.approvalResults : []),
    ...(Array.isArray(progressRecord?.approvalResults) ? progressRecord.approvalResults : []),
  ]
    .map((item) => asRecord(item))
    .map((item) => item?.timing);

  const byTranslationId = new Map<number, EvaluationRowTimingReport>();
  for (const report of [...fromProgress, ...fromReturn, ...fromResults, ...fromApprovals]) {
    const normalized = normalizeRowTimingReport(report);
    if (!normalized) continue;
    byTranslationId.set(normalized.translationId, {
      ...byTranslationId.get(normalized.translationId),
      ...normalized,
    });
  }
  return [...byTranslationId.values()].sort(
    (left, right) => (right.durationMs ?? 0) - (left.durationMs ?? 0)
  );
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function readRecordString(record: Record<string, unknown> | null | undefined, key: string): string | null {
  const value = record?.[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}
