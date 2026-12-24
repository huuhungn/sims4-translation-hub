import type { CandidateScore, ProjectKind, ResolvedWorkspaceScope, TranslationStatus } from '@/types';
import type { LintDismissals } from '@/lib/lint-dismissal';
import type { WorkspaceDisplayStatus } from '@/hooks/workspace/useWorkspaceScope';
import type { WorkspaceListItemHook } from '@/hooks/workspace/useWorkspaceList';
import type { WorkspaceSuggestion } from './workspace-options';

export type WorkspaceListItem = {
  id: string;
  translationId: number | null;
  sourceId: string | null;
  entryKey: string;
  entryPack: string;
  sourceText: string;
  sourceLifecycle: 'active' | 'missing';
  sourceImportState?: string | null;
  targetImportState?: string | null;
  sourceMissingSince: string | null;
  sourceContentChanged: boolean;
  previousSourceText: string | null;
  currentSourceText: string;
  sourceChangeSummary: {
    changed: boolean;
    missing: boolean;
    previousText: string | null;
    currentText: string;
  };
  translatedText: string;
  instanceId: string;
  dlcTag: string;
  sourceScopeKind: string;
  sourceScopeKey: string;
  sourceLabel: string | null;
  stringKey: string | null;
  englishText: string;
  vietnameseText: string;
  aiSuggestion: string | null;
  status: TranslationStatus;
  displayStatus: 'not_translated' | 'draft' | 'ai_suggested' | 'needs_review' | 'approved' | 'rejected';
  hasSuggestions: boolean;
  aiProcessing: boolean;
  aiProcessingSuggestionId: number | null;
  humanDraftSuggestionId: number | null;
  humanDraftText: string | null;
  suggestionCount: number;
  confidenceScore: number | null;
  version: number;
  lastEditedBy: string;
  updatedAt: string;
  fileId: string | null;
  fileSlug: string | null;
  fileTitle: string | null;
};

export type WorkspaceDetail = WorkspaceListItem & {
  projectId: string | null;
  projectKey: string | null;
  projectName: string | null;
  projectKind: ProjectKind | null;
  evaluationReason: string | null;
  candidates: string[];
  candidateScores: CandidateScore[] | null;
  vectorContext: Array<{
    memoryId: number;
    englishText: string;
    vietnameseText: string;
    distance: number;
    sourceLabel: string | null;
    instanceId: string;
    dlcTag: string | null;
  }>;
  history: Array<{
    id: number;
    version: number;
    vietnameseText: string;
    editedBy: string;
    editSource: string;
    createdAt: string;
  }>;
  options: WorkspaceSuggestion[];
  lintDismissals?: LintDismissals;
  glossaryMatches: Array<{
    id: number;
    englishTerm: string;
    vietnameseTerm: string;
    rulesContext: string | null;
    isLocked?: boolean;
  }>;
  translationMemory: Array<{
    memoryId: number;
    translationId: number;
    englishText: string;
    vietnameseText: string;
    dlcTag: string | null;
    sourceLabel?: string | null;
    distance: number;
  }>;
};

export type WorkspaceMutationResponse = {
  success: boolean;
  data?: {
    id: number;
    rowId?: string;
    translationId?: number;
    status: TranslationStatus;
    version: number;
    updatedAt: string;
    workspaceRow?: WorkspaceDetail;
  };
  error?: { message?: string };
};

export type WorkspaceFocusResponse = {
  success: boolean;
  data?: {
    rowId: string;
    item: WorkspaceListItemHook & {
      projectId?: string | null;
      projectKind?: ProjectKind | null;
    };
    matchedBy: string;
  };
  error?: { message?: string };
};

export type WorkspaceBatchTransitionItem = {
  id: number;
  status: TranslationStatus;
  version: number;
  updatedAt: string;
};

export type WorkspaceBulkApproveResponse = {
  success: boolean;
  data?: {
    requestedCount: number;
    approvedCount: number;
    skippedCount: number;
    approvedIds: number[];
    updated: WorkspaceBatchTransitionItem[];
    previousStatuses?: Array<{ id: number; status: TranslationStatus }>;
  };
  error?: { message?: string };
};

export type WorkspaceBulkApprovalRevertResponse = {
  success: boolean;
  data?: {
    requestedCount: number;
    revertedCount: number;
    skippedCount: number;
    revertedIds: number[];
  };
  error?: { message?: string };
};

export type WorkspaceBulkUnapproveResponse = {
  success: boolean;
  data?: {
    requestedCount: number;
    unapprovedCount: number;
    skippedCount: number;
    unapprovedIds: number[];
    updated: WorkspaceBatchTransitionItem[];
  };
  error?: { message?: string };
};

export type WorkspaceDeleteResponse = {
  success: boolean;
  data?: {
    id: number;
    replacement: WorkspaceDetail | null;
  };
  error?: { message?: string };
};

