// Translation lifecycle status
export const TRANSLATION_STATUSES = [
  'pending',
  'ai_translated',
  'human_edited',
  'approved',
  'rejected',
  'needs_review',
] as const;

export type TranslationStatus = (typeof TRANSLATION_STATUSES)[number];

// Evaluation job lifecycle
export const JOB_STATUSES = [
  'queued',
  'processing',
  'completed',
  'failed',
] as const;

export type JobStatus = (typeof JOB_STATUSES)[number];

// Structured output from evaluator
export interface EvaluationResult {
  selectedOption: string | null;
  confidenceScore: number;
  reason: string;
  fallbackGenerated: boolean;
}

export type EvaluationRiskFlag =
  | 'format_mismatch'
  | 'empty_translation'
  | 'source_copy'
  | 'english_dominant'
  | 'mixed_language'
  | 'literal_mistranslation'
  | 'grounding_hallucination'
  | 'mqm_critical'
  | 'close_tie';

export type EvaluationLanguageStatus = 'vietnamese' | 'mixed' | 'english' | 'source_copy' | 'unknown';
export type EvaluationFormatStatus = 'pass' | 'mismatch';
export type EvaluationQualityVerdict = 'excellent' | 'usable' | 'weak' | 'bad';
export type RagContextCompleteness = 'complete' | 'degraded_safe' | 'degraded_review_required';
export type RagContextProfile = 'compact_label' | 'normal_ui' | 'long_marketing_or_tagged';

export interface CandidateEvaluationRubric {
  meaningAccuracy: number;
  vietnameseNaturalness: number;
  terminologyConsistency: number;
  simsTone: number;
  formatIntegrity: number;
  contextFit: number;
}

/**
 * One translation error the judge reports. `span` is the wrong text, when the judge can point at it. `other` and
 * `unknown` stand for a value that could not be read; an `unknown` severity blocks auto-approve like `critical`.
 */
export interface MqmError {
  category: 'accuracy' | 'fluency' | 'terminology' | 'style' | 'locale' | 'other';
  severity: 'minor' | 'major' | 'critical' | 'unknown';
  span?: string;
}

export interface CandidateScore {
  id: string;
  text: string;
  scoreStatus?: 'scored' | 'not_scored';
  score: number;
  scorePercent?: number | null;
  absoluteScore?: number | null;
  relativeRank?: number | null;
  qualityVerdict?: EvaluationQualityVerdict;
  reasoning: string;
  rank: number;
  rubric?: CandidateEvaluationRubric | null;
  riskFlags?: EvaluationRiskFlag[];
  /** The judge's error list; missing means "no list" (a score older than the field, or not scored by the judge). */
  mqmErrors?: MqmError[];
  groundingWarnings?: string[];
  languageStatus?: EvaluationLanguageStatus;
  formatStatus?: EvaluationFormatStatus;
  autoApproveEligible?: boolean;
  autoApproveBlockedReason?: string | null;
  evaluationVersion?: string;
  promptHash?: string | null;
  modelName?: string | null;
  contextPackHash?: string | null;
  /** sha256 hex of the row's stored English text the score was made for; missing on scores older than the field. */
  sourceHash?: string;
  evaluatedAt?: string | null;
  ragTrustLevel?: 'critical' | 'high' | 'medium' | 'reference' | 'candidate';
  ragEvidenceSummary?: string;
  evidenceWarnings?: string[];
  qualityWarnings?: string[];
  operationalWarnings?: string[];
  rerankUsed?: boolean;
  retrievalVersion?: string;
  contextCompleteness?: RagContextCompleteness;
  contextProfile?: RagContextProfile;
  contextBuildMs?: number;
  ragOnlyMs?: number;
  ollamaQueueWaitMs?: number;
  llmEvalMs?: number;
  llmOnlyMs?: number;
  parseMs?: number;
  retryMs?: number;
  finalizeMs?: number;
  totalMs?: number;
  deterministicOnly?: boolean;
  evaluatedByLlmOptionKeys?: string[];
  llmAttemptCount?: number;
  llmScoredOptionCount?: number;
  deterministicScoredOptionCount?: number;
  missingLlmOptionCount?: number;
  llmFallbackReason?: string | null;
  notScoredReasonCategory?: 'llm_stream_error' | 'llm_timeout' | 'parse_error' | 'row_timeout';
  evaluationMode?: 'quality' | 'balanced' | 'latency' | 'deep';
  evaluationJobId?: string | null;
  evaluationJobName?: string | null;
  evaluationJobCreatedAt?: string | null;
  evaluationRunCircuitKey?: string | null;
  thinkingEnabled?: boolean;
  deepEvaluateReason?: string | null;
  pronounAdvisoryUsed?: boolean;
  retrySkipped?: boolean;
  qualityFallbackReason?: string | null;
  qualityHints?: string[];
  sourceCacheStats?: Record<string, {
    cacheHit: boolean;
    latencyMs: number;
    sourceTier: 'critical' | 'optional';
  }>;
}

