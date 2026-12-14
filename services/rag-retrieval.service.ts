import { createHash } from 'node:crypto';
import { and, desc, eq, isNotNull, lt, sql } from 'drizzle-orm';


import { db } from '@/db';
import {
  glossary,
  ragEvaluationCases,
  ragEvaluationRuns,
  ragRetrievalTraces,
  semanticTranslationMemory,
  translations,
} from '@/db/schema';
import { env } from '@/lib/env';
import {
  getRagContextProfileInfo,
  getRagContextProfileSettings,
  type RagContextProfile,
} from '@/lib/rag-profile';
import { TtlCache } from '@/lib/ttl-cache';
import { decodeSimsText } from '@/lib/textUtils';
import { toSimilarityScore } from '@/lib/vector-thresholds';
import { rerankWithCrossEncoder } from './ollama.service';
import { getEmbeddingSourceStats } from './context.service';
import {
  getDictionaryReferenceMatches,
  getExactDictionaryReferences,
  type DictionaryReferenceMatch,
} from './dictionary-reference-memory.service';
import { formatAcceptedVariants } from '@/lib/glossary-matching';
import { getGlossaryMatchesForText, type GlossaryPromptEntry } from './glossary.service';
import { getSemanticTranslationMatches } from './semantic-memory.service';
import type { AiContextTranslationInput } from './ai-context-pack.service';
import type { SemanticTranslationMatch } from '@/types';

export const RAG_RETRIEVAL_VERSION = 'sims4-rag-v2';
export const RAG_RERANK_TIMEOUT_MS = 6_000;

export type RagEvidenceKind =
  | 'glossary'
  | 'approved_memory'
  | 'exact_reference'
  | 'dictionary'
  | 'candidate';

export type RagTrustLevel = 'critical' | 'high' | 'medium' | 'reference' | 'candidate';
export type RagSourceTier = 'critical' | 'optional';
export type RagOptionalCircuitSource = 'approved_memory' | 'dictionary_vector_lexical' | 'cross_encoder_rerank';
export type RagContextCompleteness = 'complete' | 'degraded_safe' | 'degraded_review_required';

export interface RagSourceCircuitSnapshot {
  threshold: number;
  thresholds: Record<RagOptionalCircuitSource, number>;
  timeoutCounts: Record<RagOptionalCircuitSource, number>;
  openSources: RagOptionalCircuitSource[];
  lastWarnings: Partial<Record<RagOptionalCircuitSource, string>>;
}

export interface RagSourceCircuitBreaker {
  shouldSkip(source: RagOptionalCircuitSource): boolean;
  recordWarning(source: RagOptionalCircuitSource, warning: string | null | undefined): void;
  snapshot(): RagSourceCircuitSnapshot;
}

export interface RagTimedOutSource {
  label: string;
  sourceTier: RagSourceTier;
  sourceTimeoutMs: number;
  warning: string;
}

export interface RagRetrievalBudgetProfile {
  label?: string;
  criticalSourceTimeoutMs?: number;
  optionalSourceTimeoutMs?: number;
  dictionaryVectorTimeoutMs?: number;
  rerankTimeoutMs?: number;
  gameKnowledgeTimeoutMs?: number;
}

export interface RagSourceDiagnostic {
  label: string;
  sourceTier: RagSourceTier;
  sourceTimeoutMs: number;
  warning: string | null;
  latencyMs: number;
  cacheHit: boolean;
}

export interface RagLatencyBreakdown {
  glossaryMs: number;
  approvedMemoryMs: number;
  exactReferenceMs: number;
  dictionaryVectorMs: number;
  gameKnowledgeMs?: number;
  rerankMs: number;
  totalMs: number;
}

export interface RagRetrievalPlan {
  contextProfile: RagContextProfile;
  reason: string;
  dictionaryLimit: number;
  selectedEvidenceLimit: number;
  skippedOptionalSources: string[];
  routingReasons: string[];
  budgetProfile?: {
    label: string | null;
    criticalSourceTimeoutMs: number;
    optionalSourceTimeoutMs: number;
    dictionaryVectorTimeoutMs: number;
    rerankTimeoutMs: number;
  };
}

export interface RagSourceCacheStat {
  cacheHit: boolean;
  latencyMs: number;
  sourceTier: RagSourceTier;
}

export interface RagCacheSourceDiagnostics {
  hits: number;
  misses: number;
  total: number;
  hitRate: number;
  cacheable: boolean;
}

export interface RagCacheDiagnostics {
  checkedAt: string;
  sources: Record<string, RagCacheSourceDiagnostics>;
  /** Query embeddings served from memory, from vectors already stored in the database, or by Ollama. */
  embeddingSources: ReturnType<typeof getEmbeddingSourceStats>;
}

export interface RagEvidenceItem {
  id: string;
  kind: RagEvidenceKind;
  trustLevel: RagTrustLevel;
  sourceLabel: string;
  englishText: string;
  vietnameseText?: string | null;
  referenceText: string;
  pack?: string | null;
  locale?: string | null;
  instanceId?: string | null;
  translationId?: number | null;
  memoryId?: number | null;
  sourceId?: string | null;
  distance?: number | null;
  vectorSimilarity?: number | null;
  lexicalOverlap: number;
  packScopeScore: number;
  exactSourceScore: number;
  protectedSyntaxScore: number;
  provenanceScore: number;
  recencyScore: number;
  fusionScore: number;
  selected: boolean;
  rationale: string;
}

export interface RagRerankResult {
  requested: boolean;
  used: boolean;
  reason: string | null;
  selectedIds: string[];
  warning: string | null;
  latencyMs: number;
}

export interface RagRetrievalResult {
  retrievalVersion: string;
  queryHash: string;
  modelName: string;
  embeddingModel: string;
  latencyMs: number;
  evidence: RagEvidenceItem[];
  selectedEvidence: RagEvidenceItem[];
  evidenceWarnings: string[];
  qualityWarnings: string[];
  operationalWarnings: string[];
  timedOutSources: RagTimedOutSource[];
  contextCompleteness: RagContextCompleteness;
  contextProfile: RagContextProfile;
  retrievalPlan: RagRetrievalPlan;
  latencyBreakdown: RagLatencyBreakdown;
  skippedOptionalSources: string[];
  cacheHits: string[];
  sourceCacheStats: Record<string, RagSourceCacheStat>;
  rerank: RagRerankResult;
  glossaryMatches: GlossaryPromptEntry[];
  approvedMemoryMatches: SemanticTranslationMatch[];
  exactDictionaryReferences: DictionaryReferenceMatch[];
  vectorDictionaryReferences: DictionaryReferenceMatch[];
}

export interface RagQualityReport {
  retrievalVersion: string;
  checkedAt: string;
  requestedLimit: number;
  evaluatedCases: number;
  seededCases: number;
  persistedTraces: number;
  metrics: {
    recallAtSelected: number;
    approvedEvidenceCoverage: number;
    dictionaryOnlyAutoApproveBlockRate: number;
    averageSelectedEvidence: number;
    rerankRequestedRate: number;
    rerankUsageRate: number;
    rerankFallbackRate: number;
    qualityWarningRate: number;
    operationalWarningRate: number;
    warningRate: number;
    latencyP50Ms: number;
    latencyP95Ms: number;
    sourceLatencyP50Ms: Record<string, number>;
    sourceLatencyP95Ms: Record<string, number>;
    cacheHitRate: number;
  };
  samples: Array<{
    caseId: number | null;
    translationId: number | null;
    caseType: string;
    expectedEvidenceTier: string;
    hit: boolean;
    selectedKinds: string[];
    warnings: string[];
    expectedPreview: string;
    bestEvidencePreview: string | null;
  }>;
  latestRun: {
    id: number;
    createdAt: string;
    retrievalVersion: string;
    evaluatedCases: number;
    metrics: Record<string, unknown>;
  } | null;
}

const MAX_SELECTED_EVIDENCE = 12;
const RAG_CACHE_TTL_MS = 5 * 60 * 1000;
const RAG_CACHE_MAX_ENTRIES = 500;

const glossaryCache = new TtlCache<GlossaryPromptEntry[]>(RAG_CACHE_TTL_MS, RAG_CACHE_MAX_ENTRIES);
const approvedMemoryCache = new TtlCache<SemanticTranslationMatch[]>(RAG_CACHE_TTL_MS, RAG_CACHE_MAX_ENTRIES);
const exactReferenceCache = new TtlCache<DictionaryReferenceMatch[]>(RAG_CACHE_TTL_MS, RAG_CACHE_MAX_ENTRIES);
const dictionaryReferenceCache = new TtlCache<DictionaryReferenceMatch[]>(RAG_CACHE_TTL_MS, RAG_CACHE_MAX_ENTRIES);
const ragCacheCounters = new Map<string, { hits: number; misses: number; cacheable: boolean }>();

