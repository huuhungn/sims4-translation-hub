import type {
  CandidateEvaluationRubric,
  CandidateScore,
  EvaluationFormatStatus,
  EvaluationLanguageStatus,
  EvaluationQualityVerdict,
  EvaluationRiskFlag,
  TranslationSuggestionSourceExtended,
  TranslationSuggestionStatus,
} from '@/types';

export type WorkspaceOptionKind = 'suggestion' | 'history';

/** One option (suggestion or history version) of a workspace row; `TDate` as in `contracts/workspace.ts`. */
export interface WorkspaceOptionDtoOf<TDate> {
  id: number;
  rawId: number;
  optionKey: string;
  kind: WorkspaceOptionKind;
  translationId: number;
  suggestedText: string;
  text: string;
  source: TranslationSuggestionSourceExtended;
  sourceLabel: string;
  originLabels: string[];
  status: TranslationSuggestionStatus;
  errorMessage: string | null;
  completedAt: TDate | null;
  createdBy: string;
  createdAt: TDate;
  updatedAt: TDate;
  version?: number | null;
  editedBy?: string | null;
  editSource?: string | null;
  /** Reason a reviewer gave when approving this version despite review warnings. */
  warningOverrideReason?: string | null;
  scoreStatus?: CandidateScore['scoreStatus'];
  isNotScored?: boolean;
  notScoredReason?: string | null;
  score?: number | null;
  scorePercent?: number | null;
  absoluteScore?: number | null;
  relativeRank?: number | null;
  qualityVerdict?: EvaluationQualityVerdict;
  scoreReasoning?: string | null;
  scoreRank?: number | null;
  isRecommended?: boolean;
  rubric?: CandidateEvaluationRubric | null;
  riskFlags?: EvaluationRiskFlag[];
  mqmErrors?: CandidateScore['mqmErrors'];
  groundingWarnings?: string[];
  languageStatus?: EvaluationLanguageStatus;
  formatStatus?: EvaluationFormatStatus;
  autoApproveEligible?: boolean;
  autoApproveBlockedReason?: string | null;
  evaluationVersion?: string;
  promptHash?: string | null;
  modelName?: string | null;
  contextPackHash?: string | null;
  evaluatedAt?: string | null;
  isScoreStale?: boolean;
  ragTrustLevel?: CandidateScore['ragTrustLevel'];
  ragEvidenceSummary?: string;
  evidenceWarnings?: string[];
  qualityWarnings?: string[];
  operationalWarnings?: string[];
  rerankUsed?: boolean;
  retrievalVersion?: string;
  contextCompleteness?: CandidateScore['contextCompleteness'];
  contextProfile?: CandidateScore['contextProfile'];
  contextBuildMs?: number;
  ragOnlyMs?: number;
  ollamaQueueWaitMs?: number;
  llmEvalMs?: number;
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
  notScoredReasonCategory?: CandidateScore['notScoredReasonCategory'];
  evaluationMode?: CandidateScore['evaluationMode'];
  evaluationJobId?: string | null;
  evaluationJobName?: string | null;
  evaluationJobCreatedAt?: string | null;
  evaluationRunCircuitKey?: string | null;
  thinkingEnabled?: boolean;
  deepEvaluateReason?: string | null;
  pronounAdvisoryUsed?: boolean;
  retrySkipped?: boolean;
  qualityFallbackReason?: string | null;
  sourceCacheStats?: CandidateScore['sourceCacheStats'];
}

/** A workspace option as the service builds it. */
export type WorkspaceOptionDto = WorkspaceOptionDtoOf<Date>;

// Fields the service always sends but that options built or patched on the page may lack.
type WorkspaceSuggestionLooseKey = 'rawId' | 'optionKey' | 'kind' | 'text' | 'sourceLabel' | 'originLabels';

/** A workspace option as the page and hooks hold it, with the page's own evaluation progress. */
export type WorkspaceSuggestion = Omit<WorkspaceOptionDtoOf<string>, WorkspaceSuggestionLooseKey> &
  Partial<Pick<WorkspaceOptionDtoOf<string>, WorkspaceSuggestionLooseKey>> & {
    evaluationState?: 'queued' | 'evaluating' | 'failed' | 'completed';
    evaluationError?: string | null;
  };
