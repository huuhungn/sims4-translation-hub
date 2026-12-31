import type { CandidateScore, ProjectKind, ResolvedWorkspaceScope, SourceScopeKind, TranslationStatus } from '@/types';
import type { WorkspaceSuggestion } from './workspace-options';

// Workspace DTOs declared once for the service, the API routes, the hooks and the page. `TDate` is `Date` where the
// service builds a value and `string` in the JSON that the page and hooks read.

export type GlossaryMatchRule = {
  /** Extra target spellings that count as the term being present. */
  acceptVariants?: readonly string[] | null;
  /** Extra English spellings that count as the term in the source (e.g. a plural). */
  sourceVariants?: readonly string[] | null;
  /**
   * `|`-separated literal phrases (case-insensitive). Their occurrences in the source are ignored before
   * looking for the English term. Never compiled as user regex syntax.
   */
  excludePattern?: string | null;
  caseSensitive?: boolean | null;
  /** Reference hint only: never counted as missing. */
  ambiguous?: boolean | null;
};

/** The Vietnamese text and the codes dismissed on it, as the workspace detail carries them. */
export type LintDismissals = { forText: string; codes: string[] };

export type WorkspaceDisplayStatus = 'not_translated' | 'draft' | 'ai_suggested' | 'needs_review' | 'approved' | 'rejected';

export function normalizeDisplayStatus(value: unknown): WorkspaceDisplayStatus {
  return value === 'not_translated' ||
    value === 'draft' ||
    value === 'ai_suggested' ||
    value === 'needs_review' ||
    value === 'approved' ||
    value === 'rejected'
    ? value
    : 'not_translated';
}

export interface WorkspaceListItemOf<TDate> {
  id: string;
  translationId: number | null;
  sourceId: string | null;
  entryKey: string;
  entryPack: string;
  sourceText: string;
  sourceLifecycle: 'active' | 'missing';
  sourceImportState?: string | null;
  targetImportState?: string | null;
  sourceMissingSince: TDate | null;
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
  sourceScopeKind: SourceScopeKind;
  sourceScopeKey: string;
  sourceLabel: string | null;
  stringKey: string | null;
  englishText: string;
  vietnameseText: string;
  aiSuggestion: string | null;
  status: TranslationStatus;
  displayStatus: WorkspaceDisplayStatus;
  hasSuggestions: boolean;
  aiProcessing: boolean;
  aiProcessingSuggestionId: number | null;
  humanDraftSuggestionId: number | null;
  humanDraftText: string | null;
  suggestionCount: number;
  confidenceScore: number | null;
  version: number;
  lastEditedBy: string;
  updatedAt: TDate;
  fileId: string | null;
  fileSlug: string | null;
  fileTitle: string | null;
}

export interface WorkspaceDetailOf<TDate, TOption> extends WorkspaceListItemOf<TDate> {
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
    createdAt: TDate;
  }>;
  options: TOption[];
  /** Lint warnings a reviewer dismissed that still hold for the saved text (see lib/lint-dismissal.ts). */
  lintDismissals: LintDismissals;
  glossaryMatches: Array<{
    id: number;
    englishTerm: string;
    vietnameseTerm: string;
    rulesContext: string | null;
    isLocked?: boolean;
  } & GlossaryMatchRule>;
  translationMemory: Array<{
    memoryId: number;
    translationId: number;
    englishText: string;
    vietnameseText: string;
    dlcTag: string | null;
    sourceLabel?: string | null;
    distance: number;
  }>;
}

/** A workspace row as the list and detail routes send it. */
export type WorkspaceListItem = WorkspaceListItemOf<string>;

/** The row detail as the page and hooks hold it; a detail patched on the page may lack `lintDismissals`. */
export type WorkspaceDetail = Omit<WorkspaceDetailOf<string, WorkspaceSuggestion>, 'lintDismissals'> & {
  lintDismissals?: LintDismissals;
};

export type WorkspaceMutationResponse = {
  success: boolean;
  data?: WorkspaceBatchTransitionItemOf<string> & {
    rowId?: string;
    translationId?: number;
    workspaceRow?: WorkspaceDetail;
  };
  error?: { message?: string };
};

export type WorkspaceFocusResponse = {
  success: boolean;
  data?: {
    rowId: string;
    item: WorkspaceListItem & {
      projectId?: string | null;
      projectKind?: ProjectKind | null;
    };
    matchedBy: string;
  };
  error?: { message?: string };
};

export interface WorkspaceBatchTransitionItemOf<TDate> {
  id: number;
  status: TranslationStatus;
  version: number;
  updatedAt: TDate;
}

export interface WorkspaceBulkApproveDataOf<TDate> {
  requestedCount: number;
  approvedCount: number;
  skippedCount: number;
  approvedIds: number[];
  updated: WorkspaceBatchTransitionItemOf<TDate>[];
  /** Status each approved row had before this approve, so the workspace can undo it exactly. */
  previousStatuses: Array<{ id: number; status: TranslationStatus }>;
}

export interface WorkspaceBulkApprovalRevertDataOf<TDate> {
  requestedCount: number;
  revertedCount: number;
  skippedCount: number;
  revertedIds: number[];
  updated: WorkspaceBatchTransitionItemOf<TDate>[];
}

export interface WorkspaceBulkUnapproveDataOf<TDate> {
  requestedCount: number;
  unapprovedCount: number;
  skippedCount: number;
  unapprovedIds: number[];
  updated: WorkspaceBatchTransitionItemOf<TDate>[];
}

export type WorkspaceBulkApproveResponse = {
  success: boolean;
  data?: WorkspaceBulkApproveDataOf<string>;
  error?: { message?: string };
};

export type WorkspaceBulkApprovalRevertResponse = {
  success: boolean;
  data?: WorkspaceBulkApprovalRevertDataOf<string>;
  error?: { message?: string };
};

export type WorkspaceBulkUnapproveResponse = {
  success: boolean;
  data?: WorkspaceBulkUnapproveDataOf<string>;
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

export type WorkspaceBulkDeleteConfirmationResponse = {
  success: boolean;
  data?: {
    confirmationToken: string;
    deletableCount: number;
    skippedProtected: number;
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
    mqmErrors?: CandidateScore['mqmErrors'];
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