function recordRagCacheEvent(source: string, cacheHit: boolean, cacheable = true): void {
  const current = ragCacheCounters.get(source) ?? { hits: 0, misses: 0, cacheable };
  current.cacheable = current.cacheable && cacheable;
  if (cacheHit) current.hits += 1;
  else current.misses += 1;
  ragCacheCounters.set(source, current);
}

export function getRagCacheDiagnostics(): RagCacheDiagnostics {
  return {
    checkedAt: new Date().toISOString(),
    sources: Object.fromEntries(
      [...ragCacheCounters.entries()].map(([source, counters]) => {
        const total = counters.hits + counters.misses;
        return [
          source,
          {
            hits: counters.hits,
            misses: counters.misses,
            total,
            hitRate: total > 0 ? counters.hits / total : 0,
            cacheable: counters.cacheable,
          },
        ];
      })
    ),
    embeddingSources: getEmbeddingSourceStats(),
  };
}

export function createRagSourceCircuitBreaker(options: {
  threshold?: number;
  thresholds?: Partial<Record<RagOptionalCircuitSource, number>>;
  initialSnapshot?: Partial<RagSourceCircuitSnapshot>;
} = {}): RagSourceCircuitBreaker {
  const threshold = Math.max(1, Math.floor(options.threshold ?? 2));
  const thresholds: Record<RagOptionalCircuitSource, number> = {
    approved_memory: Math.max(
      1,
      Math.floor(options.thresholds?.approved_memory ?? threshold)
    ),
    dictionary_vector_lexical: Math.max(
      1,
      Math.floor(options.thresholds?.dictionary_vector_lexical ?? threshold)
    ),
    cross_encoder_rerank: Math.max(
      1,
      Math.floor(options.thresholds?.cross_encoder_rerank ?? threshold)
    ),
  };
  const timeoutCounts: Record<RagOptionalCircuitSource, number> = {
    approved_memory: Math.max(0, Math.floor(options.initialSnapshot?.timeoutCounts?.approved_memory ?? 0)),
    dictionary_vector_lexical: Math.max(0, Math.floor(options.initialSnapshot?.timeoutCounts?.dictionary_vector_lexical ?? 0)),
    cross_encoder_rerank: Math.max(0, Math.floor(options.initialSnapshot?.timeoutCounts?.cross_encoder_rerank ?? 0)),
  };
  const openSources = new Set<RagOptionalCircuitSource>(
    (options.initialSnapshot?.openSources ?? []).filter((source): source is RagOptionalCircuitSource =>
      source === 'approved_memory' || source === 'dictionary_vector_lexical' || source === 'cross_encoder_rerank'
    )
  );
  const lastWarnings: Partial<Record<RagOptionalCircuitSource, string>> = {
    ...options.initialSnapshot?.lastWarnings,
  };

  for (const source of Object.keys(timeoutCounts) as RagOptionalCircuitSource[]) {
    if (timeoutCounts[source] >= thresholds[source]) {
      openSources.add(source);
    }
  }

  return {
    shouldSkip(source) {
      return openSources.has(source);
    },
    recordWarning(source, warning) {
      if (!warning) return;
      lastWarnings[source] = warning;
      const isTimeout =
        warning.startsWith('source_timeout:') ||
        warning.toLowerCase().includes('timed out') ||
        warning === 'llm_rerank_fallback';
      if (!isTimeout) return;
      timeoutCounts[source] += 1;
      if (timeoutCounts[source] >= thresholds[source]) {
        openSources.add(source);
      }
    },
    snapshot() {
      return {
        threshold,
        thresholds: { ...thresholds },
        timeoutCounts: { ...timeoutCounts },
        openSources: [...openSources],
        lastWarnings: { ...lastWarnings },
      };
    },
  };
}

function stableHash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

async function cached<T>(
  cache: TtlCache<T>,
  key: string,
  task: (signal?: AbortSignal) => Promise<T>,
  signal?: AbortSignal
): Promise<{ value: T; cacheHit: boolean }> {
  const cachedValue = cache.get(key);
  if (cachedValue !== undefined) {
    return { value: cachedValue, cacheHit: true };
  }
  const value = await task(signal);
  cache.set(key, value);
  return { value, cacheHit: false };
}

function normalizeText(value: string): string {
  return decodeSimsText(value).replace(/\s+/g, ' ').trim().toLowerCase();
}

function textPreview(value: string | null | undefined, max = 160): string {
  const normalized = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (normalized.length <= max) return normalized;
  return `${normalized.slice(0, max).replace(/\s+\S*$/, '').trim()}...`;
}

function extractTerms(value: string): string[] {
  return [
    ...new Set(
      normalizeText(value)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .match(/[\p{L}\p{N}]{3,}/gu) ?? []
    ),
  ].slice(0, 80);
}

function lexicalOverlap(left: string, right: string): number {
  const leftTerms = extractTerms(left);
  if (leftTerms.length === 0) return 0;
  const rightTerms = new Set(extractTerms(right));
  const overlap = leftTerms.filter((term) => rightTerms.has(term)).length;
  return Math.min(1, overlap / Math.max(1, leftTerms.length));
}

function extractProtectedSyntax(value: string): string[] {
  return decodeSimsText(value).match(/<\/?[a-zA-Z][^<>]*>|\{[^{}]+\}|%%|%\w+|\[[^\[\]\s]+\]/g) ?? [];
}

function protectedSyntaxScore(source: string, candidate: string): number {
  const sourceTokens = extractProtectedSyntax(source);
  if (sourceTokens.length === 0) return 1;
  const candidateTokens = extractProtectedSyntax(candidate);
  const candidateKey = candidateTokens.join('\n');
  const matched = sourceTokens.filter((token) => candidateKey.includes(token)).length;
  return Math.min(1, matched / sourceTokens.length);
}

function packScopeScore(translation: AiContextTranslationInput, pack?: string | null): number {
  const expectedPack = translation.dlcTag ?? translation.sourceScopeKey ?? null;
  if (!expectedPack || !pack) return 0.25;
  if (expectedPack === pack) return 1;
  if (expectedPack === 'BASE_GAME' || pack === 'BASE_GAME') return 0.55;
  return 0.35;
}

function exactSourceScore(translation: AiContextTranslationInput, evidence: {
  instanceId?: string | null;
  englishText?: string | null;
  referenceText?: string | null;
}): number {
  if (evidence.instanceId && evidence.instanceId === translation.instanceId) return 1;
  if (evidence.englishText && normalizeText(evidence.englishText) === normalizeText(translation.englishText)) return 0.9;
  if (evidence.referenceText && normalizeText(evidence.referenceText) === normalizeText(translation.englishText)) return 0.85;
  return 0;
}

function provenanceScore(kind: RagEvidenceKind, trustLevel: RagTrustLevel): number {
  if (trustLevel === 'critical') return 1;
  if (kind === 'approved_memory') return 0.92;
  if (kind === 'exact_reference') return 0.68;
  if (kind === 'dictionary') return 0.58;
  if (kind === 'candidate') return 0.35;
  return 0.5;
}

function recencyScore(index: number): number {
  return Math.max(0.2, 1 - index * 0.04);
}

function calculateFusionScore(input: {
  kind: RagEvidenceKind;
  trustLevel: RagTrustLevel;
  vectorSimilarity?: number | null;
  lexicalOverlap: number;
  packScopeScore: number;
  exactSourceScore: number;
  protectedSyntaxScore: number;
  recencyScore: number;
}): number {
  const vector = input.vectorSimilarity ?? 0;
  const provenance = provenanceScore(input.kind, input.trustLevel);
  const raw =
    provenance * 0.28 +
    vector * 0.22 +
    input.lexicalOverlap * 0.18 +
    input.packScopeScore * 0.12 +
    input.exactSourceScore * 0.12 +
    input.protectedSyntaxScore * 0.06 +
    input.recencyScore * 0.02;
  return Math.round(Math.max(0, Math.min(1, raw)) * 1000) / 1000;
}

