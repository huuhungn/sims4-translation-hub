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

export interface CandidateScore {
  id: string;
  text: string;
  score: number;
  reasoning: string;
  rank: number;
}

export const TRANSLATION_SUGGESTION_SOURCES = ['human', 'ai', 'tm'] as const;
export type TranslationSuggestionSource = (typeof TRANSLATION_SUGGESTION_SOURCES)[number];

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

export interface TranslationOption {
  id: string; // A, B, C...
  text: string;
  translationId: number;
  originalRow: number | null;
}

export interface TranslationGroup {
  instanceId: string;
  projectId: string | null;
  fileId: string | null;
  englishText: string;
  vietnameseOptions: TranslationOption[];
}

export interface PaginationParams {
  page: number;
  pageSize: number;
}

export interface PaginatedResult<T> {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}