export type WorkspaceEvaluateResponse = {
  success: boolean;
  data?: {
    requestedCount: number;
    eligibleCount: number;
    queuedCount: number;
    skippedCount: number;
    clearedEvaluationCount?: number;
    chunkCount?: number;
    bulkQueued?: boolean;
    bulkJobId?: string;
    autoApprove?: boolean;
    forceApprove?: boolean;
    rowTimeoutMs?: number | null;
    evaluationMode?: CandidateScore['evaluationMode'];
  };
  error?: { message?: string };
};

export type ApprovedQualityFinding = {
  translationId: number;
  severity: 'pass' | 'warning' | 'severe';
  reasons: string[];
  severeReasons: string[];
  warningReasons: string[];
  sourcePreview: string;
  approvedPreview: string;
  languageStatus: string;
  formatStatus: string;
  riskFlags: string[];
  lockedMissing: string[];
  autoApproveBlockedReason: string | null;
  staleCandidateScore: boolean;
  needsRepair: boolean;
};

export type ApprovedQualityAuditResponse = {
  success: boolean;
  data?: {
    auditedCount: number;
    passedCount: number;
    flaggedCount: number;
    severeCount: number;
    warningCount: number;
    topReasons: Array<{ reason: string; count: number }>;
    findings: ApprovedQualityFinding[];
    generatedAt: string;
  };
  error?: { message?: string };
};

export type WorkspaceBatchTranslateResponse = {
  success: boolean;
  data?: {
    acceptedCount: number;
    acceptedIds: number[];
    skippedCount: number;
    chunkCount: number;
    bulkQueued?: boolean;
    bulkJobId?: string;
  };
  error?: { message?: string };
};

export type WorkspaceBulkDeleteResponse = {
  success: boolean;
  data?: {
    deletedIds?: number[];
    deletedCount: number;
    skippedProtected?: number;
  };
  error?: { message?: string };
};

export type WorkspaceQueueCancelResponse = {
  success: boolean;
  data?: {
    cancelledQueuedCount?: number;
    cancelledCount: number;
    activeUntouchedCount?: number;
    failedSuggestionCount?: number;
    orphanedProcessingSuggestionCount?: number;
  };
  error?: { message?: string };
};

export type WorkspaceMemoryDeleteResponse = {
  success: boolean;
  data?: {
    id: number;
    translationId: number;
    englishText: string;
    vietnameseText: string;
  };
  error?: { message?: string };
};

export type WorkspaceSyncResponse = {
  success: boolean;
  data?: {
    resolvedScope: ResolvedWorkspaceScope;
    syncedCount: number;
    insertedCount: number;
    updatedCount: number;
    scopeTotalAfterSync: number;
    workspaceRowCount: number;
    assignment: {
      projectId: string;
      fileId: string;
      fileSlug: string | null;
      fileTitle: string | null;
    };
  };
  error?: { message?: string };
};

export type WorkspaceSuggestionCreateResponse = {
  success: boolean;
  data?: {
    suggestion: WorkspaceSuggestion;
    created: boolean;
    queued?: boolean;
    translationId?: number;
  };
  error?: { message?: string };
};

export type WorkspaceSuggestionApproveResponse = {
  success: boolean;
  data?: {
    translationId: number;
    suggestionId: number;
    status: TranslationStatus;
    version: number;
    updatedAt: string;
    approvedText: string;
    workspaceRow?: WorkspaceDetail;
  };
  error?: { message?: string };
};

export type WorkspaceSingleEvaluationResponse = {
  success: boolean;
  data?: {
    score: number;
    scorePercent?: number;
    absoluteScore?: number;
    relativeRank?: number | null;
    qualityVerdict?: CandidateScore['qualityVerdict'];
    reasoning: string;
    rubric?: CandidateScore['rubric'];
    riskFlags?: CandidateScore['riskFlags'];
    languageStatus?: CandidateScore['languageStatus'];
    formatStatus?: CandidateScore['formatStatus'];
    autoApproveEligible?: boolean;
    autoApproveBlockedReason?: string | null;
    evaluationVersion?: string;
    promptHash?: string | null;
    modelName?: string | null;
    contextPackHash?: string | null;
    evaluatedAt?: string | null;
    ragTrustLevel?: CandidateScore['ragTrustLevel'];
    ragEvidenceSummary?: string;
    evidenceWarnings?: string[];
    qualityWarnings?: string[];
    operationalWarnings?: string[];
    rerankUsed?: boolean;
    retrievalVersion?: string;
    contextCompleteness?: CandidateScore['contextCompleteness'];
    suggestion?: WorkspaceSuggestion | null;
  };
  error?: { message?: string };
};

export type WorkspaceEvaluationClearResponse = {
  success: boolean;
  data?: {
    translationId: number;
    clearedCount: number;
    option?: WorkspaceSuggestion;
    options?: WorkspaceSuggestion[];
  };
  error?: { message?: string };
};

export type WorkspaceSuggestionDeleteResponse = {
  success: boolean;
  data?: {
    deletedId: number;
    translationId: number;
    workspaceRow?: WorkspaceDetail;
    displayStatus?: WorkspaceDisplayStatus;
    suggestionCount?: number;
    humanDraftSuggestionId?: number | null;
    humanDraftText?: string | null;
    hasSuggestions?: boolean;
  };
  error?: { message?: string };
};