function buildEvidence(input: {
  translation: AiContextTranslationInput;
  id: string;
  kind: RagEvidenceKind;
  trustLevel: RagTrustLevel;
  sourceLabel: string;
  englishText: string;
  referenceText: string;
  vietnameseText?: string | null;
  pack?: string | null;
  locale?: string | null;
  instanceId?: string | null;
  translationId?: number | null;
  memoryId?: number | null;
  sourceId?: string | null;
  distance?: number | null;
  index: number;
}): RagEvidenceItem {
  const vectorSimilarity = input.distance === null || input.distance === undefined ? null : toSimilarityScore(input.distance);
  const lexical = lexicalOverlap(input.translation.englishText, input.englishText || input.referenceText);
  const scope = packScopeScore(input.translation, input.pack);
  const exact = exactSourceScore(input.translation, input);
  const syntax = protectedSyntaxScore(input.translation.englishText, input.vietnameseText ?? input.referenceText);
  const recency = recencyScore(input.index);
  const fusionScore = calculateFusionScore({
    kind: input.kind,
    trustLevel: input.trustLevel,
    vectorSimilarity,
    lexicalOverlap: lexical,
    packScopeScore: scope,
    exactSourceScore: exact,
    protectedSyntaxScore: syntax,
    recencyScore: recency,
  });

  return {
    id: input.id,
    kind: input.kind,
    trustLevel: input.trustLevel,
    sourceLabel: input.sourceLabel,
    englishText: input.englishText,
    vietnameseText: input.vietnameseText ?? null,
    referenceText: input.referenceText,
    pack: input.pack ?? null,
    locale: input.locale ?? null,
    instanceId: input.instanceId ?? null,
    translationId: input.translationId ?? null,
    memoryId: input.memoryId ?? null,
    sourceId: input.sourceId ?? null,
    distance: input.distance ?? null,
    vectorSimilarity,
    lexicalOverlap: lexical,
    packScopeScore: scope,
    exactSourceScore: exact,
    protectedSyntaxScore: syntax,
    provenanceScore: provenanceScore(input.kind, input.trustLevel),
    recencyScore: recency,
    fusionScore,
    selected: false,
    rationale: [
      `trust:${input.trustLevel}`,
      vectorSimilarity === null ? null : `similarity:${vectorSimilarity.toFixed(2)}`,
      `lexical:${lexical.toFixed(2)}`,
      `scope:${scope.toFixed(2)}`,
      exact > 0 ? `exact:${exact.toFixed(2)}` : null,
    ].filter(Boolean).join(' | '),
  };
}

export function isOperationalRagWarning(warning: string): boolean {
  return (
    warning === 'llm_rerank_fallback' ||
    warning.startsWith('source_circuit_open:') ||
    warning.startsWith('source_timeout:') ||
    warning.startsWith('source_failed:')
  );
}

export function splitRagWarnings(warnings: string[]): {
  qualityWarnings: string[];
  operationalWarnings: string[];
};
export function splitRagWarnings(warnings: string[], options: {
  selectedEvidence?: RagEvidenceItem[];
  sourceDiagnostics?: RagSourceDiagnostic[];
}): {
  qualityWarnings: string[];
  operationalWarnings: string[];
};
export function splitRagWarnings(warnings: string[], options: {
  selectedEvidence?: RagEvidenceItem[];
  sourceDiagnostics?: RagSourceDiagnostic[];
} = {}): {
  qualityWarnings: string[];
  operationalWarnings: string[];
} {
  const qualityWarnings: string[] = [];
  const operationalWarnings: string[] = [];
  const sourceDiagnosticByWarning = new Map(
    (options.sourceDiagnostics ?? [])
      .filter((source) => source.warning)
      .map((source) => [source.warning as string, source])
  );
  const hasApprovedReplacement = hasStrongApprovedEvidence(options.selectedEvidence ?? []);

  for (const warning of warnings) {
    const sourceDiagnostic = sourceDiagnosticByWarning.get(warning);
    if (
      sourceDiagnostic?.sourceTier === 'critical' &&
      !hasApprovedReplacement
    ) {
      qualityWarnings.push(warning);
    } else if (isOperationalRagWarning(warning)) {
      operationalWarnings.push(warning);
    } else {
      qualityWarnings.push(warning);
    }
  }

  return { qualityWarnings, operationalWarnings };
}

function getSourceTimeouts(
  baseTimeoutMs: number,
  budgetProfile?: RagRetrievalBudgetProfile
): {
  critical: number;
  optional: number;
  dictionaryVector: number;
  rerank: number;
} {
  const critical = asPositiveTimeout(
    budgetProfile?.criticalSourceTimeoutMs,
    Math.max(baseTimeoutMs, 10_000)
  );
  const optional = asPositiveTimeout(
    budgetProfile?.optionalSourceTimeoutMs,
    Math.min(Math.max(baseTimeoutMs, 6_000), 8_000)
  );

  return {
    critical,
    optional,
    dictionaryVector: asPositiveTimeout(budgetProfile?.dictionaryVectorTimeoutMs, optional),
    rerank: asPositiveTimeout(budgetProfile?.rerankTimeoutMs, RAG_RERANK_TIMEOUT_MS),
  };
}

function getTimedOutSources(sourceDiagnostics: RagSourceDiagnostic[]): RagTimedOutSource[] {
  return sourceDiagnostics
    .filter((source): source is RagSourceDiagnostic & { warning: string } =>
      Boolean(source.warning?.startsWith('source_timeout:'))
    )
    .map((source) => ({
      label: source.label,
      sourceTier: source.sourceTier,
      sourceTimeoutMs: source.sourceTimeoutMs,
      warning: source.warning,
    }));
}

function buildSourceCacheStats(sourceDiagnostics: RagSourceDiagnostic[]): Record<string, RagSourceCacheStat> {
  return Object.fromEntries(
    sourceDiagnostics.map((source) => [
      source.label,
      {
        cacheHit: source.cacheHit,
        latencyMs: source.latencyMs,
        sourceTier: source.sourceTier,
      },
    ])
  );
}

export function getRagContextCompleteness(input: {
  selectedEvidence: RagEvidenceItem[];
  qualityWarnings: string[];
  operationalWarnings: string[];
}): RagContextCompleteness {
  if (input.qualityWarnings.length > 0) {
    return 'degraded_review_required';
  }
  if (input.operationalWarnings.length > 0) {
    return 'degraded_safe';
  }
  if (input.selectedEvidence.length === 0) {
    return 'degraded_review_required';
  }
  return 'complete';
}

function dedupeAndSelect(evidence: RagEvidenceItem[], maxSelectedEvidence = MAX_SELECTED_EVIDENCE): RagEvidenceItem[] {
  const byKey = new Map<string, RagEvidenceItem>();
  for (const item of evidence) {
    const key = `${item.kind}:${normalizeText(item.vietnameseText ?? item.referenceText)}:${item.sourceId ?? item.translationId ?? item.memoryId ?? item.id}`;
    const current = byKey.get(key);
    if (!current || item.fusionScore > current.fusionScore) {
      byKey.set(key, item);
    }
  }

  const ranked = [...byKey.values()].sort((left, right) => {
    return right.fusionScore - left.fusionScore || left.id.localeCompare(right.id);
  });
  const selected: RagEvidenceItem[] = [];
  const counts = new Map<RagEvidenceKind, number>();
  const limits: Record<RagEvidenceKind, number> = {
    glossary: 8,
    approved_memory: 5,
    exact_reference: 4,
    dictionary: 6,
    candidate: 3,
  };
  const selectedIds = new Set<string>();

  const pinRequiredEvidence = (kind: RagEvidenceKind, limit = 1) => {
    for (const item of ranked) {
      if (selected.length >= maxSelectedEvidence) break;
      if (item.kind !== kind || selectedIds.has(item.id)) continue;
      const currentCount = counts.get(item.kind) ?? 0;
      if (currentCount >= Math.min(limits[item.kind], limit)) break;
      selected.push({ ...item, selected: true });
      selectedIds.add(item.id);
      counts.set(item.kind, currentCount + 1);
    }
  };

  pinRequiredEvidence('glossary');

  for (const item of ranked) {
    if (selectedIds.has(item.id)) continue;
    const currentCount = counts.get(item.kind) ?? 0;
    if (currentCount >= limits[item.kind]) continue;
    selected.push({ ...item, selected: true });
    selectedIds.add(item.id);
    counts.set(item.kind, currentCount + 1);
    if (selected.length >= maxSelectedEvidence) break;
  }

  return selected;
}