export const TRANSLATION_SUGGESTION_SOURCES = ['human', 'ai', 'tm'] as const;
export type TranslationSuggestionSource = (typeof TRANSLATION_SUGGESTION_SOURCES)[number];

// Extended source type that includes client-only virtual sources (not persisted to DB)
export type TranslationSuggestionSourceExtended = TranslationSuggestionSource | 'history';

export const TRANSLATION_SUGGESTION_STATUSES = ['ready', 'processing', 'failed'] as const;
export type TranslationSuggestionStatus = (typeof TRANSLATION_SUGGESTION_STATUSES)[number];

export const PROJECT_KINDS = ['vanilla', 'mod'] as const;
export type ProjectKind = (typeof PROJECT_KINDS)[number];

export const SOURCE_SCOPE_KINDS = ['pack', 'mod_file'] as const;
export type SourceScopeKind = (typeof SOURCE_SCOPE_KINDS)[number];

export interface ResolvedWorkspaceScope {
  workspaceKind: ProjectKind;
  projectId: string;
  projectKey: string;
  projectName: string;
  fileId: string;
  fileSlug: string | null;
  fileTitle: string | null;
  sourceScopeKind: SourceScopeKind;
  sourceScopeKey: string;
  sourceLabel: string | null;
}

export const WORKSPACE_EMPTY_REASONS = ['none', 'filtered', 'truly_empty', 'unsynced'] as const;
export type WorkspaceEmptyReason = (typeof WORKSPACE_EMPTY_REASONS)[number];

export const PROJECT_SOURCE_FORMATS = ['stbl', 'csv', 'xlsx', 'json', 'package_export'] as const;
export type ProjectSourceFormat = (typeof PROJECT_SOURCE_FORMATS)[number];

export const DLC_RULE_TYPES = [
  'instance_id',
  'english_keyword',
  'english_regex',
  'source_file',
] as const;

export type DlcRuleType = (typeof DLC_RULE_TYPES)[number];

export interface DlcContextRuleDto {
  id: number;
  ruleType: DlcRuleType;
  pattern: string;
  dlcTag: string | null;
  categoryTag: string | null;
  priority: number;
  provenance: 'manual' | 'xml_import';
  sourceLabel: string | null;
  notes: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SemanticTranslationMatch {
  memoryId?: number;
  translationId: number;
  instanceId: string;
  englishText: string;
  vietnameseText: string;
  projectId?: string | null;
  fileId?: string | null;
  projectKind?: ProjectKind;
  dlcTag: string | null;
  sourceScopeKind?: SourceScopeKind;
  sourceScopeKey?: string | null;
  sourceLabel?: string | null;
  categoryTag: string | null;
  distance: number;
}

export interface IngestTranslationPayloadItem {
  instanceId: string;
  dlcTag?: string | null;
  englishText: string;
  options: string[];
}

export interface PaginationParams {
  page: number;
  pageSize: number;
}
