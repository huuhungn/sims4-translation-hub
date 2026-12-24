import { count, desc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import {
  ragEvaluationCases,
  ragEvaluationRuns,
  ragRetrievalTraces,
  semanticTranslationMemory,
  translations,
} from '@/db/schema';
import { env } from '@/lib/env';
import { RAG_RETRIEVAL_VERSION, RAG_RERANK_TIMEOUT_MS } from './rag-retrieval.service';

// Kept apart from rag-health.service, which reads ops.service and so translation-suggestions.service, the caller here.

export type RagMemoryTrustState = 'bootstrap' | 'trusted';

export type RagMemoryTrustReport = {
  memoryTrustState: RagMemoryTrustState;
  memoryTrustReasons: string[];
  recommendedNextActions: string[];
};

export type RagQualityHealth = {
  retrievalVersion: string;
  rerank: {
    enabled: boolean;
    strategy: string;
    timeoutMs: number;
    modelName: string;
  };
  traces: {
    total: number;
    latestAt: string | null;
    warningTraces: number;
    rerankUsed: number;
    rerankFallbacks: number;
    averageLatencyMs: number | null;
  };
  evaluationCases: {
    total: number;
    latestUpdatedAt: string | null;
  };
  latestMetrics: {
    runId: number;
    createdAt: string;
    retrievalVersion: string;
    evaluatedCases: number;
    metrics: Record<string, unknown>;
  } | null;
};

export async function getRagQualityHealth(): Promise<RagQualityHealth> {
  const [traceRows, caseRows, latestRuns] = await Promise.all([
    db.execute<{
      total: number;
      latest_at: string | null;
      warning_traces: number;
      rerank_used: number;
      rerank_fallbacks: number;
      average_latency_ms: number | null;
    }>(sql`
      select
        count(*)::int as total,
        max(created_at)::text as latest_at,
        count(*) filter (where jsonb_array_length(warnings) > 0)::int as warning_traces,
        count(*) filter (where coalesce((rerank_result ->> 'used')::boolean, false))::int as rerank_used,
        count(*) filter (where warnings ? 'llm_rerank_fallback')::int as rerank_fallbacks,
        round(avg(latency_ms))::int as average_latency_ms
      from ${ragRetrievalTraces}
      where retrieval_version = ${RAG_RETRIEVAL_VERSION}
    `),
    db.execute<{
      total: number;
      latest_updated_at: string | null;
    }>(sql`
      select
        count(*)::int as total,
        max(updated_at)::text as latest_updated_at
      from ${ragEvaluationCases}
    `),
    db
      .select()
      .from(ragEvaluationRuns)
      .where(eq(ragEvaluationRuns.retrievalVersion, RAG_RETRIEVAL_VERSION))
      .orderBy(desc(ragEvaluationRuns.createdAt), desc(ragEvaluationRuns.id))
      .limit(1),
  ]);

  const traceRow = traceRows[0];
  const caseRow = caseRows[0];
  const latestRun = latestRuns[0];

  return {
    retrievalVersion: RAG_RETRIEVAL_VERSION,
    rerank: {
      enabled: Boolean(env.OLLAMA_RERANK_MODEL?.trim()),
      strategy: 'hybrid_fusion_with_local_llm_fallback',
      timeoutMs: RAG_RERANK_TIMEOUT_MS,
      modelName: env.OLLAMA_RERANK_MODEL,
    },
    traces: {
      total: Number(traceRow?.total ?? 0),
      latestAt: traceRow?.latest_at ?? null,
      warningTraces: Number(traceRow?.warning_traces ?? 0),
      rerankUsed: Number(traceRow?.rerank_used ?? 0),
      rerankFallbacks: Number(traceRow?.rerank_fallbacks ?? 0),
      averageLatencyMs: traceRow?.average_latency_ms === null || traceRow?.average_latency_ms === undefined
        ? null
        : Number(traceRow.average_latency_ms),
    },
    evaluationCases: {
      total: Number(caseRow?.total ?? 0),
      latestUpdatedAt: caseRow?.latest_updated_at ?? null,
    },
    latestMetrics: latestRun
      ? {
          runId: latestRun.id,
          createdAt: latestRun.createdAt.toISOString(),
          retrievalVersion: latestRun.retrievalVersion,
          evaluatedCases: latestRun.evaluatedCases,
          metrics: latestRun.metrics,
        }
      : null,
  };
}

export async function getRagMemoryTrustReport(): Promise<RagMemoryTrustReport> {
  const [[[memoryRows], [approvedRows]], ragQuality] = await Promise.all([
    Promise.all([
      db.select({ total: count() }).from(semanticTranslationMemory),
      db.select({ total: count() }).from(translations).where(eq(translations.status, 'approved')),
    ]),
    getRagQualityHealth(),
  ]);
  const semanticMemoryRows = Number(memoryRows?.total ?? 0);
  const approvedTranslations = Number(approvedRows?.total ?? 0);

  return buildRagMemoryTrustReport(
    {
      semanticMemoryRows,
      approvedTranslations,
      missingApprovedMemory: Math.max(0, approvedTranslations - semanticMemoryRows),
    },
    ragQuality
  );
}

export function buildRagMemoryTrustReport(
  semanticMemory: {
    semanticMemoryRows: number;
    approvedTranslations: number;
    missingApprovedMemory: number;
  },
  ragQuality: RagQualityHealth
): RagMemoryTrustReport {
  const reasons: string[] = [];
  const actions: string[] = [];
  const latestMetrics = ragQuality.latestMetrics;
  const recallAtSelected = latestMetrics ? getNumericMetric(latestMetrics.metrics, 'recallAtSelected') : null;
  const approvedEvidenceCoverage = latestMetrics ? getNumericMetric(latestMetrics.metrics, 'approvedEvidenceCoverage') : null;
  const warningRate = latestMetrics ? getNumericMetric(latestMetrics.metrics, 'warningRate') : null;
  const rerankFallbackRate = latestMetrics ? getNumericMetric(latestMetrics.metrics, 'rerankFallbackRate') ?? 0 : null;
  const operationalWarningRate = latestMetrics
    ? getNumericMetric(latestMetrics.metrics, 'operationalWarningRate') ?? rerankFallbackRate ?? 0
    : null;
  const qualityWarningRate = latestMetrics
    ? getNumericMetric(latestMetrics.metrics, 'qualityWarningRate') ??
      (warningRate === null || operationalWarningRate === null
        ? null
        : Math.max(0, warningRate - operationalWarningRate))
    : null;

  if (semanticMemory.approvedTranslations === 0) {
    reasons.push('No approved translations exist yet, so there is no trusted Vietnamese memory.');
    actions.push('Approve a representative sample of real Workspace translations first.');
  }

  if (semanticMemory.semanticMemoryRows < env.RAG_TRUST_MIN_MEMORY_ROWS) {
    reasons.push(
      `Approved semantic memory has ${semanticMemory.semanticMemoryRows}/${env.RAG_TRUST_MIN_MEMORY_ROWS} required rows.`
    );
    actions.push('Backfill approved memory after approving enough real translations.');
  }

  if (semanticMemory.missingApprovedMemory > 0) {
    reasons.push(`${semanticMemory.missingApprovedMemory} approved translation(s) are not backfilled into semantic memory.`);
    actions.push('Run Backfill Memory before trusting RAG evidence quality.');
  }

  if (ragQuality.evaluationCases.total < env.RAG_TRUST_MIN_EVAL_CASES) {
    reasons.push(
      `RAG eval cases have ${ragQuality.evaluationCases.total}/${env.RAG_TRUST_MIN_EVAL_CASES} required cases.`
    );
    actions.push('Run Quality Eval after approved memory exists to seed and measure cases.');
  }

  if (!latestMetrics || latestMetrics.evaluatedCases === 0) {
    reasons.push('No persisted RAG quality run with evaluated cases is available.');
    actions.push('Run Quality Eval with persist enabled once memory and eval cases exist.');
  } else {
    if (latestMetrics.evaluatedCases < env.RAG_TRUST_MIN_EVAL_CASES) {
      reasons.push(
        `Latest quality run evaluated ${latestMetrics.evaluatedCases}/${env.RAG_TRUST_MIN_EVAL_CASES} required cases.`
      );
      actions.push('Run Quality Eval with a larger limit after seeding enough cases.');
    }

    if (recallAtSelected === null || recallAtSelected < env.RAG_TRUST_MIN_RECALL_AT_SELECTED) {
      reasons.push(
        `Recall@Selected is ${formatMetricPercent(recallAtSelected)}; required ${formatMetricPercent(env.RAG_TRUST_MIN_RECALL_AT_SELECTED)}.`
      );
      actions.push('Review selected evidence and approved memory coverage before enabling strict auto-approve trust.');
    }

    if (
      approvedEvidenceCoverage === null ||
      approvedEvidenceCoverage < env.RAG_TRUST_MIN_APPROVED_EVIDENCE_COVERAGE
    ) {
      reasons.push(
        `Approved evidence coverage is ${formatMetricPercent(approvedEvidenceCoverage)}; required ${formatMetricPercent(env.RAG_TRUST_MIN_APPROVED_EVIDENCE_COVERAGE)}.`
      );
      actions.push('Approve and backfill more representative memory before enabling strict auto-approve trust.');
    }

    if (qualityWarningRate === null || qualityWarningRate > env.RAG_TRUST_MAX_WARNING_RATE) {
      reasons.push(
        `RAG quality warning rate is ${formatMetricPercent(qualityWarningRate)}; maximum ${formatMetricPercent(env.RAG_TRUST_MAX_WARNING_RATE)}.`
      );
      actions.push('Inspect quality warnings such as missing approved memory or reference-only context, then rerun quality after fixes.');
    }

    if (
      operationalWarningRate !== null &&
      operationalWarningRate > env.RAG_TRUST_MAX_WARNING_RATE &&
      recallAtSelected !== null &&
      recallAtSelected >= env.RAG_TRUST_MIN_RECALL_AT_SELECTED &&
      approvedEvidenceCoverage !== null &&
      approvedEvidenceCoverage >= env.RAG_TRUST_MIN_APPROVED_EVIDENCE_COVERAGE
    ) {
      actions.push('Rerank fallback is operational only right now: recall and approved memory coverage pass, so tune rerank timeout separately from trust gating.');
    }
  }

  const memoryTrustState: RagMemoryTrustState = reasons.length === 0 ? 'trusted' : 'bootstrap';
  if (memoryTrustState === 'trusted') {
    actions.push('Trusted mode is active; auto-approve requires strong approved-memory evidence.');
  }

  return {
    memoryTrustState,
    memoryTrustReasons: dedupeStrings(reasons),
    recommendedNextActions: dedupeStrings(actions),
  };
}

function getNumericMetric(metrics: Record<string, unknown>, key: string): number | null {
  const value = metrics[key];
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function formatMetricPercent(value: number | null): string {
  if (value === null) return 'not available';
  return `${Math.round(value * 100)}%`;
}

function dedupeStrings(values: string[]): string[] {
  return Array.from(new Set(values));
}