function shouldUseLlmRerank(
  selected: RagEvidenceItem[],
  warnings: string[],
  action?: string,
  contextProfile?: RagContextProfile
): { use: boolean; reason: string | null } {
  if (contextProfile === 'compact_label') {
    return { use: false, reason: 'Compact label profile skips cross-encoder rerank by default' };
  }
  if (selected.length <= 1) {
    return { use: false, reason: 'Too few candidates for cross-encoder reranking' };
  }
  const ranked = [...selected].sort((left, right) => right.fusionScore - left.fusionScore);
  const top = ranked[0];
  const runnerUp = ranked[1];
  const topGap = top && runnerUp ? top.fusionScore - runnerUp.fusionScore : Number.POSITIVE_INFINITY;
  const kinds = new Set(selected.map((item) => item.kind));
  const hasCompetingEvidenceKinds = kinds.size > 1;
  const lacksApprovedMemory = warnings.includes('no_approved_memory_evidence');

  if (action === 'rag_quality') {
    const hasQualityAmbiguity = warnings.some((warning) => !isOperationalRagWarning(warning));
    if (!hasQualityAmbiguity || topGap >= 0.04) {
      return { use: false, reason: 'Skipping rerank for RAG quality unless selected evidence is genuinely ambiguous' };
    }
  }

  if (selected.length >= 3 && topGap < 0.08) {
    return { use: true, reason: 'Reranking close evidence candidates for precision scoring' };
  }
  if (selected.length >= 3 && hasCompetingEvidenceKinds && topGap < 0.12) {
    return { use: true, reason: 'Reranking mixed evidence sources with close fusion scores' };
  }
  if (action === 'candidate_evaluation' && selected.length >= 4 && lacksApprovedMemory) {
    return { use: true, reason: 'Reranking reference-heavy evaluation evidence before scoring' };
  }

  return { use: false, reason: 'Fusion ranking is decisive enough to skip cross-encoder reranking' };
}

function asPositiveTimeout(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 1000 ? parsed : fallback;
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function withAbortableTimeout<T>(
  task: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  label = 'RAG operation'
): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | null = null;
  const timeout = new Promise<T>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`${label} timed out after ${timeoutMs}ms.`);
      controller.abort(error);
      reject(error);
    }, timeoutMs);
  });

  try {
    return await Promise.race([task(controller.signal), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function runRetrievalSource<T>(
  label: string,
  sourceTier: RagSourceTier,
  fallback: T,
  timeoutMs: number,
  task: (signal: AbortSignal) => Promise<T | { value: T; cacheHit: boolean }>
): Promise<{ value: T; diagnostic: RagSourceDiagnostic }> {
  const startedAt = Date.now();
  try {
    const taskResult = await withAbortableTimeout(task, timeoutMs, `RAG source ${label}`);
    const value = taskResult && typeof taskResult === 'object' && 'value' in taskResult && 'cacheHit' in taskResult
      ? (taskResult as { value: T; cacheHit: boolean }).value
      : taskResult as T;
    const cacheHit = Boolean(
      taskResult && typeof taskResult === 'object' && 'cacheHit' in taskResult && (taskResult as { cacheHit?: unknown }).cacheHit
    );
    recordRagCacheEvent(label, cacheHit);
    return {
      value,
      diagnostic: {
        label,
        sourceTier,
        sourceTimeoutMs: timeoutMs,
        warning: null,
        latencyMs: Date.now() - startedAt,
        cacheHit,
      },
    };
  } catch (error) {
    const message = getErrorMessage(error);
    const warningCode = message.includes('timed out')
      ? `source_timeout:${label}:${message}`
      : `source_failed:${label}:${message}`;
    console.warn(`[RAGRetrieval] ${label} source failed; using fallback.`, error);
    recordRagCacheEvent(label, false);
    return {
      value: fallback,
      diagnostic: {
        label,
        sourceTier,
        sourceTimeoutMs: timeoutMs,
        warning: warningCode,
        latencyMs: Date.now() - startedAt,
        cacheHit: false,
      },
    };
  }
}

function skippedOptionalSource<T>(
  label: RagOptionalCircuitSource,
  fallback: T,
  timeoutMs: number,
  sourceTier: RagSourceTier = 'optional'
): { value: T; diagnostic: RagSourceDiagnostic } {
  return {
    value: fallback,
    diagnostic: {
      label,
      sourceTier,
      sourceTimeoutMs: timeoutMs,
      warning: `source_circuit_open:${label}`,
      latencyMs: 0,
      cacheHit: false,
    },
  };
}

function skippedRedundantOptionalSource<T>(
  label: RagOptionalCircuitSource,
  fallback: T,
  timeoutMs: number
): { value: T; diagnostic: RagSourceDiagnostic } {
  return {
    value: fallback,
    diagnostic: {
      label,
      sourceTier: 'optional',
      sourceTimeoutMs: timeoutMs,
      warning: null,
      latencyMs: 0,
      cacheHit: false,
    },
  };
}

function hasExactApprovedMemorySourceMatch(
  translation: AiContextTranslationInput,
  matches: SemanticTranslationMatch[]
): boolean {
  const sourceText = normalizeText(translation.englishText);
  return matches.some((match) => normalizeText(match.englishText) === sourceText);
}

function hasExactDictionaryReferenceSourceMatch(
  translation: AiContextTranslationInput,
  matches: DictionaryReferenceMatch[]
): boolean {
  const sourceText = normalizeText(translation.englishText);
  return matches.some((match) =>
    (match.instanceId && match.instanceId === translation.instanceId) ||
    normalizeText(match.text) === sourceText
  );
}

async function rerankEvidenceWithCrossEncoder(input: {
  translation: AiContextTranslationInput;
  selected: RagEvidenceItem[];
  reason: string;
  timeoutMs: number;
}): Promise<{ selected: RagEvidenceItem[]; rerank: RagRerankResult }> {
  const startedAt = Date.now();
  try {
    // Build passage texts for each candidate
    const passages = input.selected.map((item) => {
      const refText = item.englishText || item.referenceText;
      const viText = item.vietnameseText ?? '';
      return `[${item.kind}] EN/REF: ${refText}${viText ? `\nVI: ${viText}` : ''}`;
    });

    const { scores, fallbackReason } = await rerankWithCrossEncoder({
      query: input.translation.englishText,
      passages,
      timeoutMs: input.timeoutMs,
    });
    recordRagCacheEvent('cross_encoder_rerank', false, false);

    // Pair scores with items and sort descending
    const scoredCandidates = input.selected.map((item, index) => ({
      item,
      score: scores[index] ?? 0.5,
    }));
    scoredCandidates.sort((a, b) => b.score - a.score);

    // Select top 8
    const selected = scoredCandidates.slice(0, 8).map((sc) => sc.item);

    return {
      selected,
      rerank: {
        requested: true,
        used: !fallbackReason,
        reason: fallbackReason ?? `${input.reason}: Cross-encoder batch scoring applied`,
        selectedIds: selected.map((item) => item.id),
        warning: null,
        latencyMs: Date.now() - startedAt,
      },
    };
  } catch (error) {
    console.warn('[RAGRetrieval] Cross-encoder rerank failed, using original order.', error);
    recordRagCacheEvent('cross_encoder_rerank', false, false);
    return {
      selected: input.selected,
      rerank: {
        requested: true,
        used: false,
        reason: input.reason,
        selectedIds: input.selected.map((item) => item.id),
        warning: error instanceof Error ? error.message : String(error),
        latencyMs: Date.now() - startedAt,
      },
    };
  }
}

function buildWarnings(input: {
  selected: RagEvidenceItem[];
  glossaryMatches: GlossaryPromptEntry[];
}): string[] {
  const warnings: string[] = [];
  if (input.glossaryMatches.length > 0 && !input.selected.some((item) => item.kind === 'glossary')) {
    warnings.push('locked_glossary_not_selected');
  }
  if (!input.selected.some((item) => item.kind === 'approved_memory')) {
    warnings.push('no_approved_memory_evidence');
  }
  if (input.selected.every((item) => item.kind === 'dictionary' || item.kind === 'exact_reference')) {
    warnings.push('reference_only_context');
  }
  if (input.selected.length === 0) {
    warnings.push('no_rag_evidence_selected');
  }
  return warnings;
}

export async function retrieveRagEvidence(
  translation: AiContextTranslationInput,
  options: {
    action?: string;
    persistTrace?: boolean;
    vectorTimeoutMs?: number;
    includeSelfMemory?: boolean;
    sourceCircuitBreaker?: RagSourceCircuitBreaker;
    budgetProfile?: RagRetrievalBudgetProfile;
  } = {}
): Promise<RagRetrievalResult> {
  const startedAt = Date.now();
  const defaultSourceTimeoutMs = asPositiveTimeout(env.RAG_SOURCE_TIMEOUT_MS, 8_000);
  const sourceTimeoutMs = asPositiveTimeout(options.vectorTimeoutMs, defaultSourceTimeoutMs);
  const sourceTimeouts = getSourceTimeouts(sourceTimeoutMs, options.budgetProfile);
  const profileInfo = getRagContextProfileInfo(translation.englishText);
  const profileSettings = getRagContextProfileSettings(profileInfo);
  const dictionaryLimit = profileSettings.dictionaryLimit;
  const selectedEvidenceLimit = profileSettings.selectedEvidenceLimit;
  const skippedOptionalSources: string[] = [];
  const sourceCircuitBreaker = options.sourceCircuitBreaker;
  const cacheScope = {
    projectId: translation.projectId ?? null,
    fileId: translation.fileId ?? null,
    sourceScopeKind: translation.sourceScopeKind ?? null,
    sourceScopeKey: translation.sourceScopeKey ?? null,
    dlcTag: translation.dlcTag ?? null,
    contextProfile: profileInfo.profile,
    action: options.action ?? 'context_pack',
  };

  const glossaryTask = (signal?: AbortSignal) => cached(
    glossaryCache,
    stableHash({
      source: 'glossary',
      ...cacheScope,
      // Not lowercased: case-sensitive glossary entries match differently on casing alone.
      englishText: translation.englishText.trim(),
    }),
    () => getGlossaryMatchesForText(translation.projectId ?? null, translation.englishText),
    signal
  );
  const approvedMemoryTask = (signal?: AbortSignal) => cached(
    approvedMemoryCache,
    stableHash({
      source: 'approved_memory',
      ...cacheScope,
      englishText: normalizeText(translation.englishText),
      includeSelfMemory: Boolean(options.includeSelfMemory),
      translationId: options.includeSelfMemory ? null : translation.id ?? null,
    }),
    () => getSemanticTranslationMatches(translation.englishText, {
      projectId: translation.projectId,
      projectKind: undefined,
      dlcTag: translation.dlcTag,
      sourceScopeKind: translation.sourceScopeKind ?? undefined,
      sourceScopeKey: translation.sourceScopeKey,
      limit: 8,
      excludeTranslationId: options.includeSelfMemory ? undefined : translation.id,
      preferredTranslationId: options.includeSelfMemory ? translation.id : undefined,
      timeoutMs: sourceTimeouts.critical,
      signal,
      exactOnly: profileInfo.profile === 'compact_label',
    }),
    signal
  );
  const exactReferenceTask = (signal?: AbortSignal) => cached(
    exactReferenceCache,
    stableHash({
      source: 'exact_reference',
      ...cacheScope,
      instanceId: translation.instanceId,
      pack: translation.dlcTag ?? translation.sourceScopeKey ?? null,
    }),
    () => getExactDictionaryReferences({
      instanceId: translation.instanceId,
      pack: translation.dlcTag ?? translation.sourceScopeKey,
      limit: 12,
    }),
    signal
  );
  const dictionaryTask = (signal?: AbortSignal) => cached(
    dictionaryReferenceCache,
    stableHash({
      source: 'dictionary_vector_lexical',
      ...cacheScope,
      englishText: normalizeText(translation.englishText),
      pack: translation.dlcTag ?? translation.sourceScopeKey ?? null,
      limit: dictionaryLimit,
      embeddingModel: env.OLLAMA_EMBED_MODEL,
    }),
    () => getDictionaryReferenceMatches({
      englishText: translation.englishText,
      pack: translation.dlcTag ?? translation.sourceScopeKey,
      limit: dictionaryLimit,
      timeoutMs: sourceTimeouts.dictionaryVector,
      signal,
    }),
    signal
  );

  const approvedMemorySourcePromise = sourceCircuitBreaker?.shouldSkip('approved_memory')
    ? Promise.resolve(
        skippedOptionalSource(
          'approved_memory',
          [] as SemanticTranslationMatch[],
          sourceTimeouts.critical,
          'critical'
        )
      )
    : runRetrievalSource(
        'approved_memory',
        'critical',
        [] as SemanticTranslationMatch[],
        sourceTimeouts.critical,
        approvedMemoryTask
      );
  if (sourceCircuitBreaker?.shouldSkip('approved_memory')) {
    skippedOptionalSources.push('approved_memory');
  }

  const deferDictionaryVector = profileInfo.profile === 'compact_label' || options.includeSelfMemory === true;
  const dictionarySourcePromise = !deferDictionaryVector
    ? sourceCircuitBreaker?.shouldSkip('dictionary_vector_lexical')
      ? Promise.resolve(
          skippedOptionalSource(
            'dictionary_vector_lexical',
            [] as DictionaryReferenceMatch[],
            sourceTimeouts.dictionaryVector
          )
        )
      : runRetrievalSource(
          'dictionary_vector_lexical',
          'optional',
          [] as DictionaryReferenceMatch[],
          sourceTimeouts.dictionaryVector,
          dictionaryTask
        )
    : null;
  if (sourceCircuitBreaker?.shouldSkip('dictionary_vector_lexical')) {
    skippedOptionalSources.push('dictionary_vector_lexical');
  }

  const [
    glossaryResult,
    approvedMemoryResult,
    exactDictionaryResult,
    deferredVectorDictionaryResult,
  ] = await Promise.all([
    runRetrievalSource('glossary', 'critical', [] as GlossaryPromptEntry[], sourceTimeouts.critical, glossaryTask),
    approvedMemorySourcePromise,
    runRetrievalSource('exact_reference', 'critical', [] as DictionaryReferenceMatch[], sourceTimeouts.critical, exactReferenceTask),
    dictionarySourcePromise ?? Promise.resolve(null),
  ]);
  sourceCircuitBreaker?.recordWarning('approved_memory', approvedMemoryResult.diagnostic.warning);
  const glossaryMatches = glossaryResult.value;
  const approvedMemoryMatches = approvedMemoryResult.value;
  const exactDictionaryReferences = exactDictionaryResult.value;
  const vectorDictionaryResult = deferredVectorDictionaryResult ?? (
    sourceCircuitBreaker?.shouldSkip('dictionary_vector_lexical')
      ? skippedOptionalSource(
          'dictionary_vector_lexical',
          [] as DictionaryReferenceMatch[],
          sourceTimeouts.dictionaryVector
        )
      : hasExactApprovedMemorySourceMatch(translation, approvedMemoryMatches)
        ? skippedRedundantOptionalSource(
            'dictionary_vector_lexical',
            [] as DictionaryReferenceMatch[],
            sourceTimeouts.dictionaryVector
          )
        : hasExactDictionaryReferenceSourceMatch(translation, exactDictionaryReferences)
          ? skippedRedundantOptionalSource(
              'dictionary_vector_lexical',
              [] as DictionaryReferenceMatch[],
              sourceTimeouts.dictionaryVector
            )
        : await runRetrievalSource(
            'dictionary_vector_lexical',
            'optional',
            [] as DictionaryReferenceMatch[],
            sourceTimeouts.dictionaryVector,
            dictionaryTask
          )
  );
  sourceCircuitBreaker?.recordWarning('dictionary_vector_lexical', vectorDictionaryResult.diagnostic.warning);
  const vectorDictionaryReferences = vectorDictionaryResult.value;
  const sourceWarnings = [
    glossaryResult.diagnostic.warning,
    approvedMemoryResult.diagnostic.warning,
    exactDictionaryResult.diagnostic.warning,
    vectorDictionaryResult.diagnostic.warning,
  ].filter((warning): warning is string => Boolean(warning));
  const sourceDiagnostics = [
    glossaryResult.diagnostic,
    approvedMemoryResult.diagnostic,
    exactDictionaryResult.diagnostic,
    vectorDictionaryResult.diagnostic,
  ];

  const candidateTexts = [
    ...(translation.candidates ?? []),
    translation.vietnameseText ?? '',
    translation.aiSuggestion ?? '',
  ].map((text) => text.trim()).filter(Boolean);

  const evidence: RagEvidenceItem[] = [
    ...glossaryMatches.map((entry, index) => buildEvidence({
      translation,
      id: `glossary:${entry.id}`,
      kind: 'glossary',
      trustLevel: 'critical',
      sourceLabel: 'Locked glossary',
      englishText: entry.englishTerm,
      referenceText: `${entry.englishTerm} => ${entry.vietnameseTerm}${formatAcceptedVariants(entry.acceptVariants)}${entry.rulesContext ? ` | ${entry.rulesContext}` : ''}`,
      vietnameseText: entry.vietnameseTerm,
      index,
    })),
    ...approvedMemoryMatches.map((match, index) => buildEvidence({
      translation,
      id: `approved:${match.memoryId ?? match.translationId}`,
      kind: 'approved_memory',
      trustLevel: 'high',
      sourceLabel: 'Approved semantic memory',
      englishText: match.englishText,
      vietnameseText: match.vietnameseText,
      referenceText: match.vietnameseText,
      pack: match.dlcTag,
      instanceId: match.instanceId,
      translationId: match.translationId,
      memoryId: match.memoryId,
      distance: match.distance,
      index,
    })),
    ...exactDictionaryReferences.map((match, index) => buildEvidence({
      translation,
      id: `exact:${match.sourceId}`,
      kind: 'exact_reference',
      trustLevel: 'reference',
      sourceLabel: 'Same-instance reference',
      englishText: match.text,
      referenceText: match.text,
      pack: match.pack,
      locale: match.locale,
      instanceId: match.instanceId,
      sourceId: match.sourceId,
      distance: match.distance,
      index,
    })),
    ...vectorDictionaryReferences.map((match, index) => buildEvidence({
      translation,
      id: `dictionary:${match.sourceId}`,
      kind: 'dictionary',
      trustLevel: 'reference',
      sourceLabel: match.matchType === 'lexical' ? 'Dictionary lexical' : 'Dictionary vector',
      englishText: match.text,
      referenceText: match.text,
      pack: match.pack,
      locale: match.locale,
      instanceId: match.instanceId,
      sourceId: match.sourceId,
      distance: match.distance,
      index,
    })),
    ...candidateTexts.map((candidate, index) => buildEvidence({
      translation,
      id: `candidate:${index + 1}`,
      kind: 'candidate',
      trustLevel: 'candidate',
      sourceLabel: 'Candidate/history memory',
      englishText: translation.englishText,
      vietnameseText: candidate,
      referenceText: candidate,
      pack: translation.dlcTag ?? translation.sourceScopeKey,
      instanceId: translation.instanceId,
      index,
    })),
  ];

  let selectedEvidence = dedupeAndSelect(evidence, selectedEvidenceLimit);
  let evidenceWarnings = [
    ...buildWarnings({ selected: selectedEvidence, glossaryMatches }),
    ...sourceWarnings,
  ];
  const rerankDecision = shouldUseLlmRerank(
    selectedEvidence,
    evidenceWarnings,
    options.action,
    profileInfo.profile
  );
  let rerank: RagRerankResult = {
    requested: rerankDecision.use,
    used: false,
    reason: rerankDecision.reason,
    selectedIds: selectedEvidence.map((item) => item.id),
    warning: null,
    latencyMs: 0,
  };

  if (
    rerankDecision.use &&
    selectedEvidence.length > 1 &&
    sourceCircuitBreaker?.shouldSkip('cross_encoder_rerank')
  ) {
    skippedOptionalSources.push('cross_encoder_rerank');
    rerank = {
      requested: true,
      used: false,
      reason: rerankDecision.reason,
      selectedIds: selectedEvidence.map((item) => item.id),
      warning: 'source_circuit_open:cross_encoder_rerank',
      latencyMs: 0,
    };
    evidenceWarnings.push('source_circuit_open:cross_encoder_rerank');
  } else if (rerankDecision.use && selectedEvidence.length > 1) {
    const reranked = await rerankEvidenceWithCrossEncoder({
      translation,
      selected: selectedEvidence,
      reason: rerankDecision.reason ?? 'hybrid rerank requested',
      timeoutMs: sourceTimeouts.rerank,
    });
    selectedEvidence = reranked.selected.map((item) => ({ ...item, selected: true }));
    rerank = reranked.rerank;
    evidenceWarnings = [
      ...buildWarnings({ selected: selectedEvidence, glossaryMatches }),
      ...sourceWarnings,
    ];
    if (rerank.warning) evidenceWarnings.push('llm_rerank_fallback');
  }
  sourceCircuitBreaker?.recordWarning('cross_encoder_rerank', rerank.warning);

  const warningSplit = splitRagWarnings(evidenceWarnings, {
    selectedEvidence,
    sourceDiagnostics,
  });
  const timedOutSources = getTimedOutSources(sourceDiagnostics);
  const contextCompleteness = getRagContextCompleteness({
    selectedEvidence,
    qualityWarnings: warningSplit.qualityWarnings,
    operationalWarnings: warningSplit.operationalWarnings,
  });
  const latencyMs = Date.now() - startedAt;
  const latencyBreakdown: RagLatencyBreakdown = {
    glossaryMs: glossaryResult.diagnostic.latencyMs,
    approvedMemoryMs: approvedMemoryResult.diagnostic.latencyMs,
    exactReferenceMs: exactDictionaryResult.diagnostic.latencyMs,
    dictionaryVectorMs: vectorDictionaryResult.diagnostic.latencyMs,
    rerankMs: rerank.latencyMs,
    totalMs: latencyMs,
  };
  const cacheHits = sourceDiagnostics
    .filter((source) => source.cacheHit)
    .map((source) => source.label);
  const sourceCacheStats = buildSourceCacheStats(sourceDiagnostics);
  const retrievalPlan: RagRetrievalPlan = {
    contextProfile: profileInfo.profile,
    reason: profileInfo.reason,
    dictionaryLimit,
    selectedEvidenceLimit,
    skippedOptionalSources,
    routingReasons: profileSettings.routingReasons,
    budgetProfile: options.budgetProfile
      ? {
          label: options.budgetProfile.label ?? null,
          criticalSourceTimeoutMs: sourceTimeouts.critical,
          optionalSourceTimeoutMs: sourceTimeouts.optional,
          dictionaryVectorTimeoutMs: sourceTimeouts.dictionaryVector,
          rerankTimeoutMs: sourceTimeouts.rerank,
        }
      : undefined,
  };
  const result: RagRetrievalResult = {
    retrievalVersion: RAG_RETRIEVAL_VERSION,
    queryHash: stableHash({
      englishText: translation.englishText,
      instanceId: translation.instanceId,
      projectId: translation.projectId,
      dlcTag: translation.dlcTag,
      sourceScopeKind: translation.sourceScopeKind,
      sourceScopeKey: translation.sourceScopeKey,
    }),
    modelName: env.OLLAMA_CHAT_MODEL,
    embeddingModel: env.OLLAMA_EMBED_MODEL,
    latencyMs,
    evidence: evidence.map((item) => ({
      ...item,
      selected: selectedEvidence.some((selected) => selected.id === item.id),
    })),
    selectedEvidence,
    evidenceWarnings,
    qualityWarnings: warningSplit.qualityWarnings,
    operationalWarnings: warningSplit.operationalWarnings,
    timedOutSources,
    contextCompleteness,
    contextProfile: profileInfo.profile,
    retrievalPlan,
    latencyBreakdown,
    skippedOptionalSources,
    cacheHits,
    sourceCacheStats,
    rerank,
    glossaryMatches,
    approvedMemoryMatches: approvedMemoryMatches.filter((match) =>
      selectedEvidence.some((item) => item.kind === 'approved_memory' && item.translationId === match.translationId)
    ),
    exactDictionaryReferences: exactDictionaryReferences.filter((match) =>
      selectedEvidence.some((item) => item.kind === 'exact_reference' && item.sourceId === match.sourceId)
    ),
    vectorDictionaryReferences: vectorDictionaryReferences.filter((match) =>
      selectedEvidence.some((item) => item.kind === 'dictionary' && item.sourceId === match.sourceId)
    ),
  };

  if (options.persistTrace) {
    await recordRagRetrievalTrace({
      action: options.action ?? 'context_pack',
      translationId: translation.id ?? null,
      result,
    }).catch((error) => {
      console.warn('[RAGRetrieval] Failed to persist retrieval trace.', error);
    });
  }

  return result;
}

export async function recordRagRetrievalTrace(input: {
  action: string;
  translationId?: number | null;
  result: RagRetrievalResult;
}): Promise<void> {
  await db.insert(ragRetrievalTraces).values({
    action: input.action,
    translationId: input.translationId ?? null,
    retrievalVersion: input.result.retrievalVersion,
    modelName: input.result.modelName,
    embeddingModel: input.result.embeddingModel,
    queryHash: input.result.queryHash,
    selectedEvidence: input.result.selectedEvidence.map(serializeEvidenceForTrace),
    rerankResult: {
      ...input.result.rerank,
      contextCompleteness: input.result.contextCompleteness,
      qualityWarnings: input.result.qualityWarnings,
      operationalWarnings: input.result.operationalWarnings,
      timedOutSources: input.result.timedOutSources,
      contextProfile: input.result.contextProfile,
      retrievalPlan: input.result.retrievalPlan,
      latencyBreakdown: input.result.latencyBreakdown,
      skippedOptionalSources: input.result.skippedOptionalSources,
      cacheHits: input.result.cacheHits,
      sourceCacheStats: input.result.sourceCacheStats,
    },
    latencyMs: input.result.latencyMs,
    warnings: input.result.evidenceWarnings,
  });
}

function serializeEvidenceForTrace(item: RagEvidenceItem): Record<string, unknown> {
  return {
    id: item.id,
    kind: item.kind,
    trustLevel: item.trustLevel,
    fusionScore: item.fusionScore,
    sourceLabel: item.sourceLabel,
    translationId: item.translationId,
    memoryId: item.memoryId,
    sourceId: item.sourceId,
    distance: item.distance,
    vectorSimilarity: item.vectorSimilarity,
    lexicalOverlap: item.lexicalOverlap,
    packScopeScore: item.packScopeScore,
    exactSourceScore: item.exactSourceScore,
    protectedSyntaxScore: item.protectedSyntaxScore,
    rationale: item.rationale,
    sourceTier: item.trustLevel === 'critical' || item.kind === 'approved_memory' ? 'critical' : 'optional',
    preview: textPreview(item.vietnameseText ?? item.referenceText),
  };
}

export function hasStrongApprovedEvidence(evidence: RagEvidenceItem[]): boolean {
  return evidence.some((item) => {
    if (item.kind !== 'approved_memory') return false;
    if (item.distance !== null && item.distance !== undefined && item.distance <= 0.08) return true;
    return item.fusionScore >= 0.78 && item.lexicalOverlap >= 0.55;
  });
}

export function getRagTrustLevel(evidence: RagEvidenceItem[]): RagTrustLevel {
  if (evidence.some((item) => item.trustLevel === 'critical')) return 'critical';
  if (hasStrongApprovedEvidence(evidence)) return 'high';
  if (evidence.some((item) => item.kind === 'approved_memory')) return 'medium';
  if (evidence.some((item) => item.kind === 'dictionary' || item.kind === 'exact_reference')) return 'reference';
  return 'candidate';
}

export function buildRagEvidenceSummary(evidence: RagEvidenceItem[]): string {
  if (evidence.length === 0) return 'No RAG evidence selected.';
  const counts = evidence.reduce<Record<string, number>>((acc, item) => {
    acc[item.kind] = (acc[item.kind] ?? 0) + 1;
    return acc;
  }, {});
  return Object.entries(counts)
    .map(([kind, count]) => `${kind}:${count}`)
    .join(' | ');
}

function matchesExpectedEvidence(expectedVietnameseText: string, evidence: RagEvidenceItem[]): boolean {
  const expected = normalizeText(expectedVietnameseText);
  if (!expected) return false;
  return evidence.some((item) => normalizeText(item.vietnameseText ?? item.referenceText) === expected);
}

type EvaluationSeedRow = {
  translationId: number;
  projectId: string | null;
  instanceId: string;
  sourceId: string | null;
  expectedMemoryId: number | null;
  englishText: string;
  expectedVietnameseText: string;
  dlcTag: string | null;
  sourceScopeKind: 'pack' | 'mod_file';
  sourceScopeKey: string;
};

async function loadSeedRows(
  caseType: string,
  limit: number,
  existingTranslationIds: Set<number>
): Promise<Array<EvaluationSeedRow & { caseType: string; expectedEvidenceTier: string; notes: string }>> {
  if (limit <= 0) return [];

  const protectedSyntaxPredicate = sql`
    ${translations.englishText} ~ '(<[^>]+>|\\{[^}]+\\}|%[A-Za-z0-9_]+|0x[0-9A-Fa-f]+)'
  `;
  const baseSelect = {
    translationId: translations.id,
    projectId: translations.projectId,
    instanceId: translations.instanceId,
    sourceId: translations.sourceId,
    expectedMemoryId: semanticTranslationMemory.id,
    englishText: translations.englishText,
    expectedVietnameseText: translations.vietnameseText,
    dlcTag: translations.dlcTag,
    sourceScopeKind: translations.sourceScopeKind,
    sourceScopeKey: translations.sourceScopeKey,
  };
  const baseWhere = eq(translations.status, 'approved');
  let rows: EvaluationSeedRow[] = [];

  if (caseType === 'glossary_heavy') {
    rows = await db
      .select(baseSelect)
      .from(translations)
      .leftJoin(semanticTranslationMemory, eq(semanticTranslationMemory.translationId, translations.id))
      .innerJoin(glossary, and(
        eq(glossary.projectId, translations.projectId),
        eq(glossary.isLocked, true),
        eq(glossary.ambiguous, false),
        eq(glossary.status, 'accepted'),
        sql`${translations.englishText} ilike '%' || ${glossary.englishTerm} || '%'`
      ))
      .where(baseWhere)
      .orderBy(desc(translations.updatedAt), desc(translations.id))
      .limit(limit * 3);
  } else {
    const where =
      caseType === 'token_tag_heavy'
        ? and(baseWhere, protectedSyntaxPredicate)
        : caseType === 'dictionary_only_negative' || caseType === 'exact_same_instance'
          ? and(baseWhere, isNotNull(translations.sourceId))
          : baseWhere;
    rows = await db
      .select(baseSelect)
      .from(translations)
      .leftJoin(semanticTranslationMemory, eq(semanticTranslationMemory.translationId, translations.id))
      .where(where)
      .orderBy(desc(translations.updatedAt), desc(translations.id))
      .limit(limit * 3);
  }

  const tierByCaseType: Record<string, string> = {
    exact_same_instance: 'exact_reference',
    approved_memory_strong: 'approved_memory',
    glossary_heavy: 'glossary',
    token_tag_heavy: 'approved_memory',
    dictionary_only_negative: 'dictionary_reference',
    cross_pack_reference_only: 'cross_pack_reference',
  };

  const notesByCaseType: Record<string, string> = {
    exact_same_instance: 'Seeded to verify same-instance exact/reference evidence stays available.',
    approved_memory_strong: 'Seeded to verify approved semantic memory is selected for strong translation reuse.',
    glossary_heavy: 'Seeded to verify locked glossary terms influence selected evidence.',
    token_tag_heavy: 'Seeded to verify Sims tags/tokens are preserved by retrieval evidence.',
    dictionary_only_negative: 'Seeded as reference-only context; this must not justify auto-approve alone.',
    cross_pack_reference_only: 'Seeded as broader reference context; this must not justify auto-approve alone.',
  };

  const selected: Array<EvaluationSeedRow & { caseType: string; expectedEvidenceTier: string; notes: string }> = [];
  for (const row of rows) {
    if (existingTranslationIds.has(row.translationId)) continue;
    existingTranslationIds.add(row.translationId);
    selected.push({
      ...row,
      caseType,
      expectedEvidenceTier: tierByCaseType[caseType] ?? 'approved_memory',
      notes: notesByCaseType[caseType] ?? 'Seeded from approved translations for bounded RAG quality checks.',
    });
    if (selected.length >= limit) break;
  }
  return selected;
}

async function seedRagEvaluationCases(limit: number): Promise<number> {
  const existing = await db.select({
    total: sql<number>`count(*)::int`,
  }).from(ragEvaluationCases);
  const existingCount = Number(existing[0]?.total ?? 0);
  if (existingCount >= limit) return 0;

  const existingRows = await db
    .select({ translationId: ragEvaluationCases.translationId })
    .from(ragEvaluationCases);
  const existingTranslationIds = new Set(
    existingRows
      .map((row) => row.translationId)
      .filter((id): id is number => typeof id === 'number')
  );

  const caseTypes = [
    'exact_same_instance',
    'approved_memory_strong',
    'glossary_heavy',
    'token_tag_heavy',
    'dictionary_only_negative',
    'cross_pack_reference_only',
  ];
  const perTypeLimit = Math.max(1, Math.ceil((limit - existingCount) / caseTypes.length));
  const rows: Awaited<ReturnType<typeof loadSeedRows>> = [];
  for (const caseType of caseTypes) {
    rows.push(...await loadSeedRows(caseType, perTypeLimit, existingTranslationIds));
    if (rows.length + existingCount >= limit) break;
  }

  if (rows.length === 0) return 0;
  await db.insert(ragEvaluationCases).values(rows.map((row) => ({
    translationId: row.translationId,
    projectId: row.projectId,
    instanceId: row.instanceId,
    sourceId: row.sourceId,
    expectedTranslationId: row.translationId,
    expectedMemoryId: row.expectedMemoryId,
    expectedEvidenceTier: row.expectedEvidenceTier,
    caseType: row.caseType,
    englishText: row.englishText,
    expectedVietnameseText: row.expectedVietnameseText,
    dlcTag: row.dlcTag,
    sourceScopeKind: row.sourceScopeKind,
    sourceScopeKey: row.sourceScopeKey,
    notes: row.notes,
  })));
  return rows.length;
}

function percentile(values: number[], percentileValue: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((percentileValue / 100) * sorted.length) - 1));
  return sorted[index] ?? 0;
}

function serializeLatestRun(run: typeof ragEvaluationRuns.$inferSelect | null | undefined): RagQualityReport['latestRun'] {
  if (!run) return null;
  return {
    id: run.id,
    createdAt: run.createdAt.toISOString(),
    retrievalVersion: run.retrievalVersion,
    evaluatedCases: run.evaluatedCases,
    metrics: run.metrics,
  };
}

async function getLatestRagEvaluationRun(): Promise<RagQualityReport['latestRun']> {
  const [latestRun] = await db
    .select()
    .from(ragEvaluationRuns)
    .where(eq(ragEvaluationRuns.retrievalVersion, RAG_RETRIEVAL_VERSION))
    .orderBy(desc(ragEvaluationRuns.createdAt), desc(ragEvaluationRuns.id))
    .limit(1);
  return serializeLatestRun(latestRun);
}

export async function runRagQualityEvaluation(input: {
  limit?: number;
  persist?: boolean;
  seedCases?: boolean;
} = {}): Promise<RagQualityReport> {
  const requestedLimit = Math.min(Math.max(input.limit ?? 50, 1), 200);
  const seededCases = input.seedCases === false ? 0 : await seedRagEvaluationCases(requestedLimit);
  const cases = await db
    .select()
    .from(ragEvaluationCases)
    .orderBy(desc(ragEvaluationCases.updatedAt), desc(ragEvaluationCases.id))
    .limit(requestedLimit);

  const samples: RagQualityReport['samples'] = [];
  let hitCount = 0;
  let approvedEvidenceCount = 0;
  let selectedEvidenceTotal = 0;
  let rerankRequestedCount = 0;
  let rerankUsedCount = 0;
  let rerankFallbackCount = 0;
  let warningCount = 0;
  let qualityWarningCount = 0;
  let operationalWarningCount = 0;
  let referenceOnlyContextCount = 0;
  let referenceOnlyBlockedCount = 0;
  const latencies: number[] = [];
  const sourceLatencies: Record<string, number[]> = {
    glossaryMs: [],
    approvedMemoryMs: [],
    exactReferenceMs: [],
    dictionaryVectorMs: [],
    gameKnowledgeMs: [],
    rerankMs: [],
    ragTotalMs: [],
  };
  let cacheHitCount = 0;
  let cacheSampleCount = 0;
  let persistedTraces = 0;

  for (const item of cases) {
    const result = await retrieveRagEvidence({
      id: item.translationId ?? undefined,
      instanceId: item.instanceId ?? `rag-eval-case-${item.id}`,
      projectId: item.projectId,
      sourceScopeKind: item.sourceScopeKind,
      sourceScopeKey: item.sourceScopeKey,
      dlcTag: item.dlcTag,
      englishText: item.englishText,
      vietnameseText: null,
      candidates: [],
    }, {
      action: 'rag_quality',
      persistTrace: Boolean(input.persist),
      includeSelfMemory: true,
    });
    if (input.persist) persistedTraces += 1;

    const hit = matchesExpectedEvidence(item.expectedVietnameseText, result.selectedEvidence);
    if (hit) hitCount += 1;
    if (result.selectedEvidence.some((evidence) => evidence.kind === 'approved_memory')) approvedEvidenceCount += 1;
    if (result.rerank.requested) rerankRequestedCount += 1;
    if (result.rerank.used) rerankUsedCount += 1;
    if (result.evidenceWarnings.includes('llm_rerank_fallback')) rerankFallbackCount += 1;
    if (result.evidenceWarnings.length > 0) warningCount += 1;
    if (result.qualityWarnings.length > 0) qualityWarningCount += 1;
    if (result.operationalWarnings.length > 0) operationalWarningCount += 1;
    if (
      result.selectedEvidence.length > 0 &&
      result.selectedEvidence.every((evidence) => evidence.kind === 'dictionary' || evidence.kind === 'exact_reference')
    ) {
      referenceOnlyContextCount += 1;
      if (result.evidenceWarnings.includes('reference_only_context')) referenceOnlyBlockedCount += 1;
    }
    selectedEvidenceTotal += result.selectedEvidence.length;
    latencies.push(result.latencyMs);
    sourceLatencies.glossaryMs.push(result.latencyBreakdown.glossaryMs);
    sourceLatencies.approvedMemoryMs.push(result.latencyBreakdown.approvedMemoryMs);
    sourceLatencies.exactReferenceMs.push(result.latencyBreakdown.exactReferenceMs);
    sourceLatencies.dictionaryVectorMs.push(result.latencyBreakdown.dictionaryVectorMs);
    sourceLatencies.gameKnowledgeMs.push(result.latencyBreakdown.gameKnowledgeMs ?? 0);
    sourceLatencies.rerankMs.push(result.latencyBreakdown.rerankMs);
    sourceLatencies.ragTotalMs.push(result.latencyBreakdown.totalMs);
    const sourceCacheSampleCount = Object.keys(result.sourceCacheStats).length;
    cacheHitCount += Object.values(result.sourceCacheStats).filter((stat) => stat.cacheHit).length;
    cacheSampleCount += sourceCacheSampleCount;

    if (samples.length < 20) {
      samples.push({
        caseId: item.id,
        translationId: item.translationId,
        caseType: item.caseType,
        expectedEvidenceTier: item.expectedEvidenceTier,
        hit,
        selectedKinds: result.selectedEvidence.map((evidence) => evidence.kind),
        warnings: result.evidenceWarnings,
        expectedPreview: textPreview(item.expectedVietnameseText),
        bestEvidencePreview: textPreview(result.selectedEvidence[0]?.vietnameseText ?? result.selectedEvidence[0]?.referenceText),
      });
    }
  }

  const evaluatedCases = cases.length;
  const divisor = Math.max(1, evaluatedCases);
  const report: RagQualityReport = {
    retrievalVersion: RAG_RETRIEVAL_VERSION,
    checkedAt: new Date().toISOString(),
    requestedLimit,
    evaluatedCases,
    seededCases,
    persistedTraces,
    metrics: {
      recallAtSelected: hitCount / divisor,
      approvedEvidenceCoverage: approvedEvidenceCount / divisor,
      dictionaryOnlyAutoApproveBlockRate: referenceOnlyContextCount > 0
        ? referenceOnlyBlockedCount / referenceOnlyContextCount
        : 0,
      averageSelectedEvidence: selectedEvidenceTotal / divisor,
      rerankRequestedRate: rerankRequestedCount / divisor,
      rerankUsageRate: rerankUsedCount / divisor,
      rerankFallbackRate: rerankFallbackCount / divisor,
      qualityWarningRate: qualityWarningCount / divisor,
      operationalWarningRate: operationalWarningCount / divisor,
      warningRate: warningCount / divisor,
      latencyP50Ms: percentile(latencies, 50),
      latencyP95Ms: percentile(latencies, 95),
      sourceLatencyP50Ms: Object.fromEntries(
        Object.entries(sourceLatencies).map(([key, values]) => [key, percentile(values, 50)])
      ),
      sourceLatencyP95Ms: Object.fromEntries(
        Object.entries(sourceLatencies).map(([key, values]) => [key, percentile(values, 95)])
      ),
      cacheHitRate: cacheSampleCount > 0 ? cacheHitCount / cacheSampleCount : 0,
    },
    samples,
    latestRun: await getLatestRagEvaluationRun(),
  };

  if (input.persist) {
    const [run] = await db.insert(ragEvaluationRuns).values({
      retrievalVersion: report.retrievalVersion,
      modelName: env.OLLAMA_CHAT_MODEL,
      embeddingModel: env.OLLAMA_EMBED_MODEL,
      requestedLimit: report.requestedLimit,
      evaluatedCases: report.evaluatedCases,
      seededCases: report.seededCases,
      persistedTraces: report.persistedTraces,
      metrics: report.metrics,
      samples: report.samples,
      warnings: report.samples.flatMap((sample) => sample.warnings).slice(0, 100),
    }).returning();
    report.latestRun = serializeLatestRun(run);
  }

  return report;
}

export async function getRagQualityReport(limit = 50): Promise<RagQualityReport> {
  return runRagQualityEvaluation({ limit, persist: false, seedCases: false });
}

export async function pruneRagRetrievalTraces(input: {
  olderThanDays?: number;
} = {}): Promise<{
  retentionDays: number;
  cutoff: string;
  deletedTraces: number;
}> {
  const retentionDays = Math.min(
    Math.max(
      Number.isFinite(Number(input.olderThanDays)) ? Number(input.olderThanDays) : env.RAG_TRACE_RETENTION_DAYS,
      1
    ),
    365
  );
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
  const deleted = await db
    .delete(ragRetrievalTraces)
    .where(lt(ragRetrievalTraces.createdAt, cutoff))
    .returning({ id: ragRetrievalTraces.id });

  return {
    retentionDays,
    cutoff: cutoff.toISOString(),
    deletedTraces: deleted.length,
  };
}
