'use client';

import React, { Suspense, startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { Virtuoso } from 'react-virtuoso';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  CheckSquare,
  FileDiff,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Clipboard,
  Copy,
  Clock3,
  Download,
  Edit2,
  ExternalLink,
  FileText,
  FolderOpen,
  Gamepad2,
  Languages,
  Loader2,
  MoveHorizontal,
  Play,
  Plus,
  Puzzle,
  Redo2,
  RefreshCcw,
  Search,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { toBulkApprovalUndoEntries, type BulkApprovalUndoEntry } from '@/lib/bulk-approval-undo';
import type {
  CandidateScore,
  ProjectKind,
  ResolvedWorkspaceScope,
  TranslationStatus,
  TranslationSuggestionSource,
  TranslationSuggestionSourceExtended,
} from '@/types';
import { findSourceTermRanges, findTargetTermRanges, sourceHasTerm, type GlossaryMatchRule } from '@/lib/glossary-matching';
import { normalizePronounTokens } from '@/lib/pronoun-patterns';
import { getPackDisplayName } from '@/lib/sims-reference';
import {
  findWorkspaceProtectedRanges,
  replaceWorkspaceText,
  type WorkspaceTextRange,
} from '@/lib/workspace-text-utils';
import { AppErrorBoundary } from '@/components/AppErrorBoundary';
import { FindReplaceModal } from '@/components/workspace/FindReplaceModal';
import { WorkspaceEmptyState } from '@/components/workspace/WorkspaceEmptyState';
import {
  WorkspaceListRow,
  type WorkspaceAiQueueState as WorkspaceRowAiQueueState,
} from '@/components/workspace/WorkspaceListRow';
import { ApprovedConsistencyPanel } from '@/components/workspace/ApprovedConsistencyPanel';
import { WorkspaceConfirmDialog } from '@/components/workspace/WorkspaceConfirmDialog';
import { WorkspaceProgressOverlay } from '@/components/workspace/WorkspaceProgressOverlay';
import { WorkspaceScopeSelect, type WorkspaceScopeOption } from '@/components/workspace/WorkspaceScopeSelect';
import { WorkspacePackMultiSelect, type WorkspacePackMultiSelectOption } from '@/components/workspace/WorkspacePackMultiSelect';
import { WorkspaceQueueTracker } from '@/components/workspace/WorkspaceQueueTracker';
import { FuzzyMatchSource } from '@/components/workspace/FuzzyMatchSource';
import {
  useWorkspaceScope,
  type WorkspaceAiScoreFilter,
  type WorkspaceContentFilter,
  type WorkspaceDisplayStatus,
  type WorkspaceFilter,
  type WorkspaceSourceFilter,
} from '@/hooks/workspace/useWorkspaceScope';
import { handOffFocus } from '@/hooks/workspace/focus-handoff';
import { useWorkspaceList, type WorkspaceListItemHook } from '@/hooks/workspace/useWorkspaceList';
import { useWorkspaceScreenState } from '@/hooks/workspace/useWorkspaceScreenState';
import { useWorkspaceSelection } from '@/hooks/workspace/useWorkspaceSelection';
import { useWorkspaceDetail } from '@/hooks/workspace/useWorkspaceDetail';
import { useWorkspaceSuggestions } from '@/hooks/workspace/useWorkspaceSuggestions';
import { useWorkspaceSemanticContext } from '@/hooks/workspace/useWorkspaceSemanticContext';
import { useWorkspaceQueueState, type QueueStatusItem } from '@/hooks/workspace/useWorkspaceQueueState';
import { findNextUnapprovedIndex, getWorkspaceShortcutAction } from '@/lib/workspace-shortcuts';
import { buildWorkspaceScopedHref } from '@/lib/workspace-url';
import {
  buildTranslationReviewAudit,
  getApprovalWarnings,
  type ReviewGlossaryEntry,
  type TranslationReviewAudit,
} from '@/lib/translation-review-audit';
import { applyTranslationLintFixes } from '@/lib/translation-lint';



type WorkspaceListItem = {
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

type WorkspaceDetail = WorkspaceListItem & {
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

type WorkspaceMutationResponse = {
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

type WorkspaceFocusResponse = {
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

type WorkspaceBatchTransitionItem = {
  id: number;
  status: TranslationStatus;
  version: number;
  updatedAt: string;
};

type WorkspaceBulkApproveResponse = {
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

type WorkspaceBulkApprovalRevertResponse = {
  success: boolean;
  data?: {
    requestedCount: number;
    revertedCount: number;
    skippedCount: number;
    revertedIds: number[];
  };
  error?: { message?: string };
};

type WorkspaceBulkUnapproveResponse = {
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

type WorkspaceDeleteResponse = {
  success: boolean;
  data?: {
    id: number;
    replacement: WorkspaceDetail | null;
  };
  error?: { message?: string };
};

type WorkspaceEvaluateResponse = {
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

type ApprovedQualityFinding = {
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

type ApprovedQualityAuditResponse = {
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

type WorkspaceBatchTranslateResponse = {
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

type WorkspaceBulkDeleteResponse = {
  success: boolean;
  data?: {
    deletedIds?: number[];
    deletedCount: number;
  };
  error?: { message?: string };
};

type WorkspaceQueueCancelResponse = {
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

type WorkspaceMemoryDeleteResponse = {
  success: boolean;
  data?: {
    id: number;
    translationId: number;
    englishText: string;
    vietnameseText: string;
  };
  error?: { message?: string };
};

type WorkspaceSyncResponse = {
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

type WorkspaceSuggestion = {
  id: number;
  rawId?: number;
  optionKey?: string;
  kind?: 'suggestion' | 'history';
  translationId: number;
  suggestedText: string;
  text?: string;
  source: TranslationSuggestionSourceExtended;
  sourceLabel?: string;
  originLabels?: string[];
  status: 'ready' | 'processing' | 'failed';
  errorMessage: string | null;
  completedAt: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  version?: number | null;
  editedBy?: string | null;
  editSource?: string | null;
  warningOverrideReason?: string | null;
  scoreStatus?: CandidateScore['scoreStatus'];
  isNotScored?: boolean;
  notScoredReason?: string | null;
  score?: number | null;
  scorePercent?: number | null;
  absoluteScore?: number | null;
  relativeRank?: number | null;
  qualityVerdict?: CandidateScore['qualityVerdict'];
  scoreReasoning?: string | null;
  scoreRank?: number | null;
  isRecommended?: boolean;
  rubric?: CandidateScore['rubric'];
  riskFlags?: CandidateScore['riskFlags'];
  groundingWarnings?: CandidateScore['groundingWarnings'];
  languageStatus?: CandidateScore['languageStatus'];
  formatStatus?: CandidateScore['formatStatus'];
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
  llmEvalMs?: number;
  retryMs?: number;
  evaluationMode?: CandidateScore['evaluationMode'];
  evaluationJobId?: string | null;
  evaluationJobName?: string | null;
  evaluationJobCreatedAt?: string | null;
  evaluationRunCircuitKey?: string | null;
  thinkingEnabled?: boolean;
  deepEvaluateReason?: string | null;
  llmFallbackReason?: string | null;
  qualityFallbackReason?: string | null;
  evaluationState?: 'queued' | 'evaluating' | 'failed' | 'completed';
  evaluationError?: string | null;
};

type WorkspaceSuggestionCreateResponse = {
  success: boolean;
  data?: {
    suggestion: WorkspaceSuggestion;
    created: boolean;
    queued?: boolean;
    translationId?: number;
  };
  error?: { message?: string };
};

type WorkspaceSuggestionApproveResponse = {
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

type WorkspaceSingleEvaluationResponse = {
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

type WorkspaceEvaluationClearResponse = {
  success: boolean;
  data?: {
    translationId: number;
    clearedCount: number;
    option?: WorkspaceSuggestion;
    options?: WorkspaceSuggestion[];
  };
  error?: { message?: string };
};

type WorkspaceSuggestionDeleteResponse = {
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

type SaveState = 'idle' | 'saving' | 'saved' | 'error';
type InsightTab = 'glossary' | 'memory';
type ProgressToastState = {
  visible: boolean;
  total: number;
  completed: number;
  active: number;
  pending: number;
  failed: number;
  trackedIds: string[];
  hasSeenQueue: boolean;
};

type QueueCompletionTask = {
  translationId: number;
  taskKind: 'generation' | 'evaluation' | 'batch_translate' | 'unknown';
  state: 'queued' | 'generating' | 'failed' | 'completed';
  suggestionId: number | null;
  jobId: string | null;
};

type WorkspaceConfirmDialogState =
  | {
      action: 'delete-suggestion';
      suggestionId: number;
      title: string;
      description: string;
      confirmLabel: string;
      tone?: 'danger' | 'warning';
    }
  | {
      action: 'delete-translation';
      rowId: string;
      translationId: number | null;
      title: string;
      description: string;
      confirmLabel: string;
      tone?: 'danger' | 'warning';
    }
  | {
      action: 'cancel-remaining';
      title: string;
      description: string;
      confirmLabel: string;
      tone?: 'danger' | 'warning';
    }
  | {
      action: 'bulk-delete';
      deleteEntireScope: boolean;
      deletableIds: number[];
      title: string;
      description: string;
      confirmLabel: string;
      tone?: 'danger' | 'warning';
    }
  | {
      action: 'bulk-ai';
      operation: 'batch_translate' | 'evaluate' | 'evaluate_approve';
      title: string;
      description: string;
      confirmLabel: string;
      tone?: 'danger' | 'warning';
    }
  | null;

type WorkspaceTextChange = {
  id: string;
  previous: string;
  next: string;
};

type WorkspaceEditOperation = {
  label: 'edit' | 'candidate' | 'bulk_replace';
  changes: WorkspaceTextChange[];
};

type DraftSelectionRange = {
  start: number;
  end: number;
};

type DraftHistoryEntry = {
  previous: string;
  next: string;
  previousSelection: DraftSelectionRange;
  nextSelection: DraftSelectionRange;
  reason: 'typing' | 'insert' | 'clear' | 'paste' | 'replace' | 'sync';
  timestamp: number;
};

const EDITOR_ID = 'admin@sims4.local';
const quickFilterOptions: WorkspaceFilter[] = ['all', 'not_translated', 'draft', 'ai_suggested', 'needs_review', 'approved'];
const sourceFilterOptions: WorkspaceSourceFilter[] = [
  'all',
  'changed',
  'missing',
  'new',
  'target_changed',
  'target_candidate_added',
  'target_new',
];
const EDIT_HISTORY_LIMIT = 500;
const RECOMMENDED_SCORE_PERCENT = 95;
const WORKSPACE_LIST_INCREASE_VIEWPORT_BY = { top: 600, bottom: 1200 };
const WORKSPACE_LIST_OVERSCAN = { main: 600, reverse: 200 };
const WORKSPACE_DEFAULT_PAGE_SIZE = 50;
const WORKSPACE_MIN_PAGE_SIZE = 10;
const WORKSPACE_MAX_PAGE_SIZE = 500;
const DRAFT_HISTORY_LIMIT = 100;
const DRAFT_TYPING_COALESCE_MS = 800;
const APPROVED_WARNING_EVALUATION_CHUNK_SIZE = 1;
const APPROVED_WARNING_EVALUATION_ROW_TIMEOUT_MS = 600_000;

const actionButtonBase =
  'inline-flex items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-bold transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-50';
const compactActionButtonBase =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-bold uppercase tracking-wide transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-50';
const actionButtonVariants = {
  primary:
    'border-emerald-400/40 bg-emerald-500/90 text-white shadow-sm shadow-emerald-950/30 hover:-translate-y-0.5 hover:bg-emerald-400',
  secondary:
    'border-blue-400/30 bg-blue-500/10 text-blue-700 hover:border-blue-300/45 hover:bg-blue-500/18',
  ai:
    'border-indigo-400/35 bg-indigo-500/12 text-indigo-700 hover:border-indigo-300/50 hover:bg-indigo-500/20',
  outline:
    'border-border bg-card text-muted-foreground hover:border-border hover:text-foreground',
  warning:
    'border-amber-400/35 bg-amber-500/12 text-amber-800 hover:bg-amber-500/18',
  destructive:
    'border-rose-500/30 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20',
} as const;

function clampWorkspacePageSize(value: number): number {
  if (!Number.isFinite(value)) return WORKSPACE_DEFAULT_PAGE_SIZE;
  return Math.min(WORKSPACE_MAX_PAGE_SIZE, Math.max(WORKSPACE_MIN_PAGE_SIZE, Math.floor(value)));
}

function getPaginationWindow(page: number, totalPages: number): number[] {
  const safeTotal = Math.max(1, totalPages);
  const safePage = Math.min(Math.max(1, page), safeTotal);
  const start = Math.max(1, Math.min(safePage - 2, safeTotal - 4));
  const end = Math.min(safeTotal, start + 4);
  return Array.from({ length: end - start + 1 }, (_, index) => start + index);
}

function getSuggestionScorePercent(
  suggestion: Pick<WorkspaceSuggestion, 'score' | 'scorePercent' | 'absoluteScore' | 'scoreStatus' | 'isNotScored' | 'llmFallbackReason' | 'qualityFallbackReason'>
): number | null {
  if (isSuggestionNotScored(suggestion)) return null;
  if (typeof suggestion.absoluteScore === 'number' && Number.isFinite(suggestion.absoluteScore)) {
    return Math.max(0, Math.min(100, suggestion.absoluteScore));
  }
  if (typeof suggestion.scorePercent === 'number' && Number.isFinite(suggestion.scorePercent)) {
    return Math.max(0, Math.min(100, suggestion.scorePercent));
  }
  if (typeof suggestion.score === 'number' && Number.isFinite(suggestion.score)) {
    return Math.max(0, Math.min(100, suggestion.score <= 10 ? suggestion.score * 10 : suggestion.score));
  }
  return null;
}

function isSuggestionNotScored(
  suggestion: Pick<WorkspaceSuggestion, 'score' | 'scorePercent' | 'absoluteScore' | 'scoreStatus' | 'isNotScored' | 'llmFallbackReason' | 'qualityFallbackReason'>
): boolean {
  if (suggestion.isNotScored || suggestion.scoreStatus === 'not_scored') return true;
  const rawScore =
    typeof suggestion.absoluteScore === 'number'
      ? suggestion.absoluteScore
      : typeof suggestion.scorePercent === 'number'
        ? suggestion.scorePercent
        : typeof suggestion.score === 'number'
          ? suggestion.score <= 10 ? suggestion.score * 10 : suggestion.score
          : null;
  return Boolean(suggestion.llmFallbackReason || suggestion.qualityFallbackReason) && rawScore !== null && rawScore <= 1;
}

function getSuggestionNotScoredReason(suggestion: WorkspaceSuggestion): string | null {
  if (!isSuggestionNotScored(suggestion)) return null;
  return suggestion.notScoredReason ?? suggestion.qualityFallbackReason ?? suggestion.llmFallbackReason ?? 'The evaluator did not return a usable score.';
}

function getSuggestionScoreBadgeClass(scorePercent: number | null): string {
  if (scorePercent === null) return 'border-border bg-card text-muted-foreground';
  if (scorePercent >= 90) return 'border-emerald-400/35 bg-emerald-500/12 text-emerald-700';
  if (scorePercent >= 70) return 'border-amber-400/35 bg-amber-500/12 text-amber-800';
  return 'border-rose-400/35 bg-rose-500/12 text-rose-700';
}

function getSuggestionRiskLabel(flag: NonNullable<WorkspaceSuggestion['riskFlags']>[number]): string {
  switch (flag) {
    case 'source_copy':
      return 'Disqualified: source copy';
    case 'english_dominant':
      return 'Mostly English';
    case 'mixed_language':
      return 'Mixed language';
    case 'literal_mistranslation':
      return 'Literal mistranslation';
    case 'format_mismatch':
      return 'Format mismatch';
    case 'grounding_hallucination':
      return 'Grounding mismatch';
    case 'empty_translation':
      return 'Empty';
    case 'close_tie':
      return 'Needs review: close tie';
    default:
      return 'Needs review';
  }
}

function getSuggestionRiskBadgeClass(flag: NonNullable<WorkspaceSuggestion['riskFlags']>[number]): string {
  if (flag === 'close_tie') return 'border-amber-300/45 bg-amber-400/15 text-amber-800';
  return 'border-rose-400/35 bg-rose-500/12 text-rose-700';
}

function hasBlockingEvaluationRisk(suggestion: WorkspaceSuggestion): boolean {
  return (suggestion.riskFlags ?? []).some((flag) => flag !== 'close_tie');
}

function isSafeRecommendedWorkspaceOption(suggestion: WorkspaceSuggestion): boolean {
  if (suggestion.status === 'processing' || suggestion.status === 'failed') return false;
  if (isSuggestionNotScored(suggestion)) return false;
  if (suggestion.isScoreStale) return false;
  if (hasBlockingEvaluationRisk(suggestion)) return false;
  return suggestion.autoApproveEligible === true || suggestion.isRecommended === true;
}

function getSuggestionScoreTitle(suggestion: WorkspaceSuggestion): string {
  if (isSuggestionNotScored(suggestion)) {
    return `Not scored: ${getSuggestionNotScoredReason(suggestion) ?? 'retry evaluation before review.'}`;
  }
  const rubric = suggestion.rubric;
  const parts = [
    suggestion.scoreReasoning,
    rubric
      ? `Rubric: meaning ${rubric.meaningAccuracy}, naturalness ${rubric.vietnameseNaturalness}, terminology ${rubric.terminologyConsistency}, tone ${rubric.simsTone}, format ${rubric.formatIntegrity}, context ${rubric.contextFit}.`
      : null,
    suggestion.autoApproveBlockedReason ? `Auto-approve blocked: ${suggestion.autoApproveBlockedReason}` : null,
  ].filter(Boolean);
  return parts.join('\n') || 'AI evaluation score';
}

function formatScoreTraceMs(value: number | null | undefined): string | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  if (value < 1000) return `${Math.round(value)}ms`;
  return `${(value / 1000).toFixed(1)}s`;
}

function formatTraceToken(value: string): string {
  return value.replace(/_/g, ' ');
}

function getSuggestionHardBlockers(suggestion: WorkspaceSuggestion): string[] {
  const blockers = new Set<string>();
  if (suggestion.autoApproveBlockedReason) {
    blockers.add(suggestion.autoApproveBlockedReason);
  }
  for (const flag of suggestion.riskFlags ?? []) {
    if (flag === 'close_tie') continue;
    blockers.add(getSuggestionRiskLabel(flag));
  }
  if (suggestion.formatStatus === 'mismatch') {
    blockers.add('Protected syntax mismatch');
  }
  if (suggestion.languageStatus === 'source_copy') {
    blockers.add('Source copy');
  }
  for (const warning of suggestion.groundingWarnings ?? []) {
    blockers.add(`Grounding: ${warning}`);
  }
  return Array.from(blockers);
}

function isOperationalEvidenceWarning(warning: string): boolean {
  return (
    warning === 'llm_rerank_fallback' ||
    warning.startsWith('source_timeout:') ||
    warning.startsWith('source_failed:')
  );
}

function splitSuggestionEvidenceWarnings(suggestion: WorkspaceSuggestion): {
  qualityWarnings: string[];
  operationalWarnings: string[];
} {
  const explicitQualityWarnings = suggestion.qualityWarnings ?? [];
  const explicitOperationalWarnings = suggestion.operationalWarnings ?? [];
  if (explicitQualityWarnings.length > 0 || explicitOperationalWarnings.length > 0) {
    return {
      qualityWarnings: explicitQualityWarnings,
      operationalWarnings: explicitOperationalWarnings,
    };
  }

  const warnings = suggestion.evidenceWarnings ?? [];
  return {
    qualityWarnings: warnings.filter((warning) => !isOperationalEvidenceWarning(warning)),
    operationalWarnings: warnings.filter(isOperationalEvidenceWarning),
  };
}

const DEEP_EVALUATE_FIX_FIRST_RISKS = new Set([
  'source_copy',
  'english_dominant',
  'mixed_language',
  'format_mismatch',
  'empty_translation',
  'literal_mistranslation',
]);

function shouldFixCandidateBeforeDeepEvaluate(suggestion: WorkspaceSuggestion): boolean {
  if (suggestion.formatStatus === 'mismatch') return true;
  if (suggestion.languageStatus === 'source_copy' || suggestion.languageStatus === 'english') return true;
  return (suggestion.riskFlags ?? []).some((flag) => DEEP_EVALUATE_FIX_FIRST_RISKS.has(flag));
}

function hasOperationalTimeoutEvidence(suggestion: WorkspaceSuggestion, splitWarnings: { operationalWarnings: string[] }): boolean {
  const warnings = [
    ...splitWarnings.operationalWarnings,
    ...(suggestion.evidenceWarnings ?? []),
    ...(suggestion.operationalWarnings ?? []),
  ];
  return Boolean(suggestion.llmFallbackReason || suggestion.qualityFallbackReason) ||
    warnings.some((warning) =>
      warning.startsWith('source_timeout:') ||
      warning.startsWith('source_failed:')
    );
}

function hasOperationalWarningEvidence(suggestion: WorkspaceSuggestion, splitWarnings: { operationalWarnings: string[] }): boolean {
  const warnings = [
    ...splitWarnings.operationalWarnings,
    ...(suggestion.evidenceWarnings ?? []),
    ...(suggestion.operationalWarnings ?? []),
  ];
  return hasOperationalTimeoutEvidence(suggestion, splitWarnings) ||
    warnings.some((warning) => warning === 'llm_rerank_fallback' || warning.startsWith('source_circuit_open:'));
}

function shouldOfferDeepEvaluate(
  suggestion: WorkspaceSuggestion,
  splitWarnings: { operationalWarnings: string[] }
): boolean {
  if (shouldFixCandidateBeforeDeepEvaluate(suggestion)) return false;
  return (
    isSuggestionNotScored(suggestion) ||
    hasOperationalWarningEvidence(suggestion, splitWarnings) ||
    (suggestion.groundingWarnings ?? []).length > 0 ||
    (suggestion.riskFlags ?? []).includes('grounding_hallucination') ||
    /manual review|degraded|context|rag/i.test(suggestion.autoApproveBlockedReason ?? '')
  );
}

function getSuggestionReviewStateLabel(
  suggestion: WorkspaceSuggestion,
  splitWarnings: { operationalWarnings: string[] }
): string | null {
  if (isSuggestionNotScored(suggestion)) return 'Not scored';
  if (shouldFixCandidateBeforeDeepEvaluate(suggestion)) return 'Fix candidate first';
  if (hasOperationalTimeoutEvidence(suggestion, splitWarnings)) return 'Operational timeout';
  if (hasOperationalWarningEvidence(suggestion, splitWarnings)) return 'Operational warning';
  if (shouldOfferDeepEvaluate(suggestion, splitWarnings)) return 'Deep Evaluate available';
  if (hasBlockingEvaluationRisk(suggestion)) return 'Hard blocker';
  return null;
}

function getSuggestionReviewStateBadgeClass(label: string): string {
  if (label === 'Deep Evaluate available') return 'border-blue-400/35 bg-blue-500/12 text-blue-700';
  if (label === 'Operational timeout' || label === 'Operational warning' || label === 'Not scored') return 'border-amber-400/35 bg-amber-500/12 text-amber-800';
  return 'border-rose-400/35 bg-rose-500/12 text-rose-700';
}

function formatEvidenceWarning(warning: string): string {
  if (warning === 'no_approved_memory_evidence') {
    return 'Manual review required: no approved memory evidence.';
  }
  if (warning === 'reference_only_context') {
    return 'Manual review required: selected RAG context is reference-only.';
  }
  if (warning === 'llm_rerank_fallback') {
    return 'Rerank fallback: selected evidence was used without LLM reranking.';
  }
  if (warning.startsWith('source_timeout:')) {
    const source = warning.split(':')[1]?.replaceAll('_', ' ') || 'RAG source';
    return `Optional context timed out: ${source}.`;
  }
  if (warning.startsWith('source_failed:')) {
    const source = warning.split(':')[1]?.replaceAll('_', ' ') || 'RAG source';
    return `Optional context failed: ${source}.`;
  }
  return warning;
}

function formatReviewAuditItem(value: string): string {
  return value.replace(/^(tag|placeholder|token|sims_literal):/, '');
}

function renderReviewAuditPanel(
  audit: TranslationReviewAudit | null,
  title: string,
  lintFix?: { sourceText: string; targetText: string; apply: (text: string) => void; disabled?: boolean }
) {
  if (!audit) return null;
  const protectedIssueCount =
    audit.protectedSyntax.missing.length +
    audit.protectedSyntax.unexpected.length +
    (audit.protectedSyntax.lineBreakMismatch ? 1 : 0);
  const lockedMissingCount = audit.glossaryAudit.lockedMissing.length;
  const hasIssues = protectedIssueCount > 0 || lockedMissingCount > 0;

  return (
    <div
      className={cn(
        'mt-3 rounded-xl border px-3 py-2 text-xs leading-5',
        hasIssues
          ? 'border-amber-400/35 bg-amber-500/12 text-amber-900'
          : 'border-emerald-400/30 bg-emerald-500/10 text-emerald-800'
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        {hasIssues ? <AlertCircle className="h-4 w-4 shrink-0" /> : <CheckCircle2 className="h-4 w-4 shrink-0" />}
        <span className="font-black uppercase tracking-[0.14em]">{title}</span>
        <span className="rounded-full border border-current/20 px-2 py-0.5 font-bold">
          {hasIssues ? `${protectedIssueCount + lockedMissingCount} issue${protectedIssueCount + lockedMissingCount === 1 ? '' : 's'}` : 'Pass'}
        </span>
      </div>

      {audit.protectedSyntax.status === 'mismatch' ? (
        <div className="mt-2 space-y-1">
          {audit.protectedSyntax.missing.length > 0 ? (
            <div>
              <span className="font-bold">Missing syntax:</span>{' '}
              {audit.protectedSyntax.missing.map(formatReviewAuditItem).join(', ')}
            </div>
          ) : null}
          {audit.protectedSyntax.unexpected.length > 0 ? (
            <div>
              <span className="font-bold">Unexpected syntax:</span>{' '}
              {audit.protectedSyntax.unexpected.map(formatReviewAuditItem).join(', ')}
            </div>
          ) : null}
          {audit.protectedSyntax.lineBreakMismatch ? (
            <div>
              <span className="font-bold">Line breaks:</span> source {audit.protectedSyntax.sourceLineBreaks.length}, target {audit.protectedSyntax.targetLineBreaks.length}
            </div>
          ) : null}
        </div>
      ) : null}

      {lockedMissingCount > 0 ? (
        <div className="mt-2">
          <span className="font-bold">Locked glossary missing:</span>{' '}
          {audit.glossaryAudit.lockedMissing
            .map((entry) => `${entry.englishTerm} -> ${entry.vietnameseTerm}`)
            .join('; ')}
        </div>
      ) : null}

      {audit.glossaryAudit.referenceMatched.length > 0 ? (
        <div className="mt-2 text-current/75">
          <span className="font-bold">Reference terms:</span>{' '}
          {audit.glossaryAudit.referenceMatched
            .slice(0, 4)
            .map((entry) => `${entry.englishTerm} -> ${entry.vietnameseTerm}`)
            .join('; ')}
        </div>
      ) : null}

      {audit.lint.length > 0 ? (
        <div role="group" className="mt-2 border-t border-current/15 pt-2 text-amber-900" aria-label="Style checks">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold">Style checks ({audit.lint.length}):</span>
            {lintFix && audit.lint.filter((issue) => issue.fixed !== undefined).length > 1 ? (
              <button
                type="button"
                disabled={lintFix.disabled}
                onClick={() => lintFix.apply(applyTranslationLintFixes(lintFix.sourceText, lintFix.targetText))}
                aria-label={`Fix all ${audit.lint.filter((issue) => issue.fixed !== undefined).length} style issues`}
                className="rounded-full border border-amber-500/40 bg-background/70 px-2 py-0.5 font-bold transition-colors hover:bg-amber-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40 disabled:cursor-not-allowed disabled:opacity-60"
              >
                Fix all
              </button>
            ) : null}
          </div>
          <ul className="mt-1 space-y-1">
            {audit.lint.map((issue) => (
              <li key={issue.code} className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1">{issue.message}</span>
                {lintFix && issue.fixed !== undefined ? (
                  <button
                    type="button"
                    disabled={lintFix.disabled}
                    onClick={() => lintFix.apply(issue.fixed ?? lintFix.targetText)}
                    aria-label={`Fix: ${issue.message}`}
                    className="rounded-full border border-amber-500/40 bg-background/70 px-2 py-0.5 font-bold transition-colors hover:bg-amber-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    Fix
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function renderWhyThisScore(suggestion: WorkspaceSuggestion, splitWarnings: { qualityWarnings: string[]; operationalWarnings: string[] }) {
  const scorePercent = getSuggestionScorePercent(suggestion);
  const isNotScored = isSuggestionNotScored(suggestion);
  const notScoredReason = getSuggestionNotScoredReason(suggestion);
  const hardBlockers = getSuggestionHardBlockers(suggestion);
  const timingItems = [
    suggestion.contextBuildMs !== undefined ? `Context ${formatScoreTraceMs(suggestion.contextBuildMs)}` : null,
    suggestion.ragOnlyMs !== undefined ? `RAG ${formatScoreTraceMs(suggestion.ragOnlyMs)}` : null,
    suggestion.llmEvalMs !== undefined ? `LLM ${formatScoreTraceMs(suggestion.llmEvalMs)}` : null,
    suggestion.retryMs !== undefined ? `Retry ${formatScoreTraceMs(suggestion.retryMs)}` : null,
  ].filter((item): item is string => Boolean(item));
  const hasScoreMetadata =
    isNotScored ||
    scorePercent !== null ||
    suggestion.qualityVerdict ||
    suggestion.autoApproveEligible !== undefined ||
    hardBlockers.length > 0 ||
    suggestion.scoreReasoning ||
    suggestion.ragEvidenceSummary ||
    splitWarnings.qualityWarnings.length > 0 ||
    splitWarnings.operationalWarnings.length > 0 ||
    suggestion.modelName ||
    suggestion.evaluationVersion ||
    suggestion.ragTrustLevel ||
    suggestion.contextCompleteness ||
    suggestion.contextProfile ||
    suggestion.evaluationMode ||
    suggestion.evaluationJobId ||
    suggestion.qualityFallbackReason ||
    timingItems.length > 0;

  if (!hasScoreMetadata) return null;

  return (
    <details className="mt-3 rounded-lg border border-border bg-card/90 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
      <summary className="cursor-pointer select-none font-black uppercase tracking-[0.14em] text-foreground">
        {isNotScored ? 'Why not scored?' : 'Why this score?'}
      </summary>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <div className="rounded-lg border border-border bg-background px-3 py-2">
          <div className="font-black uppercase tracking-[0.14em] text-foreground">Verdict</div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {isNotScored ? (
              <span className="rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 font-black text-slate-700">
                Not scored
              </span>
            ) : null}
            {scorePercent !== null ? (
              <span className={cn('rounded-full border px-2 py-0.5 font-black', getSuggestionScoreBadgeClass(scorePercent))}>
                {Math.round(scorePercent)}/100
              </span>
            ) : null}
            {suggestion.qualityVerdict ? (
              <span className="rounded-full border border-border bg-muted px-2 py-0.5 font-bold text-foreground">
                {formatTraceToken(suggestion.qualityVerdict)}
              </span>
            ) : null}
            {suggestion.autoApproveEligible !== undefined ? (
              <span className={cn(
                'rounded-full border px-2 py-0.5 font-bold',
                suggestion.autoApproveEligible
                  ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700'
                  : 'border-amber-500/25 bg-amber-500/10 text-amber-800'
              )}>
                {suggestion.autoApproveEligible ? 'Eligible' : 'Not eligible'}
              </span>
            ) : null}
          </div>
          {isNotScored && notScoredReason ? (
            <div className="mt-2 text-amber-800">Retry needed: {notScoredReason}</div>
          ) : null}
          {suggestion.scoreReasoning ? (
            <div className="mt-2 text-foreground/80">{suggestion.scoreReasoning}</div>
          ) : null}
        </div>

        <div className="rounded-lg border border-border bg-background px-3 py-2">
          <div className="font-black uppercase tracking-[0.14em] text-foreground">Hard blockers</div>
          {hardBlockers.length > 0 ? (
            <ul className="mt-2 space-y-1 text-rose-700">
              {hardBlockers.map((blocker) => (
                <li key={blocker}>- {blocker}</li>
              ))}
            </ul>
          ) : (
            <div className="mt-2 text-emerald-700">None recorded.</div>
          )}
        </div>

        <div className="rounded-lg border border-border bg-background px-3 py-2">
          <div className="font-black uppercase tracking-[0.14em] text-foreground">RAG evidence</div>
          <div className="mt-2 space-y-1">
            {suggestion.ragTrustLevel ? <div><span className="font-bold">Trust:</span> {formatTraceToken(suggestion.ragTrustLevel)}</div> : null}
            {suggestion.contextCompleteness ? <div><span className="font-bold">Completeness:</span> {formatTraceToken(suggestion.contextCompleteness)}</div> : null}
            {suggestion.contextProfile ? <div><span className="font-bold">Profile:</span> {formatTraceToken(suggestion.contextProfile)}</div> : null}
            {suggestion.ragEvidenceSummary ? (
              <div><span className="font-bold">Evidence:</span> {suggestion.ragEvidenceSummary}</div>
            ) : (
              <div className="text-muted-foreground">No concise evidence summary recorded.</div>
            )}
          </div>
        </div>

        <div className="rounded-lg border border-border bg-background px-3 py-2">
          <div className="font-black uppercase tracking-[0.14em] text-foreground">Warnings</div>
          {splitWarnings.qualityWarnings.length > 0 ? (
            <div className="mt-2 text-amber-800">
              <span className="font-bold">Quality:</span>{' '}
              {splitWarnings.qualityWarnings.map(formatEvidenceWarning).join(' ')}
            </div>
          ) : null}
          {splitWarnings.operationalWarnings.length > 0 ? (
            <div className="mt-2 text-slate-600">
              <span className="font-bold">Operational:</span>{' '}
              {splitWarnings.operationalWarnings.map(formatEvidenceWarning).join(' ')}
            </div>
          ) : null}
          {splitWarnings.qualityWarnings.length === 0 && splitWarnings.operationalWarnings.length === 0 ? (
            <div className="mt-2 text-emerald-700">None recorded.</div>
          ) : null}
        </div>

        <div className="rounded-lg border border-border bg-background px-3 py-2 md:col-span-2">
          <div className="font-black uppercase tracking-[0.14em] text-foreground">Timing</div>
          <div className="mt-2 flex flex-wrap gap-2 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
            {suggestion.evaluationMode ? <span>Mode: {suggestion.evaluationMode}</span> : null}
            {suggestion.thinkingEnabled !== undefined ? <span>Thinking: {suggestion.thinkingEnabled ? 'on' : 'off'}</span> : null}
            {suggestion.modelName ? <span>Model: {suggestion.modelName}</span> : null}
            {suggestion.evaluationJobId ? (
              <a
                href={`/ai-tasks?jobId=${encodeURIComponent(suggestion.evaluationJobId)}`}
                className="inline-flex items-center gap-1 text-blue-700 underline-offset-2 hover:underline"
                title="Open the persisted AI Task evidence for this score"
              >
                Task: {suggestion.evaluationJobId}
                <ExternalLink className="h-3 w-3" />
              </a>
            ) : null}
            {suggestion.evaluationRunCircuitKey ? <span>Run: {suggestion.evaluationRunCircuitKey}</span> : null}
            {suggestion.evaluationJobCreatedAt ? <span>Task queued: {formatUpdatedAt(suggestion.evaluationJobCreatedAt)}</span> : null}
            {suggestion.evaluationVersion ? <span>Eval: {suggestion.evaluationVersion}</span> : null}
            {timingItems.map((item) => <span key={item}>{item}</span>)}
            {suggestion.qualityFallbackReason ? <span>Fallback: {suggestion.qualityFallbackReason}</span> : null}
            {suggestion.deepEvaluateReason ? <span>{suggestion.deepEvaluateReason}</span> : null}
          </div>
        </div>
      </div>
    </details>
  );
}

function getContextCompletenessLabel(value: WorkspaceSuggestion['contextCompleteness']): string | null {
  switch (value) {
    case 'complete':
      return 'Context complete';
    case 'degraded_safe':
      return 'Context degraded but safe';
    case 'degraded_review_required':
      return 'Context degraded: review required';
    default:
      return null;
  }
}

function getWorkspaceOptionKey(option: Pick<WorkspaceSuggestion, 'id' | 'optionKey' | 'kind' | 'rawId'>): string {
  if (option.optionKey) return option.optionKey;
  if (option.kind === 'history' || option.id < 0) return `history:${Math.abs(option.rawId ?? option.id)}`;
  return `suggestion:${option.rawId ?? option.id}`;
}

function getWorkspaceOptionOriginLabel(option: Pick<WorkspaceSuggestion, 'source' | 'kind' | 'editSource' | 'createdBy' | 'sourceLabel'>): string {
  const source = option.source;
  const editSource = (option.editSource ?? '').toLowerCase();
  const createdBy = (option.createdBy ?? '').toLowerCase();
  const existingLabel = option.sourceLabel?.trim();

  if (option.kind === 'history') return 'Version History';
  if (source === 'ai') return 'AI suggestion';
  if (source === 'tm') return 'Translation Memory';
  if (editSource.includes('import') || createdBy.includes('import') || existingLabel?.toLowerCase() === 'upload') {
    return 'Imported draft';
  }
  if (existingLabel && !/^version\s+\d+$/i.test(existingLabel)) {
    if (existingLabel === 'Human Draft') return 'Manual';
    if (existingLabel === 'AI Suggestion') return 'AI suggestion';
    if (existingLabel === 'Approved') return 'Manual';
    return existingLabel;
  }
  return 'Manual';
}

function getWorkspaceOptionOriginBadgeClass(label: string): string {
  if (label === 'AI suggestion') return 'border border-blue-500/30 bg-blue-500/10 text-blue-700';
  if (label === 'Translation Memory') return 'border border-fuchsia-500/30 bg-fuchsia-500/10 text-fuchsia-700';
  if (label === 'Imported draft') return 'border border-cyan-400/35 bg-cyan-500/12 text-cyan-800';
  if (label === 'Version History') return 'border border-violet-400/35 bg-violet-500/12 text-violet-700';
  if (label === 'Approved') return 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-700';
  return 'border border-amber-500/30 bg-amber-500/10 text-amber-800';
}

function getWorkspaceOptionTextKey(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

function withWorkspaceOptionOriginLabels(options: WorkspaceSuggestion[]): WorkspaceSuggestion[] {
  const labelsByText = new Map<string, string[]>();

  for (const option of options) {
    const textKey = getWorkspaceOptionTextKey(option.suggestedText ?? option.text ?? '');
    if (!textKey) continue;
    const labels = labelsByText.get(textKey) ?? [];
    const primaryLabel = getWorkspaceOptionOriginLabel(option);
    for (const label of [primaryLabel, ...(option.originLabels ?? [])]) {
      if (label && !labels.includes(label)) {
        labels.push(label);
      }
    }
    labelsByText.set(textKey, labels);
  }

  return options.map((option) => {
    const textKey = getWorkspaceOptionTextKey(option.suggestedText ?? option.text ?? '');
    const labels = labelsByText.get(textKey);
    return {
      ...option,
      originLabels: labels && labels.length > 0 ? labels : [getWorkspaceOptionOriginLabel(option)],
    };
  });
}

function getQueueCompletionRefreshKey(task: Pick<QueueCompletionTask, 'taskKind' | 'translationId' | 'suggestionId' | 'jobId'>): string {
  return `${task.taskKind}:${task.translationId}:${task.suggestionId ?? 'none'}:${task.jobId ?? 'no-job'}`;
}

function shouldRefreshOptionsForQueueTask(taskKind: QueueCompletionTask['taskKind']): boolean {
  return taskKind === 'generation' || taskKind === 'evaluation' || taskKind === 'batch_translate' || taskKind === 'unknown';
}

function isQueueItemBusy(item: QueueStatusItem | null | undefined): boolean {
  return item?.state === 'queued' || item?.state === 'generating';
}

function isEvaluationQueueItemBusy(item: QueueStatusItem | null | undefined): boolean {
  return item?.taskKind === 'evaluation' && isQueueItemBusy(item);
}

function isGenerationQueueItemBusy(item: QueueStatusItem | null | undefined): boolean {
  return item?.taskKind === 'generation' && isQueueItemBusy(item);
}

function readQueueProgress(progress: unknown): { stage: string | null; completed: number | null; total: number | null } {
  if (!progress || typeof progress !== 'object' || Array.isArray(progress)) {
    return { stage: null, completed: null, total: null };
  }

  const record = progress as { stage?: unknown; completed?: unknown; total?: unknown };
  const completed = Number(record.completed);
  const total = Number(record.total);
  return {
    stage: typeof record.stage === 'string' ? record.stage : null,
    completed: Number.isFinite(completed) ? completed : null,
    total: Number.isFinite(total) ? total : null,
  };
}

function getEvaluationQueueLabel(item: QueueStatusItem | null | undefined): string | null {
  if (!item || item.taskKind !== 'evaluation') return null;
  if (item.state === 'queued') return 'Evaluation Queued';
  if (item.state !== 'generating') return null;

  const progress = readQueueProgress(item.progress);
  if (
    progress.stage === 'recording_scores' &&
    progress.completed !== null &&
    progress.total !== null &&
    progress.total > 0
  ) {
    return `Evaluating option ${Math.min(progress.completed + 1, progress.total)}/${progress.total}`;
  }
  if (progress.stage === 'evaluating_options_batch' && progress.total !== null && progress.total > 0) {
    return `Evaluating ${progress.total} options`;
  }
  return 'Evaluating';
}

function getQueueStatusLabel(item: QueueStatusItem | null | undefined): string | null {
  if (!item) return null;
  if (item.taskKind === 'evaluation') return getEvaluationQueueLabel(item);
  if (item.taskKind === 'batch_translate') {
    return item.state === 'queued' ? 'Translation Queued' : item.state === 'generating' ? 'Translating' : null;
  }
  if (item.taskKind === 'generation') {
    return item.state === 'queued' ? 'Generation Queued' : item.state === 'generating' ? 'Generating' : null;
  }
  return item.state === 'queued' ? 'Queued' : item.state === 'generating' ? 'Processing' : null;
}

function normalizeQueueSuggestionId(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  return Number.isInteger(value) && value > 0 ? value : null;
}

function getWorkspaceRowQueueState(item: QueueStatusItem | null): WorkspaceRowAiQueueState | undefined {
  if (!item) return undefined;
  if (item.state === 'completed') return 'idle';
  if (item.taskKind === 'evaluation' && item.state === 'generating') return 'evaluating';
  return item.state;
}

function normalizeWorkspaceOption(option: WorkspaceSuggestion): WorkspaceSuggestion {
  const kind = option.kind ?? (option.id < 0 ? 'history' : 'suggestion');
  const rawId = option.rawId ?? Math.abs(option.id);
  const now = new Date().toISOString();
  const suggestedText = typeof option.suggestedText === 'string' ? option.suggestedText : option.text ?? '';
  const source = option.source ?? (kind === 'history' ? 'history' : 'human');
  const normalizedOption = {
    ...option,
    source,
    kind,
  };
  const sourceLabel = getWorkspaceOptionOriginLabel(normalizedOption);
  return {
    ...option,
    id: Number.isInteger(option.id) ? option.id : -Date.now(),
    kind,
    rawId,
    optionKey: option.optionKey ?? `${kind}:${rawId}`,
    suggestedText,
    text: option.text ?? suggestedText,
    source,
    sourceLabel,
    originLabels: option.originLabels?.length ? option.originLabels : [sourceLabel],
    status: option.status ?? 'ready',
    errorMessage: option.errorMessage ?? null,
    completedAt: option.completedAt ?? null,
    createdBy: option.createdBy ?? 'system',
    createdAt: option.createdAt ?? now,
    updatedAt: option.updatedAt ?? option.createdAt ?? now,
  };
}

function areWorkspaceSuggestionsEquivalent(left: WorkspaceSuggestion, right: WorkspaceSuggestion): boolean {
  return (
    left.id === right.id &&
    left.rawId === right.rawId &&
    getWorkspaceOptionKey(left) === getWorkspaceOptionKey(right) &&
    left.kind === right.kind &&
    left.translationId === right.translationId &&
    left.suggestedText === right.suggestedText &&
    left.text === right.text &&
    left.source === right.source &&
    left.sourceLabel === right.sourceLabel &&
    JSON.stringify(left.originLabels ?? []) === JSON.stringify(right.originLabels ?? []) &&
    left.status === right.status &&
    left.errorMessage === right.errorMessage &&
    left.completedAt === right.completedAt &&
    left.createdBy === right.createdBy &&
    left.createdAt === right.createdAt &&
    left.updatedAt === right.updatedAt &&
    left.score === right.score &&
    left.scorePercent === right.scorePercent &&
    left.absoluteScore === right.absoluteScore &&
    left.relativeRank === right.relativeRank &&
    left.qualityVerdict === right.qualityVerdict &&
    left.scoreReasoning === right.scoreReasoning &&
    left.scoreRank === right.scoreRank &&
    left.isRecommended === right.isRecommended &&
    JSON.stringify(left.riskFlags ?? []) === JSON.stringify(right.riskFlags ?? []) &&
    left.languageStatus === right.languageStatus &&
    left.formatStatus === right.formatStatus &&
    left.autoApproveEligible === right.autoApproveEligible &&
    left.autoApproveBlockedReason === right.autoApproveBlockedReason &&
    left.evaluationVersion === right.evaluationVersion &&
    left.promptHash === right.promptHash &&
    left.modelName === right.modelName &&
    left.contextPackHash === right.contextPackHash &&
    left.evaluatedAt === right.evaluatedAt &&
    left.isScoreStale === right.isScoreStale
  );
}

function upsertWorkspaceOption(options: WorkspaceSuggestion[], option: WorkspaceSuggestion): WorkspaceSuggestion[] {
  const optionKey = getWorkspaceOptionKey(option);
  const existingIndex = options.findIndex((existing) => getWorkspaceOptionKey(existing) === optionKey);

  if (existingIndex === 0 && areWorkspaceSuggestionsEquivalent(options[0], option)) {
    return options;
  }

  return [option, ...options.filter((existing) => getWorkspaceOptionKey(existing) !== optionKey)];
}

function normalizeDisplayStatus(value: unknown): WorkspaceDisplayStatus {
  return value === 'not_translated' ||
    value === 'draft' ||
    value === 'ai_suggested' ||
    value === 'needs_review' ||
    value === 'approved' ||
    value === 'rejected'
    ? value
    : 'not_translated';
}

function isWorkspaceOptionApproved(detail: WorkspaceDetail | null, option: WorkspaceSuggestion | null | undefined): boolean {
  if (!detail || !option) return false;
  return (
    normalizeDisplayStatus(detail.displayStatus) === 'approved' &&
    (detail.vietnameseText ?? '').trim().length > 0 &&
    (detail.vietnameseText ?? '').trim() === (option.suggestedText ?? '').trim()
  );
}

const statusMeta: Record<
  TranslationStatus,
  {
    label: string;
    badgeClassName: string;
  }
> = {
  pending: {
    label: 'Pending',
    badgeClassName: 'border-slate-500/40 bg-slate-500/10 text-slate-700',
  },
  ai_translated: {
    label: 'AI Suggested',
    badgeClassName: 'border-blue-500/30 bg-blue-500/12 text-blue-700',
  },
  human_edited: {
    label: 'Human Edited',
    badgeClassName: 'border-amber-500/30 bg-amber-500/12 text-amber-800',
  },
  approved: {
    label: 'Approved',
    badgeClassName: 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700',
  },
  rejected: {
    label: 'Rejected',
    badgeClassName: 'border-rose-500/30 bg-rose-500/12 text-rose-700',
  },
  needs_review: {
    label: 'Needs Review',
    badgeClassName: 'border-orange-500/30 bg-orange-500/12 text-orange-700',
  },
};

const displayStatusMeta: Record<
  WorkspaceDisplayStatus,
  {
    label: string;
    badgeClassName: string;
    panelClassName: string;
  }
> = {
  not_translated: {
    label: 'Not Translated',
    badgeClassName: 'border-slate-500/40 bg-slate-500/12 text-slate-700',
    panelClassName: 'border-slate-500/30 bg-slate-500/10 text-slate-700',
  },
  draft: {
    label: 'Draft',
    badgeClassName: 'border-amber-400/40 bg-amber-500/15 text-amber-800',
    panelClassName: 'border-amber-400/35 bg-amber-500/12 text-amber-800',
  },
  ai_suggested: {
    label: 'AI Suggested',
    badgeClassName: 'border-indigo-400/40 bg-indigo-500/15 text-indigo-700',
    panelClassName: 'border-indigo-400/35 bg-indigo-500/12 text-indigo-700',
  },
  needs_review: {
    label: 'Needs Review',
    badgeClassName: 'border-orange-400/40 bg-orange-500/15 text-orange-800',
    panelClassName: 'border-orange-400/35 bg-orange-500/12 text-orange-800',
  },
  approved: {
    label: 'Approved',
    badgeClassName: 'border-emerald-400/45 bg-emerald-500/15 text-emerald-700',
    panelClassName: 'border-emerald-400/35 bg-emerald-500/12 text-emerald-700',
  },
  rejected: {
    label: 'Rejected',
    badgeClassName: 'border-rose-400/45 bg-rose-500/15 text-rose-700',
    panelClassName: 'border-rose-400/35 bg-rose-500/12 text-rose-700',
  },
};

function getStatusLabel(status: WorkspaceFilter | TranslationStatus | WorkspaceDisplayStatus): string {
  if (status === 'all') return 'All';
  if (status in displayStatusMeta) return displayStatusMeta[status as WorkspaceDisplayStatus].label;
  return statusMeta[status as TranslationStatus]?.label ?? status;
}

function getSourceFilterLabel(sourceFilter: WorkspaceSourceFilter): string {
  if (sourceFilter === 'changed') return 'Source Changed';
  if (sourceFilter === 'missing') return 'Source Missing';
  if (sourceFilter === 'active') return 'Active Sources';
  if (sourceFilter === 'new') return 'New Source Import';
  if (sourceFilter === 'target_new') return 'New Target Upload';
  if (sourceFilter === 'target_changed') return 'Target Changed';
  if (sourceFilter === 'target_candidate_added') return 'Upload Candidate Added';
  if (sourceFilter === 'target_unchanged') return 'Target Unchanged';
  return 'All Sources';
}

const aiScoreFilterOptions: WorkspaceAiScoreFilter[] = [
  'all',
  'evaluated',
  'pending',
  'high_confidence',
  'low_confidence',
];

function getAiScoreFilterLabel(filter: WorkspaceAiScoreFilter): string {
  switch (filter) {
    case 'all':
      return 'All AI Scores';
    case 'evaluated':
      return 'Evaluated (Has Score)';
    case 'pending':
      return 'Pending (No Score)';
    case 'high_confidence':
      return 'High Confidence (>= 85)';
    case 'low_confidence':
      return 'Low Confidence (< 85)';
    default:
      return filter;
  }
}

function getDisplayStatusMeta(status: unknown) {
  return displayStatusMeta[normalizeDisplayStatus(status)];
}

function formatUpdatedAt(value: string | null | undefined): string {
  if (!value) return 'Unknown';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unknown' : date.toLocaleString();
}

function getErrorMessageFromPayload(payload: { error?: { message?: string } } | undefined, fallback: string): string {
  return payload?.error?.message || fallback;
}

function formatPackLabel(value: string | null | undefined): string {
  return getPackDisplayName(value) || value || 'BASE_GAME';
}

type SourceGlossaryMatch = {
  id?: number;
  englishTerm: string;
  vietnameseTerm: string;
  rulesContext: string | null;
  isLocked?: boolean;
} & GlossaryMatchRule;

type GlossaryListResponse = {
  success: boolean;
  data?: SourceGlossaryMatch[];
  error?: { message?: string };
};

type HighlightRange = {
  start: number;
  end: number;
  kind: 'placeholder' | 'tag' | 'sims_literal' | 'url' | 'line_break' | 'glossary';
  title?: string;
  insertText: string;
  displayText?: string;
  ariaLabel: string;
};

type HighlightGlossarySide = 'source' | 'target';

type DiffPart = {
  kind: 'same' | 'added' | 'removed';
  text: string;
};

function formatLineBreakChip(value: string): string {
  if (/^(?:\\n)+$/.test(value)) return value;
  const newlineCount = value.match(/\r\n|\n|\r/g)?.length ?? 1;
  return '\\n'.repeat(newlineCount);
}

function buildSourceHighlightRanges(
  text: string,
  glossaryMatches: SourceGlossaryMatch[] = [],
  glossarySide: HighlightGlossarySide = 'source'
): HighlightRange[] {
  const ranges: HighlightRange[] = findWorkspaceProtectedRanges(text).map((range) => {
    const value = text.slice(range.start, range.end);
    return {
      ...range,
      insertText: value,
      displayText: range.kind === 'line_break' ? formatLineBreakChip(value) : undefined,
      ariaLabel:
        range.kind === 'line_break'
          ? `Insert line break ${formatLineBreakChip(value)}`
          : `Insert protected syntax ${value}`,
    };
  });

  const blockedRanges: WorkspaceTextRange[] = [...ranges];
  const getGlossaryDisplayTerm = (match: SourceGlossaryMatch) =>
    glossarySide === 'target' ? match.vietnameseTerm : match.englishTerm;
  const sortedGlossaryMatches = [...glossaryMatches].sort((left, right) => {
    return getGlossaryDisplayTerm(right).length - getGlossaryDisplayTerm(left).length;
  });
  for (const match of sortedGlossaryMatches) {
    const term = getGlossaryDisplayTerm(match).trim();
    if (term.length < 2) continue;

    // Highlights follow the entry's matching rules: source variants, exclusions and case, or accepted target variants.
    const termRanges =
      glossarySide === 'source'
        ? findSourceTermRanges(text, term, match, blockedRanges)
        : findTargetTermRanges(
            text,
            term,
            match.acceptVariants?.filter((variant) => variant.trim().length >= 2),
            blockedRanges
          );
    for (const termRange of termRanges) {
      ranges.push({
        ...termRange,
        kind: 'glossary',
        title: `${match.englishTerm} -> ${match.vietnameseTerm}${match.rulesContext ? ` | ${match.rulesContext}` : ''}`,
        insertText: match.vietnameseTerm,
        ariaLabel:
          glossarySide === 'target'
            ? `Insert glossary translation ${match.vietnameseTerm}`
            : `Insert glossary term ${match.englishTerm} as ${match.vietnameseTerm}`,
      });
      blockedRanges.push(termRange);
    }
  }

  return ranges.sort((a, b) => a.start - b.start || a.end - b.end);
}

function getMatchedGlossaryEntriesForText(
  text: string,
  glossaryMatches: SourceGlossaryMatch[] = []
): SourceGlossaryMatch[] {
  if (!text.trim() || glossaryMatches.length === 0) return [];
  // Same rules as the server matcher (variants, exclusions, case), with protected syntax masked out.
  let maskedText = text;
  for (const range of findWorkspaceProtectedRanges(text)) {
    maskedText = maskedText.slice(0, range.start) + ' '.repeat(range.end - range.start) + maskedText.slice(range.end);
  }
  return glossaryMatches.filter((entry) => {
    const term = entry.englishTerm?.trim();
    if (!term || term.length <= 1) return false;
    return sourceHasTerm(term, maskedText, entry);
  });
}

function getSourceHighlightClassName(kind: HighlightRange['kind']): string {
  if (kind === 'placeholder') {
    return 'border-blue-300 bg-blue-50 text-blue-800';
  }
  if (kind === 'tag') {
    return 'border-violet-300 bg-violet-50 text-violet-800';
  }
  if (kind === 'sims_literal' || kind === 'url') {
    return 'border-amber-300 bg-amber-50 text-amber-900';
  }
  if (kind === 'line_break') {
    return 'border-sky-300 bg-sky-50 text-sky-900';
  }
  return 'border-emerald-300 bg-emerald-50 text-emerald-900 underline decoration-emerald-500/45 underline-offset-2';
}

function renderSourceText(
  text: string,
  glossaryMatches: SourceGlossaryMatch[] = [],
  onInsert?: (value: string) => void,
  options: { glossarySide?: HighlightGlossarySide; keyPrefix?: string } = {}
) {
  const ranges = buildSourceHighlightRanges(text, glossaryMatches, options.glossarySide ?? 'source');
  if (ranges.length === 0) return text;

  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  const keyPrefix = options.keyPrefix ?? 'source';

  ranges.forEach((range, index) => {
    if (range.start > cursor) {
      nodes.push(<span key={`${keyPrefix}-text-${index}-${cursor}`}>{text.slice(cursor, range.start)}</span>);
    }

    const highlightedText = range.displayText ?? text.slice(range.start, range.end);
    const className = cn(
      'inline-flex rounded-md border px-1.5 py-0.5 align-baseline font-mono text-[0.92em] font-semibold leading-snug',
      onInsert ? 'cursor-copy transition hover:border-blue-400/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring' : '',
      getSourceHighlightClassName(range.kind)
    );
    nodes.push(
      onInsert ? (
        <button
          key={`${keyPrefix}-highlight-${index}-${range.start}`}
          type="button"
          title={range.title ?? range.ariaLabel}
          aria-label={range.ariaLabel}
          className={className}
          onClick={() => onInsert(range.insertText)}
        >
          {highlightedText}
        </button>
      ) : (
        <span
          key={`${keyPrefix}-highlight-${index}-${range.start}`}
          title={range.title}
          className={className}
        >
          {highlightedText}
        </span>
      )
    );
    cursor = range.end;
  });

  if (cursor < text.length) {
    nodes.push(<span key={`${keyPrefix}-text-tail-${cursor}`}>{text.slice(cursor)}</span>);
  }

  return nodes;
}

function tokenizeForDiff(text: string): string[] {
  return text.match(/\s+|[^\s]+/g) ?? [];
}

function mergeDiffParts(parts: DiffPart[]): DiffPart[] {
  const merged: DiffPart[] = [];
  for (const part of parts) {
    const previous = merged.at(-1);
    if (previous?.kind === part.kind) {
      previous.text += part.text;
    } else {
      merged.push({ ...part });
    }
  }
  return merged;
}

function buildTextDiff(previous: string, current: string): { previous: DiffPart[]; current: DiffPart[] } {
  if (previous === current) {
    return {
      previous: [{ kind: 'same', text: previous }],
      current: [{ kind: 'same', text: current }],
    };
  }

  const previousTokens = tokenizeForDiff(previous);
  const currentTokens = tokenizeForDiff(current);
  if (previousTokens.length * currentTokens.length > 40000) {
    return {
      previous: [{ kind: 'removed', text: previous }],
      current: [{ kind: 'added', text: current }],
    };
  }

  const dp = Array.from({ length: previousTokens.length + 1 }, () =>
    Array<number>(currentTokens.length + 1).fill(0)
  );

  for (let i = previousTokens.length - 1; i >= 0; i -= 1) {
    for (let j = currentTokens.length - 1; j >= 0; j -= 1) {
      dp[i][j] =
        previousTokens[i] === currentTokens[j]
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const previousParts: DiffPart[] = [];
  const currentParts: DiffPart[] = [];
  let i = 0;
  let j = 0;

  while (i < previousTokens.length && j < currentTokens.length) {
    if (previousTokens[i] === currentTokens[j]) {
      previousParts.push({ kind: 'same', text: previousTokens[i] });
      currentParts.push({ kind: 'same', text: currentTokens[j] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      previousParts.push({ kind: 'removed', text: previousTokens[i] });
      i += 1;
    } else {
      currentParts.push({ kind: 'added', text: currentTokens[j] });
      j += 1;
    }
  }

  while (i < previousTokens.length) {
    previousParts.push({ kind: 'removed', text: previousTokens[i] });
    i += 1;
  }
  while (j < currentTokens.length) {
    currentParts.push({ kind: 'added', text: currentTokens[j] });
    j += 1;
  }

  return {
    previous: mergeDiffParts(previousParts),
    current: mergeDiffParts(currentParts),
  };
}

function renderDiffText(
  parts: DiffPart[],
  glossaryMatches: SourceGlossaryMatch[] = [],
  onInsert?: (value: string) => void
) {
  return parts.map((part, index) => {
    if (part.kind === 'removed') {
      return (
        <span key={`diff-removed-${index}`} className="rounded-md bg-rose-100 px-1 text-rose-900 line-through decoration-rose-500/70">
          {renderSourceText(part.text, glossaryMatches, onInsert)}
        </span>
      );
    }
    if (part.kind === 'added') {
      return (
        <span key={`diff-added-${index}`} className="rounded-md bg-emerald-100 px-1 text-emerald-950">
          {renderSourceText(part.text, glossaryMatches, onInsert)}
        </span>
      );
    }
    return <span key={`diff-same-${index}`}>{renderSourceText(part.text, glossaryMatches, onInsert)}</span>;
  });
}

function buildResolvedFocusScopedHref(
  pathname: string,
  currentSearchParams: string,
  item: WorkspaceListItemHook & { projectId?: string | null; projectKind?: ProjectKind | null }
): string {
  const currentParams = new URLSearchParams(currentSearchParams);
  const params = new URLSearchParams();
  const workspaceKind = item.projectKind ?? (currentParams.get('kind') as ProjectKind | null);
  const projectId = item.projectId ?? currentParams.get('projectId');
  const fileId = item.fileId ?? currentParams.get('fileId');

  if (workspaceKind === 'vanilla' || workspaceKind === 'mod') {
    params.set('kind', workspaceKind);
  }
  if (projectId) {
    params.set('projectId', projectId);
  }
  if (fileId) {
    params.set('fileId', fileId);
  }
  if (workspaceKind === 'vanilla') {
    const pack = item.sourceScopeKind === 'pack'
      ? item.sourceScopeKey
      : item.dlcTag || item.entryPack || currentParams.get('packs');
    if (pack) {
      params.set('packs', pack);
    }
  }

  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

function hasWorkspaceFocusTarget(searchParamsValue: string): boolean {
  const params = new URLSearchParams(searchParamsValue);
  return (
    params.has('focusTranslationId') ||
    params.has('translationId') ||
    params.has('focusInstanceId') ||
    params.has('instanceId')
  );
}

function getWorkspaceFocusSourceLabel(source: string | null): string {
  if (source === 'glossary_review') {
    return 'Glossary Review';
  }
  return 'AI Tasks';
}

async function readJsonResponse<T>(response: Response, context: string): Promise<T> {
  const contentType = response.headers.get('content-type') ?? '';
  const rawBody = await response.text();

  if (!contentType.toLowerCase().includes('application/json')) {
    console.error('Server returned non-JSON response', {
      context,
      status: response.status,
      contentType,
      bodyPreview: rawBody.slice(0, 1000),
    });
    throw new Error(`Server Error (${response.status}): received non-JSON response from ${context}.`);
  }

  try {
    return JSON.parse(rawBody) as T;
  } catch (error) {
    console.error('Server returned invalid JSON payload', {
      context,
      status: response.status,
      parseError: error instanceof Error ? error.message : String(error),
      bodyPreview: rawBody.slice(0, 1000),
    });
    throw new Error(`Server Error (${response.status}): received invalid JSON response from ${context}.`);
  }
}

function WorkspacePageContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchParamsKey = searchParams.toString();
  const openingWorkspaceFocus = useMemo(() => hasWorkspaceFocusTarget(searchParamsKey), [searchParamsKey]);
  const [listRefreshToken, setListRefreshToken] = useState(0);
  const [detailRefreshToken, setDetailRefreshToken] = useState(0);
  const [suggestionsRefreshToken, setSuggestionsRefreshToken] = useState(0);
  const [focusedExternalItem, setFocusedExternalItem] = useState<WorkspaceListItemHook | null>(null);
  const [highlightedExternalRowId, setHighlightedExternalRowId] = useState<string | null>(null);
  const {
    optionsLoading,
    optionsError,
    workspaceKind,
    setWorkspaceKind,
    projects: projectOptions,
    availableFiles: fileOptions,
    selectedProjectId,
    setSelectedProjectId,
    selectedFileId,
    setSelectedFileId,
    selectedPackKeys,
    setSelectedPackKeys,
    statusFilter,
    setStatusFilter,
    sourceFilter,
    setSourceFilter,
    clearFilters,
    searchQuery,
    setSearchQuery,
    deferredSearchQuery,
    aiScoreFilter,
    setAiScoreFilter,
    contentFilter,
    setContentFilter,
    isEmptyModScope,
    scopeKey,
  } = useWorkspaceScope();
  const workspacePackFilter = useMemo(() => {
    if (workspaceKind !== 'vanilla') return undefined;
    const selected = [...new Set(selectedPackKeys.map((pack) => pack.trim()).filter(Boolean))];
    if (selected.length === 0) return [];
    const available = [...new Set(fileOptions.map((option) => option.sourceScopeKey).filter(Boolean))];
    const allAvailableSelected =
      available.length > 0 &&
      selected.length >= available.length &&
      available.every((pack) => selected.includes(pack));

    return allAvailableSelected ? undefined : selected;
  }, [fileOptions, selectedPackKeys, workspaceKind]);
  const hasActiveWorkspaceFilter =
    statusFilter !== 'all' ||
    sourceFilter !== 'all' ||
    aiScoreFilter !== 'all' ||
    contentFilter !== 'all' ||
    deferredSearchQuery.trim().length > 0;
  const hasWorkspaceSearchFilter = deferredSearchQuery.trim().length > 0;
  const shouldDeferWorkspaceCounts =
    hasWorkspaceSearchFilter ||
    (workspaceKind === 'vanilla' && !hasActiveWorkspaceFilter) || openingWorkspaceFocus || focusedExternalItem !== null;
  const {
    items,
    setItems,
    totalItems,
    scopeTotal,
    page: workspacePage,
    pageSize: workspacePageSize,
    totalPages: workspaceTotalPages,
    countsExact,
    countsPending,
    countsUnavailable,
    emptyReason,
    resolvedScope,
    listLoading,
    listRefetching,
    listState,
    listError,
    hasLoadedOnce: hasLoadedList,
    setPage: setWorkspacePage,
    setPageSize: setWorkspacePageSize,
    removeItem,
    removeItems,
    markProcessing,
    clearProcessing,
    replaceItem,
    processingIds: optimisticProcessingIds,
  } = useWorkspaceList({
    projectId: selectedProjectId,
    fileId: selectedFileId,
    packs: workspacePackFilter,
    status: statusFilter,
    sourceState: sourceFilter !== 'all' ? sourceFilter : undefined,
    aiScore: aiScoreFilter,
    content: contentFilter,
    search: deferredSearchQuery,
    refreshToken: listRefreshToken,
    limit: WORKSPACE_DEFAULT_PAGE_SIZE,
    suspend: openingWorkspaceFocus,
    deferCounts: shouldDeferWorkspaceCounts,
  });
  const initialListLoading = listLoading && items.length === 0 && !hasLoadedList;
  const workspaceRefreshing = listRefetching || (listLoading && hasLoadedList);
  const {
    processingIds: queuedProcessingIds,
    queueSnapshot,
    queueItemsByTranslationId,
    queueUnavailable,
    resumePolling: resumeQueuePolling,
    trackTranslationIds,
  } = useWorkspaceQueueState();
  const queuedProcessingRowIds = useMemo(
    () => queuedProcessingIds.map((id) => `target:${id}`),
    [queuedProcessingIds]
  );
  const workspaceQueueBoundaryResetKey = useMemo(() => {
    const itemToken = queueSnapshot.items
      .map((item) =>
        [
          item.translationId,
          item.suggestionId ?? 'none',
          item.taskKind ?? 'unknown',
          item.state,
          item.updatedAt ?? 'none',
        ].join(':')
      )
      .join('|');

    return [
      queueSnapshot.processingCount,
      queueSnapshot.queuedCount,
      queueSnapshot.failedCount,
      queueSnapshot.completedCount,
      queueSnapshot.longRunningCount ?? 0,
      queueSnapshot.summary.orphanedProcessingCount ?? 0,
      itemToken,
    ].join(':');
  }, [
    queueSnapshot.completedCount,
    queueSnapshot.failedCount,
    queueSnapshot.items,
    queueSnapshot.longRunningCount,
    queueSnapshot.processingCount,
    queueSnapshot.queuedCount,
    queueSnapshot.summary.orphanedProcessingCount,
  ]);
  const processingIds = useMemo(
    () => [...new Set([...queuedProcessingRowIds, ...optimisticProcessingIds])],
    [optimisticProcessingIds, queuedProcessingRowIds]
  );
  const {
    selectedId,
    setSelectedId,
    selectedIds,
    setSelectedIds,
    selectedIdSet,
    selectedRows,
    selectedPreview,
    clearSelection: clearSelectionState,
    handleInteraction: selectionHandleInteraction,
    handleCheckboxInteraction: selectionHandleCheckboxInteraction,
  } = useWorkspaceSelection<WorkspaceListItemHook>({
    items,
    processingIds,
    preserveMissingSelectedId: true,
  });
  const {
    detail,
    detailLoading,
    detailError: detailErrorMessage,
    retry: retryDetail,
    setDetail,
  } = useWorkspaceDetail({
    selectedId,
    selectedPreview,
    projectId: selectedProjectId,
    fileId: selectedFileId,
    refreshToken: detailRefreshToken,
  });
  const [draftText, setDraftText] = useState('');
  const [draftUndoStack, setDraftUndoStack] = useState<DraftHistoryEntry[]>([]);
  const [draftRedoStack, setDraftRedoStack] = useState<DraftHistoryEntry[]>([]);
  const [pageJumpValue, setPageJumpValue] = useState('1');
  const [pageSizeValue, setPageSizeValue] = useState(String(WORKSPACE_DEFAULT_PAGE_SIZE));
  const [pendingTextOverrides, setPendingTextOverrides] = useState<Record<string, string>>({});
  const [historyStack, setHistoryStack] = useState<WorkspaceEditOperation[]>([]);
  const [futureStack, setFutureStack] = useState<WorkspaceEditOperation[]>([]);
  const [replaceModalOpen, setReplaceModalOpen] = useState(false);
  const [replaceFindWhat, setReplaceFindWhat] = useState('');
  const [replaceWithValue, setReplaceWithValue] = useState('');
  const [replaceMatchCase, setReplaceMatchCase] = useState(false);
  const [replaceIncludeProtectedSyntax, setReplaceIncludeProtectedSyntax] = useState(false);
  const [replacingAll, setReplacingAll] = useState(false);
  const {
    suggestions,
    suggestionsLoading,
    suggestionsError,
    suggestionsLoadedFor,
    setSuggestions,
  } = useWorkspaceSuggestions({
    selectedId,
    refreshToken: suggestionsRefreshToken,
  });
  const displaySuggestions = useMemo(
    () => withWorkspaceOptionOriginLabels((suggestions ?? []) as WorkspaceSuggestion[]),
    [suggestions]
  );
  const {
    semanticContext,
    semanticContextLoading,
    semanticContextError,
    setSemanticContext,
  } = useWorkspaceSemanticContext({
    selectedId,
    projectId: selectedProjectId,
    fileId: selectedFileId,
    refreshToken: detailRefreshToken,
  });
  const [lockedGlossaryCache, setLockedGlossaryCache] = useState<SourceGlossaryMatch[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    const loadLockedGlossary = async () => {
      try {
        const params = new URLSearchParams({
          pageSize: '200',
          status: 'accepted',
        });
        if (selectedProjectId) {
          params.set('projectId', selectedProjectId);
        }
        const response = await fetch(`/api/glossary?${params.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const payload = (await response.json()) as GlossaryListResponse;
        if (!response.ok || !payload.success || !Array.isArray(payload.data)) {
          throw new Error(payload.error?.message || 'Failed to load glossary terms.');
        }
        if (!cancelled) {
          setLockedGlossaryCache(payload.data);
        }
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return;
        if (!cancelled) {
          setLockedGlossaryCache([]);
        }
      }
    };

    void loadLockedGlossary();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [selectedProjectId]);
  const activeSourceTextForGlossary = detail?.sourceText ?? selectedPreview?.sourceText ?? '';
  const cachedActiveGlossaryMatches = useMemo(
    () => getMatchedGlossaryEntriesForText(activeSourceTextForGlossary, lockedGlossaryCache),
    [activeSourceTextForGlossary, lockedGlossaryCache]
  );
  const activeGlossaryMatches = useMemo<SourceGlossaryMatch[]>(() => {
    const merged = new Map<string, SourceGlossaryMatch>();
    for (const entry of [
      ...cachedActiveGlossaryMatches,
      ...(detail?.glossaryMatches ?? []),
      ...semanticContext.glossaryMatches,
    ]) {
      const englishTerm = entry.englishTerm?.trim();
      const vietnameseTerm = entry.vietnameseTerm?.trim();
      if (!englishTerm || !vietnameseTerm) continue;
      const key = `${englishTerm.toLocaleLowerCase('en-US')}::${vietnameseTerm.toLocaleLowerCase('vi-VN')}`;
      if (!merged.has(key)) {
        merged.set(key, {
          id: entry.id,
          englishTerm,
          vietnameseTerm,
          rulesContext: entry.rulesContext ?? null,
          isLocked: entry.isLocked !== false,
          acceptVariants: entry.acceptVariants,
          sourceVariants: entry.sourceVariants,
          excludePattern: entry.excludePattern,
          caseSensitive: entry.caseSensitive,
          ambiguous: entry.ambiguous,
        });
      }
    }
    return [...merged.values()];
  }, [cachedActiveGlossaryMatches, detail?.glossaryMatches, semanticContext.glossaryMatches]);
  const glossarySuggestions = useMemo(
    () =>
      activeGlossaryMatches.map((entry) => ({
        ...entry,
        isLocked: entry.isLocked !== false,
      })),
    [activeGlossaryMatches]
  );
  const reviewGlossaryEntries = useMemo<ReviewGlossaryEntry[]>(
    () => activeGlossaryMatches.map((entry) => ({ ...entry, isLocked: entry.isLocked !== false })),
    [activeGlossaryMatches]
  );
  const approvedReviewAudit = useMemo(
    () =>
      detail && (detail.vietnameseText ?? '').trim().length > 0
        ? buildTranslationReviewAudit({
            sourceText: detail.sourceText ?? detail.englishText ?? '',
            targetText: detail.vietnameseText ?? '',
            glossaryEntries: reviewGlossaryEntries,
          })
        : null,
    [detail, reviewGlossaryEntries]
  );
  const draftReviewAudit = useMemo(
    () =>
      detail && draftText.trim().length > 0
        ? buildTranslationReviewAudit({
            sourceText: detail.sourceText ?? detail.englishText ?? '',
            targetText: draftText,
            glossaryEntries: reviewGlossaryEntries,
          })
        : null,
    [detail, draftText, reviewGlossaryEntries]
  );
  const suggestionReviewAudits = useMemo(() => {
    const audits = new Map<string, TranslationReviewAudit>();
    if (!detail) return audits;
    const sourceText = detail.sourceText ?? detail.englishText ?? '';
    for (const suggestion of displaySuggestions) {
      audits.set(
        getWorkspaceOptionKey(suggestion),
        buildTranslationReviewAudit({
          sourceText,
          targetText: suggestion.suggestedText ?? '',
          glossaryEntries: reviewGlossaryEntries,
        })
      );
    }
    return audits;
  }, [detail, displaySuggestions, reviewGlossaryEntries]);
  const reviewIssueSummary = useMemo(() => {
    const audits = [...suggestionReviewAudits.values()];
    const formatIssues = audits.filter((audit) => audit.protectedSyntax.status === 'mismatch').length;
    const glossaryIssues = audits.filter((audit) => audit.glossaryAudit.lockedMissing.length > 0).length;
    const ragWarnings = displaySuggestions.filter((suggestion) => {
      const splitWarnings = splitSuggestionEvidenceWarnings(suggestion);
      return Boolean(suggestion.ragEvidenceSummary) || splitWarnings.qualityWarnings.length > 0 || splitWarnings.operationalWarnings.length > 0;
    }).length;
    const safeRecommended = displaySuggestions.filter(isSafeRecommendedWorkspaceOption).length;
    return { formatIssues, glossaryIssues, ragWarnings, safeRecommended };
  }, [displaySuggestions, suggestionReviewAudits]);
  const glossarySuggestionsError = semanticContextError;
  const vectorContext = semanticContext.vectorContext;
  const translationMemory = semanticContext.translationMemory;
  const communityReference = semanticContext.communityReference;
  const currentSourceText = detail?.sourceText ?? detail?.englishText ?? '';
  const [activeInsightTab, setActiveInsightTab] = useState<InsightTab>('glossary');
  const [unapproving, setUnapproving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [singleEvaluating, setSingleEvaluating] = useState(false);
  const [bulkApproving, setBulkApproving] = useState(false);
  const [bulkApprovingBest, setBulkApprovingBest] = useState(false);
  const [bulkEvaluating, setBulkEvaluating] = useState(false);
  const [bulkEvaluateApproving, setBulkEvaluateApproving] = useState(false);
  const [bulkBatchTranslating, setBulkBatchTranslating] = useState(false);
  const [bulkUnapproving, setBulkUnapproving] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [approvedAuditLoading, setApprovedAuditLoading] = useState(false);
  const [approvedAuditEvaluating, setApprovedAuditEvaluating] = useState(false);
  const [approvedAudit, setApprovedAudit] = useState<ApprovedQualityAuditResponse['data'] | null>(null);
  const [approvedAuditError, setApprovedAuditError] = useState<string | null>(null);
  const [approvedQualityActionsOpen, setApprovedQualityActionsOpen] = useState(false);
  const [savingSuggestion, setSavingSuggestion] = useState(false);
  const [approvingSuggestionId, setApprovingSuggestionId] = useState<number | null>(null);
  // Key of the TM card whose exact match is being approved; only that card shows the spinner.
  const [approvingExactMatchKey, setApprovingExactMatchKey] = useState<string | null>(null);
  // Synchronous lock: state updates land too late to stop a double click on the two-request flow.
  const approvingExactMatchRef = useRef(false);
  const [deletingSuggestionId, setDeletingSuggestionId] = useState<number | null>(null);
  const [evaluatingSuggestionId, setEvaluatingSuggestionId] = useState<number | null>(null);
  const [clearingEvaluationKey, setClearingEvaluationKey] = useState<string | null>(null);
  const [editingSuggestionId, setEditingSuggestionId] = useState<number | null>(null);
  const [deletingMemoryId, setDeletingMemoryId] = useState<number | null>(null);
  const [cancellingQueue, setCancellingQueue] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState<WorkspaceConfirmDialogState>(null);
  // Approving an option whose audit has warnings waits here for the reviewer's reason.
  const [warningApproval, setWarningApproval] = useState<{
    option: WorkspaceSuggestion;
    warnings: string[];
    advance: boolean;
  } | null>(null);
  const [warningReason, setWarningReason] = useState('');
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  // Undo for the last bulk approve, shown only while its own success message is on screen.
  const [bulkApproveUndo, setBulkApproveUndo] = useState<{ entries: BulkApprovalUndoEntry[]; message: string } | null>(null);
  const [undoingBulkApprove, setUndoingBulkApprove] = useState(false);
  const bulkApproveUndoRef = useRef(bulkApproveUndo);
  useEffect(() => {
    bulkApproveUndoRef.current = bulkApproveUndo;
  }, [bulkApproveUndo]);
  const workspaceListRef = useRef<HTMLDivElement | null>(null);
  const workspaceHeadingRef = useRef<HTMLHeadingElement | null>(null);
  // React runs this cleanup before it removes the button, so a focused button can still hand focus to the list.
  const bulkApproveUndoButtonRef = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    return () => {
      handOffFocus(button, [workspaceListRef.current, workspaceHeadingRef.current]);
    };
  }, []);
  const [allWorkspaceSelected, setAllWorkspaceSelected] = useState(false);
  const [progressToast, setProgressToast] = useState<ProgressToastState | null>(null);
  const [syncingWorkspaceFromDictionary, setSyncingWorkspaceFromDictionary] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<'package' | 'stbl' | 'test' | null>(null);
  const [lastWorkspaceSyncSummary, setLastWorkspaceSyncSummary] = useState<{
    scopeKey: string | null;
    data: WorkspaceSyncResponse['data'];
  } | null>(null);
  const progressToastRef = useRef<ProgressToastState | null>(null);
  const allWorkspaceSelectedRef = useRef(false);
  const syncingWorkspaceFromDictionaryRef = useRef(false);
  const autoSyncedScopeKeysRef = useRef<Set<string>>(new Set());
  const historyStackRef = useRef<WorkspaceEditOperation[]>([]);
  const futureStackRef = useRef<WorkspaceEditOperation[]>([]);
  const pendingTextOverridesRef = useRef<Record<string, string>>({});
  const draftTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const draftSelectionRef = useRef<DraftSelectionRange | null>(null);
  const draftUndoStackRef = useRef<DraftHistoryEntry[]>([]);
  const draftRedoStackRef = useRef<DraftHistoryEntry[]>([]);
  const lastDraftHistoryRef = useRef<{ reason: DraftHistoryEntry['reason']; timestamp: number } | null>(null);
  const initialDraftTextRef = useRef('');
  const itemsRef = useRef<WorkspaceListItem[]>([]);
  const suggestionsRef = useRef(suggestions);
  const selectedIdRef = useRef<string | null>(null);
  const focusRequestKeyRef = useRef<string | null>(null);
  const focusScopeResetKeyRef = useRef<string | null>(null);
  const skipNextFocusScopeResetRef = useRef(false);
  const detailRef = useRef<WorkspaceDetail | null>(null);
  const handledQueueCompletionRef = useRef<Set<string>>(new Set());
  const detailQueueLifecycleRef = useRef<QueueCompletionTask | null>(null);
  const listLoadingRef = useRef(false);
  const processingIdSetRef = useRef<Set<string>>(new Set());
  const refreshList = useCallback(() => {
    setListRefreshToken((current) => current + 1);
  }, []);
  const refreshDetail = useCallback(() => {
    setDetailRefreshToken((current) => current + 1);
  }, []);
  const refreshSuggestions = useCallback(() => {
    setSuggestionsRefreshToken((current) => current + 1);
  }, []);
  const refreshWorkspaceData = useCallback(
    (options?: { list?: boolean; detail?: boolean; suggestions?: boolean }) => {
      if (options?.list ?? true) {
        refreshList();
      }
      if (options?.detail) {
        refreshDetail();
      }
      if (options?.suggestions) {
        refreshSuggestions();
      }
    },
    [refreshDetail, refreshList, refreshSuggestions]
  );

  const workspaceFocusRequest = useMemo(() => {
    const params = new URLSearchParams(searchParamsKey);
    const focusTranslationId = params.get('focusTranslationId') ?? params.get('translationId');
    const focusInstanceId = params.get('focusInstanceId') ?? params.get('instanceId');
    const focusPack = params.get('focusPack');
    const focusSourceScopeKind = params.get('focusSourceScopeKind');
    const focusSourceScopeKey = params.get('focusSourceScopeKey');
    const focusProjectId = params.get('projectId');
    const focusFileId = params.get('fileId');
    const focusSource = params.get('focusSource');

    if (!focusTranslationId && !focusInstanceId) {
      return null;
    }

    const key = [
      focusTranslationId ?? '',
      focusInstanceId ?? '',
      focusPack ?? '',
      focusSourceScopeKind ?? '',
      focusSourceScopeKey ?? '',
      focusProjectId ?? '',
      focusFileId ?? '',
      focusSource ?? '',
    ].join('|');

    return {
      key,
      focusTranslationId,
      focusInstanceId,
      focusPack,
      focusSourceScopeKind,
      focusSourceScopeKey,
      focusProjectId,
      focusFileId,
      focusSource,
    };
  }, [searchParamsKey]);

  useEffect(() => {
    if (!workspaceFocusRequest) return;
    if (focusRequestKeyRef.current === workspaceFocusRequest.key) return;
    focusRequestKeyRef.current = workspaceFocusRequest.key;

    const controller = new AbortController();
    let cancelled = false;

    const resolveFocus = async () => {
      const params = new URLSearchParams();
      if (workspaceFocusRequest.focusTranslationId) {
        params.set('focusTranslationId', workspaceFocusRequest.focusTranslationId);
      }
      if (workspaceFocusRequest.focusInstanceId) {
        params.set('focusInstanceId', workspaceFocusRequest.focusInstanceId);
      }
      if (workspaceFocusRequest.focusPack) {
        params.set('focusPack', workspaceFocusRequest.focusPack);
      }
      if (workspaceFocusRequest.focusSourceScopeKind) {
        params.set('focusSourceScopeKind', workspaceFocusRequest.focusSourceScopeKind);
      }
      if (workspaceFocusRequest.focusSourceScopeKey) {
        params.set('focusSourceScopeKey', workspaceFocusRequest.focusSourceScopeKey);
      }
      if (workspaceFocusRequest.focusProjectId ?? selectedProjectId) {
        params.set('projectId', workspaceFocusRequest.focusProjectId ?? selectedProjectId ?? '');
      }
      if (workspaceFocusRequest.focusFileId ?? selectedFileId) {
        params.set('fileId', workspaceFocusRequest.focusFileId ?? selectedFileId ?? '');
      }

      try {
        const response = await fetch(`/api/workspace/focus?${params.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        const payload = (await response.json()) as WorkspaceFocusResponse;
        if (!response.ok || !payload.success || !payload.data) {
          throw new Error(payload.error?.message || 'Failed to resolve Workspace focus target.');
        }
        if (cancelled) return;

        setFocusedExternalItem(payload.data.item);
        setSelectedIds([]);
        setAllWorkspaceSelected(false);
        setSelectedId(payload.data.rowId);
        setHighlightedExternalRowId(payload.data.rowId);
        const focusSourceLabel = getWorkspaceFocusSourceLabel(workspaceFocusRequest.focusSource);
        setSuccessMessage(`Opened ${payload.data.item.instanceId} from ${focusSourceLabel}.`);
        skipNextFocusScopeResetRef.current = true;
        router.replace(buildResolvedFocusScopedHref(pathname, searchParamsKey, payload.data.item), { scroll: false });
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return;
        if (!cancelled) {
          setFocusedExternalItem(null);
          setErrorMessage(error instanceof Error ? error.message : 'Failed to resolve Workspace focus target.');
          router.replace(buildWorkspaceScopedHref(pathname, searchParamsKey), { scroll: false });
        }
      }
    };

    void resolveFocus();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    pathname,
    router,
    searchParamsKey,
    selectedFileId,
    selectedProjectId,
    setSelectedId,
    setSelectedIds,
    workspaceFocusRequest,
  ]);

  const workspaceKindOptions = useMemo<WorkspaceScopeOption[]>(
    () => [
      {
        id: 'vanilla',
        label: 'Vanilla Game',
        description: 'Official DLC and pack strings from Dictionary-backed scopes',
        icon: <Gamepad2 className="h-4 w-4" />,
      },
      {
        id: 'mod',
        label: 'Custom Mods',
        description: 'Project-scoped mod translation workspaces',
        icon: <Puzzle className="h-4 w-4" />,
      },
    ],
    []
  );
  // Approved counts change as rows are approved; refetched when the pack menu opens or on quick select.
  const [approvedCountsByFile, setApprovedCountsByFile] = useState<Record<string, number> | null>(null);
  const [selectingApprovedPacks, setSelectingApprovedPacks] = useState(false);
  // Latest scope, read after the counts request so a stale quick select never overwrites newer navigation.
  const latestScopeKeyRef = useRef(scopeKey);
  useEffect(() => {
    latestScopeKeyRef.current = scopeKey;
  }, [scopeKey]);
  const refreshApprovedCounts = useCallback(async (): Promise<Record<string, number>> => {
    const response = await fetch('/api/workspace/approved-counts', { cache: 'no-store' });
    const payload = await readJsonResponse<{
      success: boolean;
      data?: Record<string, number>;
      error?: { message?: string };
    }>(response, '/api/workspace/approved-counts');
    if (!response.ok || !payload.success || !payload.data) {
      throw new Error(getErrorMessageFromPayload(payload, 'Failed to load approved counts.'));
    }

    setApprovedCountsByFile(payload.data);
    return payload.data;
  }, []);
  const vanillaPackOptions = useMemo<WorkspacePackMultiSelectOption[]>(
    () =>
      fileOptions.map((option) => ({
        id: option.sourceScopeKey,
        label: formatPackLabel(option.sourceScopeKey),
        description: `${option.sourceScopeKey === 'BASE_GAME' ? 'Core source strings' : option.sourceScopeKey} · ${(
          // The counts route omits files with no approved rows, so a loaded map means 0 when absent.
          approvedCountsByFile ? (approvedCountsByFile[option.id] ?? 0) : (option.approvedCount ?? 0)
        ).toLocaleString()} approved`,
        icon: <Gamepad2 className="h-4 w-4" />,
      })),
    [approvedCountsByFile, fileOptions]
  );
  const modProjectOptions = useMemo<WorkspaceScopeOption[]>(
    () =>
      projectOptions.map((option) => ({
        id: option.id,
        label: option.name,
        description: option.kind === 'mod' ? option.key : option.kind,
        icon: <Puzzle className="h-4 w-4" />,
      })),
    [projectOptions]
  );
  const modFileOptions = useMemo<WorkspaceScopeOption[]>(
    () =>
      fileOptions.map((option) => ({
        id: option.id,
        label: option.title,
        description: option.slug,
        icon: <FolderOpen className="h-4 w-4" />,
      })),
    [fileOptions]
  );

  const pinnedFocusedItem = useMemo(
    () => (focusedExternalItem && !items.some((item) => item.id === focusedExternalItem.id) ? focusedExternalItem : null),
    [focusedExternalItem, items]
  );
  const visibleItems = useMemo(
    () => (pinnedFocusedItem ? [pinnedFocusedItem, ...items] : items),
    [items, pinnedFocusedItem]
  );
  const processingIdSet = useMemo(() => new Set(processingIds), [processingIds]);
  useEffect(() => {
    if (!highlightedExternalRowId) return;
    const timeout = window.setTimeout(() => {
      setHighlightedExternalRowId((current) => (current === highlightedExternalRowId ? null : current));
    }, 7000);
    return () => window.clearTimeout(timeout);
  }, [highlightedExternalRowId]);

  const selectableVisibleItemIds = useMemo(
    () => items.filter((item) => !processingIdSet.has(item.id)).map((item) => item.id),
    [items, processingIdSet]
  );
  const selectableVisibleSet = useMemo(() => new Set(selectableVisibleItemIds), [selectableVisibleItemIds]);
  const selectedVisibleCount = useMemo(
    () => selectedIds.filter((id) => selectableVisibleSet.has(id)).length,
    [selectedIds, selectableVisibleSet]
  );
  const allVisibleSelected =
    selectableVisibleItemIds.length > 0 && selectedVisibleCount === selectableVisibleItemIds.length;
  const isDetailProcessing = selectedId !== null && processingIdSet.has(selectedId);
  const detailQueueItem =
    detail?.translationId !== null && detail?.translationId !== undefined
      ? queueItemsByTranslationId.get(detail.translationId) ?? null
      : null;
  const detailQueueLabel = getQueueStatusLabel(detailQueueItem);
  const detailAiBusy = isQueueItemBusy(detailQueueItem) || isDetailProcessing;
  const detailEvaluationBusy = isEvaluationQueueItemBusy(detailQueueItem);
  const detailGenerationBusy = isGenerationQueueItemBusy(detailQueueItem);
  const detailMutationLocked = detailAiBusy;
  const evaluateOptionsLabel =
    evaluatingSuggestionId === -1
      ? 'Queueing...'
      : detailEvaluationBusy
        ? detailQueueLabel ?? 'Evaluating'
        : 'Evaluate Options';
  const generateAiLabel =
    singleEvaluating
      ? 'Starting...'
      : detailGenerationBusy
        ? detailQueueLabel ?? 'Generating...'
        : detailEvaluationBusy
          ? detailQueueLabel ?? 'Evaluation Queued'
          : detailQueueItem?.taskKind === 'batch_translate' && isQueueItemBusy(detailQueueItem)
            ? detailQueueLabel ?? 'Translating...'
            : 'Generate AI Suggestion';
  const rememberDraftSelection = useCallback((target: HTMLTextAreaElement | null) => {
    if (!target) return;
    draftSelectionRef.current = {
      start: target.selectionStart,
      end: target.selectionEnd,
    };
  }, []);
  const resetDraftHistory = useCallback(() => {
    setDraftUndoStack([]);
    setDraftRedoStack([]);
    draftUndoStackRef.current = [];
    draftRedoStackRef.current = [];
    lastDraftHistoryRef.current = null;
  }, []);
  const loadDraftBaseline = useCallback(
    (nextText: string, options?: { focus?: boolean }) => {
      const nextCaret = nextText.length;
      initialDraftTextRef.current = nextText;
      draftSelectionRef.current = { start: nextCaret, end: nextCaret };
      draftSyncStateRef.current.dirty = false;
      setDraftText(nextText);
      setSaveState('idle');
      resetDraftHistory();

      if (options?.focus) {
        window.requestAnimationFrame(() => {
          draftTextareaRef.current?.focus();
          draftTextareaRef.current?.setSelectionRange(nextCaret, nextCaret);
        });
      }
    },
    [resetDraftHistory]
  );
  const setDraftTextWithHistory = useCallback(
    (
      nextText: string,
      nextSelection: DraftSelectionRange | null,
      reason: DraftHistoryEntry['reason']
    ) => {
      const currentText = draftText;
      if (nextText === currentText) return;

      const now = Date.now();
      const currentSelection = draftSelectionRef.current ?? {
        start: currentText.length,
        end: currentText.length,
      };
      const safeNextSelection = nextSelection ?? {
        start: nextText.length,
        end: nextText.length,
      };

      setDraftUndoStack((current) => {
        const nextStack = [...current];
        const last = nextStack.at(-1);
        const lastMeta = lastDraftHistoryRef.current;
        if (
          reason === 'typing' &&
          last &&
          last.reason === 'typing' &&
          lastMeta?.reason === 'typing' &&
          now - lastMeta.timestamp <= DRAFT_TYPING_COALESCE_MS
        ) {
          nextStack[nextStack.length - 1] = {
            ...last,
            next: nextText,
            nextSelection: safeNextSelection,
            timestamp: now,
          };
        } else {
          nextStack.push({
            previous: currentText,
            next: nextText,
            previousSelection: currentSelection,
            nextSelection: safeNextSelection,
            reason,
            timestamp: now,
          });
        }
        lastDraftHistoryRef.current = { reason, timestamp: now };
        return nextStack.slice(-DRAFT_HISTORY_LIMIT);
      });
      setDraftRedoStack([]);
      draftSelectionRef.current = safeNextSelection;
      draftSyncStateRef.current.dirty = true;
      setDraftText(nextText);
      setSaveState('idle');
    },
    [draftText]
  );
  const restoreDraftSelection = useCallback((selection: DraftSelectionRange) => {
    draftSelectionRef.current = selection;
    window.requestAnimationFrame(() => {
      draftTextareaRef.current?.focus();
      draftTextareaRef.current?.setSelectionRange(selection.start, selection.end);
    });
  }, []);
  const handleDraftUndo = useCallback(() => {
    if (detailMutationLocked) return;
    const entry = draftUndoStackRef.current.at(-1);
    if (!entry) return;

    setDraftUndoStack((current) => current.slice(0, -1));
    setDraftRedoStack((current) => [...current, entry].slice(-DRAFT_HISTORY_LIMIT));
    draftSyncStateRef.current.dirty = true;
    setDraftText(entry.previous);
    setSaveState('idle');
    lastDraftHistoryRef.current = null;
    restoreDraftSelection(entry.previousSelection);
  }, [detailMutationLocked, restoreDraftSelection]);
  const handleDraftRedo = useCallback(() => {
    if (detailMutationLocked) return;
    const entry = draftRedoStackRef.current.at(-1);
    if (!entry) return;

    setDraftRedoStack((current) => current.slice(0, -1));
    setDraftUndoStack((current) => [...current, entry].slice(-DRAFT_HISTORY_LIMIT));
    draftSyncStateRef.current.dirty = true;
    setDraftText(entry.next);
    setSaveState('idle');
    lastDraftHistoryRef.current = null;
    restoreDraftSelection(entry.nextSelection);
  }, [detailMutationLocked, restoreDraftSelection]);
  const handleResetDraftToInitial = useCallback(() => {
    if (detailMutationLocked) return;
    loadDraftBaseline(initialDraftTextRef.current, { focus: true });
  }, [detailMutationLocked, loadDraftBaseline]);
  const insertIntoDraft = useCallback(
    (value: string) => {
      if (!value || detailMutationLocked) return;
      const currentText = draftText;
      const selection = draftSelectionRef.current;
      const start = Math.max(0, Math.min(selection?.start ?? currentText.length, currentText.length));
      const end = Math.max(start, Math.min(selection?.end ?? start, currentText.length));
      const nextText = `${currentText.slice(0, start)}${value}${currentText.slice(end)}`;
      const nextCaret = start + value.length;

      draftSelectionRef.current = { start: nextCaret, end: nextCaret };
      setDraftTextWithHistory(nextText, { start: nextCaret, end: nextCaret }, 'insert');

      window.requestAnimationFrame(() => {
        draftTextareaRef.current?.focus();
        draftTextareaRef.current?.setSelectionRange(nextCaret, nextCaret);
      });
    },
    [detailMutationLocked, draftText, setDraftTextWithHistory]
  );
  const handleEditSuggestion = useCallback(
    (suggestion: WorkspaceSuggestion) => {
      if (detailMutationLocked || suggestion.status === 'processing') return;
      setEditingSuggestionId(suggestion.id);
      loadDraftBaseline(suggestion.suggestedText ?? '', { focus: true });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [detailMutationLocked, loadDraftBaseline]
  );
  const handleCopySourceToDraft = useCallback(() => {
    const sourceText = detail?.sourceText ?? detail?.englishText ?? '';
    if (!sourceText || savingSuggestion || detailMutationLocked) return;
    setDraftTextWithHistory(sourceText, { start: sourceText.length, end: sourceText.length }, 'replace');
    restoreDraftSelection({ start: sourceText.length, end: sourceText.length });
  }, [detail, detailMutationLocked, restoreDraftSelection, savingSuggestion, setDraftTextWithHistory]);
  const selectedEvaluableIds = useMemo(
    () =>
      selectedRows
        .filter((item) => item.translationId !== null && !processingIdSet.has(item.id) && item.status !== 'approved')
        .map((item) => item.translationId as number),
    [processingIdSet, selectedRows]
  );
  const selectedReevaluationApprovalIds = useMemo(
    () =>
      selectedRows
        .filter((item) => item.translationId !== null && !processingIdSet.has(item.id))
        .map((item) => item.translationId as number),
    [processingIdSet, selectedRows]
  );
  const selectedApprovableIds = useMemo(
    () =>
      selectedRows
        .filter((item) => item.translationId !== null && !processingIdSet.has(item.id) && item.status !== 'approved')
        .map((item) => item.translationId as number),
    [processingIdSet, selectedRows]
  );
  const selectedBatchTranslatableIds = useMemo(
    () =>
      selectedRows
        .filter((item) => item.translationId !== null && !processingIdSet.has(item.id))
        .map((item) => item.translationId as number),
    [processingIdSet, selectedRows]
  );
  const selectedUnapprovableIds = useMemo(
    () =>
      selectedRows
        .filter((item) => item.translationId !== null && !processingIdSet.has(item.id) && item.status === 'approved')
        .map((item) => item.translationId as number),
    [processingIdSet, selectedRows]
  );
  const pronounPreview = useMemo(
    () => (detail ? normalizePronounTokens(detail.sourceText) : { text: '', changes: [] }),
    [detail]
  );
  const selectedCount = allWorkspaceSelected ? totalItems : selectedIds.length;
  const approvedWarningIds = useMemo(
    () =>
      approvedAudit?.findings
        .filter((finding) => finding.severity === 'warning')
        .map((finding) => finding.translationId) ?? [],
    [approvedAudit]
  );
  const approvedWarningQueueProgress = useMemo(() => {
    const progress = {
      total: approvedWarningIds.length,
      completed: 0,
      running: 0,
      queued: 0,
      failed: 0,
      known: 0,
    };

    for (const translationId of approvedWarningIds) {
      const item = queueItemsByTranslationId.get(translationId);
      if (!item || item.taskKind !== 'evaluation') continue;
      progress.known += 1;
      if (item.state === 'completed') progress.completed += 1;
      if (item.state === 'generating') progress.running += 1;
      if (item.state === 'queued') progress.queued += 1;
      if (item.state === 'failed') progress.failed += 1;
    }

    return progress;
  }, [approvedWarningIds, queueItemsByTranslationId]);
  const approvedWarningProgressText =
    approvedWarningQueueProgress.total > 0 && approvedWarningQueueProgress.known > 0
      ? `Rescore: ${approvedWarningQueueProgress.completed}/${approvedWarningQueueProgress.total} done${
          approvedWarningQueueProgress.running > 0 ? `, ${approvedWarningQueueProgress.running} running` : ''
        }${approvedWarningQueueProgress.queued > 0 ? `, ${approvedWarningQueueProgress.queued} queued` : ''}${
          approvedWarningQueueProgress.failed > 0 ? `, ${approvedWarningQueueProgress.failed} failed` : ''
        }`
      : approvedAudit?.warningCount
        ? 'Rescore: not queued'
        : 'Rescore: clear';
  useEffect(() => {
    if (statusFilter !== 'approved' || approvedWarningIds.length === 0) return;
    trackTranslationIds(approvedWarningIds);
  }, [approvedWarningIds, statusFilter, trackTranslationIds]);
  const canSelectAcrossWorkspace =
    countsExact &&
    sourceFilter === 'all' &&
    allVisibleSelected &&
    !allWorkspaceSelected &&
    totalItems > selectableVisibleItemIds.length;
  const visibleStart = totalItems === 0 ? 0 : (workspacePage - 1) * workspacePageSize + 1;
  const visibleEnd = totalItems === 0 ? 0 : Math.min(totalItems, visibleStart + items.length - 1);
  const paginationPages = useMemo(
    () => getPaginationWindow(workspacePage, workspaceTotalPages),
    [workspacePage, workspaceTotalPages]
  );
  const canUndo = historyStack.length > 0;
  const canRedo = futureStack.length > 0;
  const canResetDraftToInitial =
    !detailMutationLocked && draftText !== initialDraftTextRef.current;
  const replaceScopeRows = useMemo(() => {
    const selectedVisibleRows = items.filter((item) => selectedIdSet.has(item.id));
    return selectedVisibleRows.length > 0
      ? { kind: 'selected' as const, rows: selectedVisibleRows }
      : { kind: 'loaded' as const, rows: items };
  }, [items, selectedIdSet]);
  const replaceScopeLabel =
    replaceScopeRows.kind === 'selected' ? 'selected loaded rows' : 'loaded rows';
  const replacePreview = useMemo(() => {
    const needle = replaceFindWhat;
    if (!needle) {
      return { matches: 0, rows: 0, skippedProtected: 0 };
    }

    return replaceScopeRows.rows.reduce(
      (preview, item) => {
        const result = replaceWorkspaceText({
          text: item.vietnameseText,
          findWhat: needle,
          replaceWith: replaceWithValue,
          matchCase: replaceMatchCase,
          includeProtectedSyntax: replaceIncludeProtectedSyntax,
        });
        if (result.replacementCount > 0) {
          preview.rows += 1;
          preview.matches += result.replacementCount;
        }
        preview.skippedProtected += result.skippedProtectedCount;
        return preview;
      },
      { matches: 0, rows: 0, skippedProtected: 0 }
    );
  }, [
    replaceFindWhat,
    replaceIncludeProtectedSyntax,
    replaceMatchCase,
    replaceScopeRows,
    replaceWithValue,
  ]);
  const hasUnsavedReplacements = Object.keys(pendingTextOverrides).length > 0;
  const showReplaceHistoryControls = canUndo || canRedo || hasUnsavedReplacements;

  useEffect(() => {
    allWorkspaceSelectedRef.current = allWorkspaceSelected;
  }, [allWorkspaceSelected]);

  useEffect(() => {
    historyStackRef.current = historyStack;
  }, [historyStack]);

  useEffect(() => {
    futureStackRef.current = futureStack;
  }, [futureStack]);

  useEffect(() => {
    draftUndoStackRef.current = draftUndoStack;
  }, [draftUndoStack]);

  useEffect(() => {
    draftRedoStackRef.current = draftRedoStack;
  }, [draftRedoStack]);

  useEffect(() => {
    setPageJumpValue(String(workspacePage));
  }, [workspacePage]);

  useEffect(() => {
    setPageSizeValue(String(workspacePageSize));
  }, [workspacePageSize]);

  useEffect(() => {
    pendingTextOverridesRef.current = pendingTextOverrides;
  }, [pendingTextOverrides]);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    suggestionsRef.current = suggestions;
  }, [suggestions]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    const resetKey = [
      scopeKey ?? 'no-scope',
      workspacePage,
      workspacePageSize,
      statusFilter,
      sourceFilter,
      aiScoreFilter,
      contentFilter,
      deferredSearchQuery.trim(),
    ].join(':');
    if (focusScopeResetKeyRef.current === null) {
      focusScopeResetKeyRef.current = resetKey;
      return;
    }
    if (focusScopeResetKeyRef.current !== resetKey) {
      focusScopeResetKeyRef.current = resetKey;
      if (skipNextFocusScopeResetRef.current) {
        skipNextFocusScopeResetRef.current = false;
        return;
      }
      setFocusedExternalItem(null);
    }
  }, [
    aiScoreFilter,
    contentFilter,
    deferredSearchQuery,
    scopeKey,
    sourceFilter,
    statusFilter,
    workspacePage,
    workspacePageSize,
  ]);

  useEffect(() => {
    if (listState.kind !== 'ready' && listState.kind !== 'empty') {
      return;
    }

    if (items.length === 0) {
      if (listState.kind === 'empty' && selectedId !== focusedExternalItem?.id) {
        setSelectedId(null);
      }
      return;
    }

    if (!selectedId || (!items.some((item) => item.id === selectedId) && selectedId !== focusedExternalItem?.id)) {
      setSelectedId(items[0].id);
    }
  }, [focusedExternalItem?.id, items, listState.kind, selectedId, setSelectedId]);

  useEffect(() => {
    detailRef.current = detail as WorkspaceDetail | null;
  }, [detail]);

  const draftSyncStateRef = useRef<{
    selectedId: string | null;
    sourceKey: string | null;
    dirty: boolean;
  }>({
    selectedId: null,
    sourceKey: null,
    dirty: false,
  });
  useEffect(() => {
    if (!selectedId) {
      initialDraftTextRef.current = '';
      draftSyncStateRef.current = { selectedId: null, sourceKey: null, dirty: false };
      resetDraftHistory();
      return;
    }

    if (!detail) {
      return;
    }

    const draftSource =
      detail.humanDraftText?.trim() ||
      (detail.status !== 'approved' && detail.vietnameseText?.trim()
        ? detail.vietnameseText
        : '');
    const sourceKey = JSON.stringify({
      id: detail.id,
      translationId: detail.translationId,
      humanDraftSuggestionId: detail.humanDraftSuggestionId,
      humanDraftText: detail.humanDraftText,
      status: detail.status,
      vietnameseText: detail.vietnameseText,
    });
    const syncState = draftSyncStateRef.current;
    const selectedChanged = syncState.selectedId !== selectedId;
    const sourceChanged = syncState.sourceKey !== sourceKey;

    if (selectedChanged || (sourceChanged && (!syncState.dirty || draftText.trim().length === 0))) {
      loadDraftBaseline(draftSource);
      draftSyncStateRef.current = {
        selectedId,
        sourceKey,
        dirty: false,
      };
      return;
    }

    if (sourceChanged) {
      draftSyncStateRef.current = {
        ...syncState,
        selectedId,
        sourceKey,
      };
    }
  }, [detail, draftText, loadDraftBaseline, resetDraftHistory, selectedId]);

  useEffect(() => {
    listLoadingRef.current = initialListLoading;
  }, [initialListLoading]);

  useEffect(() => {
    processingIdSetRef.current = processingIdSet;
  }, [processingIdSet]);

  useEffect(() => {
    progressToastRef.current = progressToast;
  }, [progressToast]);

  useEffect(() => {
    syncingWorkspaceFromDictionaryRef.current = syncingWorkspaceFromDictionary;
  }, [syncingWorkspaceFromDictionary]);

  const runVanillaWorkspaceSync = useCallback(async (options?: { manual?: boolean; scopeKey?: string | null }) => {
    if (!selectedFileId || !selectedProjectId || workspaceKind !== 'vanilla') {
      return;
    }

    if (syncingWorkspaceFromDictionaryRef.current) {
      return;
    }

    syncingWorkspaceFromDictionaryRef.current = true;
    setSyncingWorkspaceFromDictionary(true);

    try {
      const response = await fetch('/api/workspace/sync-from-dictionary', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ fileId: selectedFileId }),
      });
      const payload = await readJsonResponse<WorkspaceSyncResponse>(
        response,
        '/api/workspace/sync-from-dictionary selected file'
      );

      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(getErrorMessageFromPayload(payload, 'Failed to sync workspace from dictionary.'));
      }

      setLastWorkspaceSyncSummary({
        scopeKey: options?.scopeKey ?? scopeKey,
        data: payload.data,
      });
      if (options?.scopeKey) {
        autoSyncedScopeKeysRef.current.add(options.scopeKey);
      }
      refreshList();

      if (options?.manual) {
        setSuccessMessage(
          payload.data.scopeTotalAfterSync > 0
            ? `Synced ${payload.data.syncedCount} English source rows. Workspace now has ${payload.data.scopeTotalAfterSync} records in scope.`
            : 'Sync completed but no records were projected into the current Vanilla workspace scope.'
        );
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? `Dictionary sync failed: ${error.message}`
          : 'Dictionary sync failed for the current workspace file.'
      );
    } finally {
      syncingWorkspaceFromDictionaryRef.current = false;
      setSyncingWorkspaceFromDictionary(false);
    }
  }, [refreshList, scopeKey, selectedFileId, selectedProjectId, workspaceKind]);

  useEffect(() => {
    if (!scopeKey || !selectedFileId || !selectedProjectId || workspaceKind !== 'vanilla') {
      return;
    }

    if (syncingWorkspaceFromDictionaryRef.current) {
      return;
    }

    if (listState.kind !== 'empty' || emptyReason !== 'unsynced') {
      return;
    }

    if (autoSyncedScopeKeysRef.current.has(scopeKey)) {
      return;
    }

    void runVanillaWorkspaceSync({ scopeKey });
  }, [emptyReason, listState.kind, runVanillaWorkspaceSync, scopeKey, selectedFileId, selectedProjectId, workspaceKind]);

  useEffect(() => {
    if (Object.keys(pendingTextOverrides).length === 0) {
      return;
    }

    setItems((current) =>
      current.map((item) => {
        const overrideText = pendingTextOverrides[item.id];
        return overrideText === undefined ? item : { ...item, vietnameseText: overrideText, translatedText: overrideText };
      })
    );
  }, [pendingTextOverrides, setItems]);

  useEffect(() => {
    if (!allWorkspaceSelectedRef.current) {
      setSelectedIds((current) => current.filter((id) => !processingIdSet.has(id)));
    }

    const currentToast = progressToastRef.current;
    if (!currentToast?.visible) {
      return;
    }

    const inFlight = queueSnapshot.processingCount + queueSnapshot.queuedCount;
    const trackedRowIds = new Set(currentToast.trackedIds);
    const remainingTracked = currentToast.trackedIds.filter((id) => processingIdSet.has(id)).length;
    const failed = queueSnapshot.items.filter((item) => {
      const rowId = item.rowId || `target:${item.translationId}`;
      return item.state === 'failed' && trackedRowIds.has(rowId);
    }).length;
    const completed = Math.max(0, currentToast.total - remainingTracked - failed);
    const hasSeenQueue = currentToast.hasSeenQueue || inFlight > 0;

    if (hasSeenQueue && inFlight === 0) {
      setProgressToast(null);
      setSelectedIds([]);
      setAllWorkspaceSelected(false);
      if (failed > 0) {
        setSuccessMessage(
          `AI processing finished: ${completed}/${currentToast.total} completed, ${failed} failed.`
        );
      } else {
        setSuccessMessage(`AI processing finished: ${currentToast.total}/${currentToast.total} completed.`);
      }
      return;
    }

    setProgressToast({
      ...currentToast,
      completed,
      active: queueSnapshot.processingCount,
      pending: queueSnapshot.queuedCount,
      failed,
      hasSeenQueue,
    });
  }, [processingIdSet, queueSnapshot, setSelectedIds]);

  useEffect(() => {
    let shouldRefreshActiveOptions = false;
    const activeTranslationId = detailRef.current?.translationId ?? null;

    for (const item of queueSnapshot.items) {
      const rowId = item.rowId || `target:${item.translationId}`;
      const isBusy = item.state === 'queued' || item.state === 'generating';
      const isTerminal = item.state === 'completed' || item.state === 'failed';
      const queueSuggestionId = normalizeQueueSuggestionId(item.suggestionId);
      const queuePatch: Partial<WorkspaceListItem> = {
        aiProcessing: isBusy,
        aiProcessingSuggestionId: queueSuggestionId,
      };

      if (item.taskKind === 'generation' && queueSuggestionId) {
        queuePatch.hasSuggestions = true;
        if (item.state !== 'failed') {
          queuePatch.displayStatus = 'ai_suggested';
        }
      }

      replaceItem(rowId, queuePatch);
      if (isTerminal) {
        clearProcessing([rowId]);
      }

      if (item.suggestion) {
        const option = normalizeWorkspaceOption({
          id: item.suggestion.id,
          rawId: item.suggestion.rawId ?? item.suggestion.id,
          optionKey: item.suggestion.optionKey ?? `suggestion:${item.suggestion.id}`,
          kind: item.suggestion.kind ?? 'suggestion',
          translationId: item.suggestion.translationId,
          suggestedText: item.suggestion.suggestedText,
          text: item.suggestion.text ?? item.suggestion.suggestedText,
          source: item.suggestion.source,
          sourceLabel: item.suggestion.sourceLabel ?? 'AI Suggestion',
          status: item.suggestion.status,
          errorMessage: item.suggestion.errorMessage,
          completedAt: item.suggestion.completedAt,
          createdBy: item.suggestion.createdBy,
          createdAt: item.suggestion.createdAt,
          updatedAt: item.suggestion.updatedAt,
          score: item.suggestion.score,
          scorePercent: item.suggestion.scorePercent,
          scoreReasoning: item.suggestion.scoreReasoning,
          scoreRank: item.suggestion.scoreRank,
          isRecommended: item.suggestion.isRecommended,
          rubric: item.suggestion.rubric,
          riskFlags: item.suggestion.riskFlags,
          languageStatus: item.suggestion.languageStatus,
          formatStatus: item.suggestion.formatStatus,
          autoApproveEligible: item.suggestion.autoApproveEligible,
          autoApproveBlockedReason: item.suggestion.autoApproveBlockedReason,
          evaluationVersion: item.suggestion.evaluationVersion,
          promptHash: item.suggestion.promptHash,
          modelName: item.suggestion.modelName,
          contextPackHash: item.suggestion.contextPackHash,
          evaluatedAt: item.suggestion.evaluatedAt,
          isScoreStale: item.suggestion.isScoreStale,
        });

        setSuggestions((current) => {
          if (activeTranslationId !== item.translationId) return current;
          return upsertWorkspaceOption(current, option);
        });
        setDetail((current) => {
          if (current?.translationId !== item.translationId) return current;

          const nextDisplayStatus =
            current.displayStatus === 'approved' || item.state === 'failed'
              ? current.displayStatus
              : 'ai_suggested';
          const nextOptions = upsertWorkspaceOption(current.options ?? [], option);
          const hasStateChange =
            current.aiProcessing !== isBusy ||
            current.aiProcessingSuggestionId !== queueSuggestionId ||
            current.hasSuggestions !== true ||
            current.displayStatus !== nextDisplayStatus ||
            nextOptions !== current.options;

          return hasStateChange
            ? {
                ...current,
                aiProcessing: isBusy,
                aiProcessingSuggestionId: queueSuggestionId,
                hasSuggestions: true,
                displayStatus: nextDisplayStatus,
                options: nextOptions,
              }
            : current;
        });
      } else {
        setDetail((current) => {
          if (current?.translationId !== item.translationId) return current;
          if (current.aiProcessing === isBusy && current.aiProcessingSuggestionId === queueSuggestionId) {
            return current;
          }

          return {
            ...current,
            aiProcessing: isBusy,
            aiProcessingSuggestionId: queueSuggestionId,
          };
        });
      }

      const completionTask: QueueCompletionTask = {
        translationId: item.translationId,
        taskKind: item.taskKind ?? 'unknown',
        state: item.state,
        suggestionId: queueSuggestionId,
        jobId: item.jobId,
      };
      const completionKey = getQueueCompletionRefreshKey(completionTask);
      if (
        activeTranslationId === item.translationId &&
        shouldRefreshOptionsForQueueTask(completionTask.taskKind) &&
        isTerminal &&
        !handledQueueCompletionRef.current.has(completionKey)
      ) {
        handledQueueCompletionRef.current.add(completionKey);
        shouldRefreshActiveOptions = true;
      }
    }

    if (shouldRefreshActiveOptions) {
      refreshSuggestions();
      refreshDetail();
    }
  }, [clearProcessing, queueSnapshot.items, refreshDetail, refreshSuggestions, replaceItem, setDetail, setSuggestions]);

  useEffect(() => {
    const activeTranslationId = detail?.translationId ?? null;
    const currentTask = detailQueueItem
      ? {
          translationId: detailQueueItem.translationId,
          taskKind: (detailQueueItem.taskKind ?? 'unknown') as
            | 'generation'
            | 'evaluation'
            | 'batch_translate'
            | 'unknown',
          state: detailQueueItem.state,
          suggestionId: normalizeQueueSuggestionId(detailQueueItem.suggestionId),
          jobId: detailQueueItem.jobId,
        }
      : null;
    const previousTask = detailQueueLifecycleRef.current;

    if (currentTask && (currentTask.state === 'queued' || currentTask.state === 'generating')) {
      handledQueueCompletionRef.current.delete(getQueueCompletionRefreshKey(currentTask));
    }

    if (
      previousTask &&
      activeTranslationId === previousTask.translationId &&
      (previousTask.state === 'queued' || previousTask.state === 'generating') &&
      shouldRefreshOptionsForQueueTask(previousTask.taskKind)
    ) {
      const currentStillBusy =
        currentTask?.translationId === previousTask.translationId &&
        (currentTask.state === 'queued' || currentTask.state === 'generating');

      if (!currentStillBusy) {
        const completionKey = getQueueCompletionRefreshKey(previousTask);
        if (!handledQueueCompletionRef.current.has(completionKey)) {
          handledQueueCompletionRef.current.add(completionKey);
          refreshSuggestions();
          refreshDetail();
        }
      }
    }

    detailQueueLifecycleRef.current = currentTask;
  }, [detail?.translationId, detailQueueItem, refreshDetail, refreshSuggestions]);

  const updateSelectedItem = (id: string, patch: Partial<WorkspaceListItem>) => {
    replaceItem(id, patch);
  };

  const promoteSourceRowToTarget = (
    sourceRowId: string,
    translationId: number,
    patch: Partial<WorkspaceListItem> = {}
  ) => {
    const targetRowId = `target:${translationId}`;
    const updatedAt = patch.updatedAt ?? new Date().toISOString();
    const rowPatch: Partial<WorkspaceListItem> = {
      ...patch,
      id: targetRowId,
      translationId,
      updatedAt,
      lastEditedBy: EDITOR_ID,
    };

    replaceItem(sourceRowId, rowPatch);
    setSelectedIds((current) => [...new Set(current.map((id) => (id === sourceRowId ? targetRowId : id)))]);
    setPendingTextOverrides((current) => {
      if (!(sourceRowId in current)) {
        return current;
      }

      const { [sourceRowId]: sourceOverride, ...rest } = current;
      return {
        ...rest,
        [targetRowId]: sourceOverride,
      };
    });
    setDetail((current) =>
      current && current.id === sourceRowId
        ? {
            ...current,
            ...rowPatch,
          }
        : current
    );
    setSelectedId(targetRowId);
    return targetRowId;
  };

  const applyWorkspaceRowSnapshot = (workspaceRow: WorkspaceDetail | undefined | null) => {
    if (!workspaceRow) return;

    setItems((current) =>
      current.map((item) =>
        item.id === workspaceRow.id ||
        (workspaceRow.translationId !== null && item.translationId === workspaceRow.translationId) ||
        (workspaceRow.sourceId !== null && item.sourceId === workspaceRow.sourceId)
          ? { ...item, ...workspaceRow }
          : item
      )
    );
    setDetail((current) =>
      current && (
        current.id === workspaceRow.id ||
        (workspaceRow.translationId !== null && current.translationId === workspaceRow.translationId) ||
        (workspaceRow.sourceId !== null && current.sourceId === workspaceRow.sourceId)
      )
        ? { ...current, ...workspaceRow }
        : current
    );
    setSuggestions((workspaceRow.options ?? []).map(normalizeWorkspaceOption));
  };

  const applyTextChanges = useCallback((changes: WorkspaceTextChange[], direction: 'undo' | 'redo') => {
    if (changes.length === 0) {
      return;
    }

    const nextTextById = new Map<string, string>();
    for (const change of changes) {
      nextTextById.set(change.id, direction === 'undo' ? change.previous : change.next);
    }

    setItems((current) =>
      current.map((item) => {
        const nextText = nextTextById.get(item.id);
        return nextText === undefined ? item : { ...item, vietnameseText: nextText, translatedText: nextText };
      })
    );

    setPendingTextOverrides((current) => {
      const nextOverrides = { ...current };
      nextTextById.forEach((nextText, id) => {
        nextOverrides[id] = nextText;
      });
      return nextOverrides;
    });

    setDetail((current) =>
      current && nextTextById.has(current.id)
        ? {
            ...current,
            vietnameseText: nextTextById.get(current.id) as string,
            translatedText: nextTextById.get(current.id) as string,
          }
        : current
    );

    const activeSelectedId = selectedIdRef.current;
    if (activeSelectedId !== null && nextTextById.has(activeSelectedId)) {
      const nextSelectedText = nextTextById.get(activeSelectedId) as string;
      initialDraftTextRef.current = nextSelectedText;
      setDraftText(nextSelectedText);
      setSaveState('idle');
      resetDraftHistory();
      draftSyncStateRef.current.dirty = false;
    }
  }, [resetDraftHistory, setDetail, setItems]);

  const pushEditOperation = useCallback((operation: WorkspaceEditOperation) => {
    if (operation.changes.length === 0) {
      return;
    }

    setHistoryStack((current) => {
      const next = [...current, operation];
      if (next.length > EDIT_HISTORY_LIMIT) {
        return next.slice(next.length - EDIT_HISTORY_LIMIT);
      }
      return next;
    });
    setFutureStack([]);
  }, []);

  const handleUndo = useCallback(() => {
    const stack = historyStackRef.current;
    if (stack.length === 0) {
      return;
    }

    const operation = stack[stack.length - 1];
    applyTextChanges(operation.changes, 'undo');
    setHistoryStack((current) => current.slice(0, -1));
    setFutureStack((current) => [...current, operation]);
    setErrorMessage(null);
    setSuccessMessage(operation.label === 'bulk_replace' ? 'Undid Replace All.' : 'Undo applied.');
  }, [applyTextChanges]);

  const handleRedo = useCallback(() => {
    const stack = futureStackRef.current;
    if (stack.length === 0) {
      return;
    }

    const operation = stack[stack.length - 1];
    applyTextChanges(operation.changes, 'redo');
    setFutureStack((current) => current.slice(0, -1));
    setHistoryStack((current) => {
      const next = [...current, operation];
      if (next.length > EDIT_HISTORY_LIMIT) {
        return next.slice(next.length - EDIT_HISTORY_LIMIT);
      }
      return next;
    });
    setErrorMessage(null);
    setSuccessMessage(operation.label === 'bulk_replace' ? 'Redid Replace All.' : 'Redo applied.');
  }, [applyTextChanges]);

  const clearEditorState = () => {
    setDetail(null);
    setSelectedId(null);
    initialDraftTextRef.current = '';
    setDraftText('');
    setSaveState('idle');
    resetDraftHistory();
    draftSyncStateRef.current = { selectedId: null, sourceKey: null, dirty: false };
    setDetailRefreshToken((current) => current + 1);
  };

  const clearSelection = useCallback(() => {
    setAllWorkspaceSelected(false);
    clearSelectionState();
  }, [clearSelectionState]);

  const goToWorkspacePage = useCallback(
    (nextPage: number) => {
      const safePage = Math.min(Math.max(1, Math.floor(nextPage || 1)), Math.max(1, workspaceTotalPages));
      clearSelection();
      setWorkspacePage(safePage);
    },
    [clearSelection, setWorkspacePage, workspaceTotalPages]
  );

  const applyPageJumpValue = useCallback(() => {
    const parsed = Number(pageJumpValue);
    goToWorkspacePage(Number.isFinite(parsed) ? parsed : workspacePage);
  }, [goToWorkspacePage, pageJumpValue, workspacePage]);

  const applyPageSizeValue = useCallback(() => {
    const parsed = Number(pageSizeValue);
    const nextPageSize = clampWorkspacePageSize(parsed);
    clearSelection();
    setWorkspacePageSize(nextPageSize);
    setPageSizeValue(String(nextPageSize));
  }, [clearSelection, pageSizeValue, setWorkspacePageSize]);

  const removeItemAndAdvance = (id: string) => {
    const currentIndex = items.findIndex((item) => item.id === id);
    const remainingItems = items.filter((item) => item.id !== id);
    const nextId = remainingItems[currentIndex]?.id ?? remainingItems[currentIndex - 1]?.id ?? null;

    startTransition(() => {
      removeItem(id);
    });
    setPendingTextOverrides((current) => {
      if (!(id in current)) {
        return current;
      }
      const next = { ...current };
      delete next[id];
      return next;
    });

    if (!nextId) {
      clearEditorState();
      return;
    }

    setSelectedId(nextId);
  };

  const applyBulkRemoval = (deletedIds: string[]) => {
    const deletedSet = new Set(deletedIds);
    const currentIndex = selectedId === null ? -1 : items.findIndex((item) => item.id === selectedId);
    const remainingItems = items.filter((item) => !deletedSet.has(item.id));

    startTransition(() => {
      removeItems(deletedIds);
    });
    setPendingTextOverrides((current) => {
      const next = { ...current };
      deletedSet.forEach((id) => {
        delete next[id];
      });
      return next;
    });
    setAllWorkspaceSelected(false);
    setSelectedIds([]);

    if (remainingItems.length === 0) {
      clearEditorState();
      return;
    }

    if (selectedId !== null && deletedSet.has(selectedId)) {
      const nextCandidate = remainingItems[currentIndex] ?? remainingItems[currentIndex - 1] ?? remainingItems[0];
      setSelectedId(nextCandidate?.id ?? null);
      setDetail(null);
      return;
    }

    setSelectedId((current) =>
      current && remainingItems.some((item) => item.id === current) ? current : remainingItems[0].id
    );
  };

  const prependHistory = (version: number, editSource: string, vietnameseText: string) => {
    setDetail((current) => {
      if (!current || !selectedId || current.id !== selectedId) return current;
      return {
        ...current,
        history: [
          {
            id: -Date.now(),
            version,
            vietnameseText,
            editedBy: EDITOR_ID,
            editSource,
            createdAt: new Date().toISOString(),
          },
          ...current.history,
        ],
      };
    });
  };

  const applySingleStatusChange = (
    id: string,
    nextStatus: TranslationStatus,
    version: number,
    updatedAt: string,
    editSource: string
  ) => {
    const nextText = draftText.trim();

    updateSelectedItem(id, {
      status: nextStatus,
      version,
      updatedAt,
      lastEditedBy: EDITOR_ID,
      vietnameseText: nextText,
      translatedText: nextText,
    });

    setDetail((current) =>
      current && current.id === id
        ? {
            ...current,
            status: nextStatus,
            version,
            updatedAt,
            lastEditedBy: EDITOR_ID,
            vietnameseText: nextText,
            translatedText: nextText,
          }
        : current
    );

    prependHistory(version, editSource, nextText);

    if (statusFilter !== 'all' && nextStatus !== statusFilter) {
      removeItemAndAdvance(id);
    }
  };

  const queueEvaluationJobs = async (
    translationIds: number[],
    options: {
      autoApprove?: boolean;
      forceApprove?: boolean;
      rowTimeoutMs?: number;
      evaluationMode?: CandidateScore['evaluationMode'];
      chunkSize?: number;
      runCircuitKey?: string;
    } = {}
  ) => {
    const trackedIds = [...new Set(translationIds)];
    const trackedRowIds = trackedIds.map((id) => `target:${id}`);
    const queueableIds = trackedIds.filter((id) => !processingIdSet.has(`target:${id}`));
    if (queueableIds.length === 0) {
      throw new Error('Selected rows are currently processing and cannot be queued again yet.');
    }

    markProcessing(queueableIds.map((id) => `target:${id}`));

    try {
      const response = await fetch('/api/workspace/evaluate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-editor-id': EDITOR_ID,
        },
        body: JSON.stringify({
          translationIds: queueableIds,
          autoApprove: options.autoApprove === true,
          forceApprove: options.forceApprove === true,
          rowTimeoutMs: options.rowTimeoutMs,
          evaluationMode: options.evaluationMode,
          chunkSize: options.chunkSize,
          runCircuitKey: options.runCircuitKey,
        }),
      });

      const payload = await readJsonResponse<WorkspaceEvaluateResponse>(response, '/api/workspace/evaluate');
      if (!response.ok || !payload.success || !payload.data) {
        clearProcessing(trackedRowIds);
        throw new Error(getErrorMessageFromPayload(payload, 'Failed to queue AI evaluation jobs'));
      }

      if (payload.data.queuedCount > 0) {
        trackTranslationIds(queueableIds);
        setProgressToast({
          visible: true,
          total: payload.data.queuedCount,
          completed: 0,
          active: 0,
          pending: payload.data.queuedCount,
          failed: 0,
          trackedIds: queueableIds.map((id) => `target:${id}`),
          hasSeenQueue: false,
        });
        resumeQueuePolling();
      } else {
        clearProcessing(trackedRowIds);
      }

      return payload.data;
    } catch (error) {
      clearProcessing(trackedRowIds);
      throw error;
    }
  };

  const loadApprovedQualityAudit = async () => {
    setApprovedAuditLoading(true);
    setApprovedAuditError(null);
    try {
      const response = await fetch('/api/workspace/approved-quality-audit?maxFindings=1000', {
        cache: 'no-store',
      });
      const payload = await readJsonResponse<ApprovedQualityAuditResponse>(
        response,
        '/api/workspace/approved-quality-audit'
      );
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(getErrorMessageFromPayload(payload, 'Failed to load approved quality audit'));
      }
      setApprovedAudit(payload.data);
    } catch (error) {
      setApprovedAuditError(error instanceof Error ? error.message : 'Failed to load approved quality audit');
    } finally {
      setApprovedAuditLoading(false);
    }
  };

  const handleEvaluateApprovedWarnings = async () => {
    if (!approvedAudit || approvedAuditEvaluating) return;
    const warningIds = approvedAudit.findings
      .filter((finding) => finding.severity === 'warning')
      .map((finding) => finding.translationId);

    if (warningIds.length === 0) {
      setSuccessMessage('No approved warning rows need evaluation.');
      return;
    }

    setApprovedAuditEvaluating(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const result = await queueEvaluationJobs(warningIds, {
        autoApprove: false,
        forceApprove: false,
        evaluationMode: 'quality',
        chunkSize: APPROVED_WARNING_EVALUATION_CHUNK_SIZE,
        rowTimeoutMs: APPROVED_WARNING_EVALUATION_ROW_TIMEOUT_MS,
        runCircuitKey: `approved-warning-review-${Date.now()}`,
      });
      setSuccessMessage(
        result.queuedCount > 0
          ? `Queued evaluate-only quality scoring for ${result.queuedCount} approved warning row${result.queuedCount === 1 ? '' : 's'} one row per job. Review scores before reapproving anything.`
          : 'No approved warning rows were queued for evaluation.'
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to queue approved warning evaluations');
    } finally {
      setApprovedAuditEvaluating(false);
    }
  };

  const queueBatchTranslateJobs = async (translationIds: number[]) => {
    const trackedIds = [...new Set(translationIds)];
    const queueableIds = trackedIds.filter((id) => !processingIdSet.has(`target:${id}`));
    const trackedRowIds = trackedIds.map((id) => `target:${id}`);
    if (queueableIds.length === 0) {
      throw new Error('Selected rows are currently processing and cannot be queued again yet.');
    }

    markProcessing(queueableIds.map((id) => `target:${id}`));

    try {
      const response = await fetch('/api/workspace/batch-translate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ translationIds: queueableIds }),
      });

      const payload = await readJsonResponse<WorkspaceBatchTranslateResponse>(
        response,
        '/api/workspace/batch-translate'
      );
      if (!response.ok || !payload.success || !payload.data) {
        clearProcessing(trackedRowIds);
        throw new Error(getErrorMessageFromPayload(payload, 'Failed to queue batch AI translation jobs'));
      }

      const batchData = payload.data;

      if (batchData.acceptedCount > 0) {
        trackTranslationIds(batchData.acceptedIds);
        setProgressToast({
          visible: true,
          total: batchData.acceptedCount,
          completed: 0,
          active: 0,
          pending: batchData.acceptedCount,
          failed: 0,
          trackedIds: batchData.acceptedIds.map((id) => `target:${id}`),
          hasSeenQueue: false,
        });
        resumeQueuePolling();
      } else {
        clearProcessing(trackedRowIds);
      }

      return batchData;
    } catch (error) {
      clearProcessing(trackedRowIds);
      throw error;
    }
  };

  const createSuggestion = async (source: TranslationSuggestionSource, suggestedText: string) => {
    if (!selectedId) {
      throw new Error('Select a translation before creating a suggestion.');
    }

    const suggestionParams = new URLSearchParams();
    if (selectedProjectId) suggestionParams.set('projectId', selectedProjectId);
    if (selectedFileId) suggestionParams.set('fileId', selectedFileId);
    const suggestionQuery = suggestionParams.toString();
    const response = await fetch(
      `/api/workspace/strings/${encodeURIComponent(selectedId)}/suggestions${suggestionQuery ? `?${suggestionQuery}` : ''}`,
      {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-editor-id': EDITOR_ID,
      },
      body: JSON.stringify({
        suggestedText,
        source,
        sourceId: detail?.sourceId ?? undefined,
        targetLocale: 'Vietnamese',
      }),
      }
    );

    const payload = await readJsonResponse<WorkspaceSuggestionCreateResponse>(
      response,
      `/api/workspace/strings/${selectedId}/suggestions`
    );

    if (!response.ok || !payload.success || !payload.data) {
      throw new Error(getErrorMessageFromPayload(payload, 'Failed to create suggestion'));
    }

    return payload.data;
  };

  const handleSaveSuggestion = async (): Promise<number | null> => {
    if (!detail || !selectedId || savingSuggestion || detailMutationLocked) return null;

    const suggestedText = draftText;
    if (!/\S/u.test(suggestedText)) {
      setErrorMessage('Type a draft suggestion before saving.');
      return null;
    }

    setSavingSuggestion(true);
    setSaveState('saving');
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const result = await createSuggestion('human', suggestedText);
      const savedSuggestion = result.suggestion;
      const draftPatch: Partial<WorkspaceListItem> = {
        displayStatus: 'draft',
        hasSuggestions: true,
        humanDraftSuggestionId: savedSuggestion.id,
        humanDraftText: savedSuggestion.suggestedText,
        suggestionCount: Math.max(Number(detail.suggestionCount ?? 0), 1),
      };
      if (detail.translationId === null) {
        promoteSourceRowToTarget(selectedId, savedSuggestion.translationId, draftPatch);
      } else {
        updateSelectedItem(selectedId, draftPatch);
      }
      const savedOption = normalizeWorkspaceOption(savedSuggestion);
      setSuggestions((current) => [
        savedOption,
        ...current.filter((suggestion) => suggestion.id !== savedOption.id),
      ]);
	      setEditingSuggestionId(null);
      initialDraftTextRef.current = savedSuggestion.suggestedText;
      draftSyncStateRef.current.dirty = false;
	      setDetail((current) =>
        current
          ? {
              ...current,
              id: current.translationId === null ? `target:${savedSuggestion.translationId}` : current.id,
              translationId: savedSuggestion.translationId,
              humanDraftSuggestionId: savedSuggestion.id,
              humanDraftText: savedSuggestion.suggestedText,
              hasSuggestions: true,
              suggestionCount: Math.max(Number(current.suggestionCount ?? 0), 1),
              options: [
                savedOption,
                ...(current.options ?? []).filter((option) => option.id !== savedOption.id),
              ],
            }
          : current
      );
      setSaveState('saved');
      resetDraftHistory();
      setSuccessMessage(result.created ? 'Suggestion saved.' : 'This suggestion already exists.');
      window.setTimeout(() => {
        setSaveState((current) => (current === 'saved' ? 'idle' : current));
      }, 1000);
      return savedSuggestion.translationId;
    } catch (error) {
      setSaveState('error');
      setErrorMessage(error instanceof Error ? error.message : 'Failed to save suggestion');
      return null;
    } finally {
      setSavingSuggestion(false);
    }
  };

  const handleEvaluateSingleSuggestion = async (suggestionId: number, textToEvaluate: string) => {
    if (!detail || !selectedId || evaluatingSuggestionId !== null || detailMutationLocked) return;

    setEvaluatingSuggestionId(suggestionId);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const response = await fetch('/api/workspace/evaluate-single', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-editor-id': EDITOR_ID,
        },
        body: JSON.stringify({
          projectId: detail.projectId,
          englishText: detail.englishText,
          vietnameseText: textToEvaluate,
          ...(suggestionId !== -1 && detail.translationId
            ? {
                translationId: detail.translationId,
                optionKey: suggestionId < 0 ? `history:${Math.abs(suggestionId)}` : `suggestion:${suggestionId}`,
                ...(suggestionId > 0 ? { suggestionId } : {}),
              }
            : {}),
        }),
      });

      const payload = await readJsonResponse<WorkspaceSingleEvaluationResponse>(
        response,
        '/api/workspace/evaluate-single'
      );
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(getErrorMessageFromPayload(payload, 'Failed to evaluate suggestion'));
      }

      const evaluatedSuggestion = payload.data.suggestion;
      if (evaluatedSuggestion) {
        const evaluatedOption = normalizeWorkspaceOption(evaluatedSuggestion);
        setSuggestions((current) =>
          current.map((suggestion) =>
            suggestion.id === evaluatedOption.id ? evaluatedOption : suggestion
          )
        );
        setDetail((current) =>
          current
            ? {
                ...current,
                options: (current.options ?? []).map((option) =>
                  option.id === evaluatedOption.id ? evaluatedOption : option
                ),
              }
            : current
        );
      }

      const scorePercent = Math.round(
        Math.max(0, Math.min(100, payload.data.absoluteScore ?? payload.data.scorePercent ?? payload.data.score * 10))
      );
      setSuccessMessage(`AI Evaluation Score: ${scorePercent}/100. ${payload.data.reasoning}`);
    } catch (err) {
      console.error(err);
      setErrorMessage(err instanceof Error ? err.message : 'An error occurred during evaluation');
    } finally {
      setEvaluatingSuggestionId(null);
    }
  };

  const handleClearEvaluationScores = async (option?: WorkspaceSuggestion) => {
    if (!detail?.translationId || clearingEvaluationKey !== null || detailMutationLocked) return;

    const optionKey = option ? getWorkspaceOptionKey(option) : undefined;
    const clearKey = optionKey ?? 'all';
    setClearingEvaluationKey(clearKey);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const response = await fetch('/api/workspace/evaluation-scores', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          'x-editor-id': EDITOR_ID,
        },
        body: JSON.stringify({
          translationId: detail.translationId,
          ...(optionKey ? { optionKey } : {}),
        }),
      });
      const payload = await readJsonResponse<WorkspaceEvaluationClearResponse>(
        response,
        '/api/workspace/evaluation-scores'
      );

      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(getErrorMessageFromPayload(payload, 'Failed to clear AI evaluation score'));
      }

      if (payload.data.options) {
        const updatedOptions = payload.data.options.map(normalizeWorkspaceOption);
        setSuggestions(updatedOptions);
        setDetail((current) =>
          current && current.translationId === payload.data?.translationId
            ? { ...current, options: updatedOptions }
            : current
        );
      } else if (payload.data.option) {
        const updatedOption = normalizeWorkspaceOption(payload.data.option);
        const updatedOptionKey = getWorkspaceOptionKey(updatedOption);
        setSuggestions((current) =>
          current.map((candidate) =>
            getWorkspaceOptionKey(candidate) === updatedOptionKey ? updatedOption : candidate
          )
        );
        setDetail((current) =>
          current && current.translationId === payload.data?.translationId
            ? {
                ...current,
                options: (current.options ?? []).map((candidate) =>
                  getWorkspaceOptionKey(candidate) === updatedOptionKey ? updatedOption : candidate
                ),
              }
            : current
        );
      }

      setSuccessMessage(
        payload.data.clearedCount > 0
          ? optionKey
            ? 'AI score cleared. Run Evaluate again to rescore this option.'
            : `Cleared ${payload.data.clearedCount} stored AI score${payload.data.clearedCount === 1 ? '' : 's'}. Run Evaluate Options to rescore.`
          : 'No stored AI score was found for this selection.'
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to clear AI evaluation score');
    } finally {
      setClearingEvaluationKey(null);
    }
  };

  const handleEvaluateActiveOptions = async (
    options: {
      autoApprove?: boolean;
      forceApprove?: boolean;
      rowTimeoutMs?: number;
      evaluationMode?: CandidateScore['evaluationMode'];
    } = {}
  ) => {
    if (!detail || !selectedId || evaluatingSuggestionId !== null || detailMutationLocked) return;

    setEvaluatingSuggestionId(-1);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      let translationId = detail.translationId;
      const shouldSaveDirtyDraft = draftSyncStateRef.current.dirty && draftText.trim().length > 0;

      if (shouldSaveDirtyDraft) {
        translationId = (await handleSaveSuggestion()) ?? translationId;
      }

      if (!translationId) {
        setErrorMessage('Save a Vietnamese draft before evaluating options for this row.');
        return;
      }

      const result = await queueEvaluationJobs([translationId], options);
      if ((result.clearedEvaluationCount ?? 0) > 0) {
        refreshSuggestions();
      }
      setSuccessMessage(
        result.queuedCount > 0
          ? `${options.evaluationMode === 'deep' ? 'Queued Deep Evaluate (evaluate-only)' : options.autoApprove ? 'Queued AI evaluation + approval' : 'Queued AI evaluation'} for ${result.eligibleCount} option set${result.eligibleCount === 1 ? '' : 's'}. ${result.clearedEvaluationCount ? `Cleared ${result.clearedEvaluationCount} old score${result.clearedEvaluationCount === 1 ? '' : 's'} first.` : ''}`.trim()
          : result.clearedEvaluationCount
            ? `Cleared ${result.clearedEvaluationCount} old score${result.clearedEvaluationCount === 1 ? '' : 's'}, but no new AI evaluation job was queued.`
            : 'No new AI evaluation jobs were queued for this row.'
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to queue AI evaluation');
    } finally {
      setEvaluatingSuggestionId(null);
    }
  };

  // Returns false without approving when the option has audit warnings and no reason yet: the reason dialog opens instead.
  const handleApproveSuggestion = async (
    optionOrId: WorkspaceSuggestion | number,
    approveOptions: { warningReason?: string; advance?: boolean } = {}
  ): Promise<boolean> => {
    if (!detail || !selectedId || approvingSuggestionId !== null || detailMutationLocked) return false;

    const requestedOption =
      typeof optionOrId === 'number'
        ? suggestionsRef.current.find((suggestion) => suggestion.id === optionOrId) ?? null
        : optionOrId;
    const requestedId = typeof optionOrId === 'number' ? optionOrId : optionOrId.id;

    if (requestedOption && !approveOptions.warningReason) {
      const warnings = getApprovalWarnings(
        buildTranslationReviewAudit({
          sourceText: detail.sourceText ?? detail.englishText ?? '',
          targetText: requestedOption.suggestedText ?? '',
          glossaryEntries: reviewGlossaryEntries,
        })
      );
      if (warnings.length > 0) {
        setErrorMessage(null);
        setWarningReason('');
        setWarningApproval({ option: requestedOption, warnings, advance: approveOptions.advance === true });
        return false;
      }
    }

    setApprovingSuggestionId(requestedId);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      let suggestionId = requestedId;

      if (requestedOption && (requestedOption.kind === 'history' || requestedOption.id < 0)) {
        const materialized = await createSuggestion('human', requestedOption.suggestedText ?? '');
        const materializedOption = normalizeWorkspaceOption(materialized.suggestion);
        suggestionId = materializedOption.id;
        setSuggestions((current) => [
          materializedOption,
          ...current.filter((suggestion) => getWorkspaceOptionKey(suggestion) !== getWorkspaceOptionKey(materializedOption)),
        ]);
        setDetail((current) =>
          current
            ? {
                ...current,
                options: [
                  materializedOption,
                  ...(current.options ?? []).filter(
                    (option) => getWorkspaceOptionKey(option) !== getWorkspaceOptionKey(materializedOption)
                  ),
                ],
              }
            : current
        );
      }

      const response = await fetch(`/api/workspace/suggestions/${suggestionId}/approve`, {
        method: 'POST',
        headers: {
          ...(approveOptions.warningReason ? { 'Content-Type': 'application/json' } : {}),
          'x-editor-id': EDITOR_ID,
        },
        body: approveOptions.warningReason
          ? JSON.stringify({ warningOverrideReason: approveOptions.warningReason })
          : undefined,
      });
      const payload = await readJsonResponse<WorkspaceSuggestionApproveResponse>(
        response,
        `/api/workspace/suggestions/${suggestionId}/approve`
      );

      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(getErrorMessageFromPayload(payload, 'Failed to approve suggestion'));
      }

      applyWorkspaceRowSnapshot(payload.data.workspaceRow);
      setSuccessMessage('Suggestion approved and indexed for semantic memory.');
      return true;
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to approve suggestion');
      return false;
    } finally {
      setApprovingSuggestionId(null);
    }
  };

  const handleDeleteSuggestion = async (suggestionId: number) => {
    if (!detail || deletingSuggestionId !== null || detailMutationLocked) return;

    setConfirmDialog({
      action: 'delete-suggestion',
      suggestionId,
      title: 'Delete this suggestion?',
      description: 'This will permanently remove the selected draft/suggestion.',
      confirmLabel: 'Delete Suggestion',
      tone: 'danger',
    });
  };

  const handleUnapprove = async () => {
    if (!detail || !selectedId || unapproving || detailMutationLocked || normalizeDisplayStatus(detail.displayStatus) !== 'approved') return;
    if (!detail.translationId) {
      setErrorMessage('This source row has no target translation to unapprove yet.');
      return;
    }

    setUnapproving(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const response = await fetch(`/api/workspace/strings/${detail.translationId}/unapprove`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-editor-id': EDITOR_ID,
        },
      });
      const payload = await readJsonResponse<WorkspaceMutationResponse>(
        response,
        `/api/workspace/strings/${detail.translationId}/unapprove`
      );

      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(getErrorMessageFromPayload(payload, 'Failed to unapprove translation'));
      }

      const updatedData = payload.data;
      if (updatedData.workspaceRow) {
        applyWorkspaceRowSnapshot(updatedData.workspaceRow);
      } else {
        applySingleStatusChange(selectedId, 'needs_review', updatedData.version, updatedData.updatedAt, 'unapprove');
      }
      setSuccessMessage(`Moved ${detail.stringKey || detail.instanceId} back to Needs Review.`);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to unapprove translation');
    } finally {
      setUnapproving(false);
    }
  };

  const handleDelete = async () => {
    if (!detail || !selectedId || deleting || detailMutationLocked || processingIdSet.has(selectedId)) return;
    if (!detail.translationId) {
      setErrorMessage('This row only exists in the English source table; there is no Vietnamese target to delete.');
      return;
    }

    setConfirmDialog({
      action: 'delete-translation',
      rowId: selectedId,
      translationId: detail.translationId,
      title: 'Delete this string?',
      description: `This will permanently remove ${detail.stringKey || detail.instanceId} and its version history.`,
      confirmLabel: 'Delete String',
      tone: 'danger',
    });
  };

  const handleInteraction = useCallback((
    event: React.MouseEvent<HTMLElement>,
    id: string,
    index: number,
    isCheckboxClick = false
  ) => {
    if (isCheckboxClick) {
      setAllWorkspaceSelected(false);
    }
    selectionHandleInteraction(event, id, index, isCheckboxClick);
  }, [selectionHandleInteraction]);

  const handleCheckboxInteraction = useCallback((id: string, index: number) => {
    setAllWorkspaceSelected(false);
    selectionHandleCheckboxInteraction(id, index);
  }, [selectionHandleCheckboxInteraction]);

  const toggleSelectAllVisible = useCallback(() => {
    setAllWorkspaceSelected(false);

    if (allVisibleSelected) {
      const selectableSet = new Set(selectableVisibleItemIds);
      setSelectedIds((current) => current.filter((id) => !selectableSet.has(id)));
      return;
    }

    setSelectedIds((current) => [...new Set([...current, ...selectableVisibleItemIds])]);
  }, [allVisibleSelected, selectableVisibleItemIds, setSelectedIds]);

  const selectAllAcrossWorkspace = () => {
    if (totalItems <= 0) {
      return;
    }

    setAllWorkspaceSelected(true);
    setSelectedIds(selectableVisibleItemIds);
    setSuccessMessage(`Selected all ${totalItems} strings in the current workspace scope.`);
  };

  const openFindReplaceModal = useCallback(() => {
    if (listLoadingRef.current) {
      return;
    }
    setReplaceModalOpen(true);
  }, []);

  const closeFindReplaceModal = useCallback(() => {
    if (replacingAll) {
      return;
    }
    setReplaceModalOpen(false);
  }, [replacingAll]);

  const handleClearUnsavedReplacements = useCallback(() => {
    if (Object.keys(pendingTextOverridesRef.current).length === 0) {
      return;
    }
    setPendingTextOverrides({});
    setHistoryStack([]);
    setFutureStack([]);
    setSaveState('idle');
    refreshWorkspaceData({ list: true, detail: true, suggestions: false });
    setSuccessMessage('Cleared local replacement overrides and reloaded workspace rows.');
  }, [refreshWorkspaceData]);

  const handleReplaceAll = () => {
    const needle = replaceFindWhat;
    if (!needle) {
      setErrorMessage('Enter text in "Find what" before running Replace All.');
      return;
    }

    const changes: WorkspaceTextChange[] = [];
    let skippedProtectedMatches = 0;

    for (const item of replaceScopeRows.rows) {
      const currentText = item.vietnameseText;
      const result = replaceWorkspaceText({
        text: currentText,
        findWhat: needle,
        replaceWith: replaceWithValue,
        matchCase: replaceMatchCase,
        includeProtectedSyntax: replaceIncludeProtectedSyntax,
      });
      skippedProtectedMatches += result.skippedProtectedCount;
      if (result.text !== currentText) {
        changes.push({
          id: item.id,
          previous: currentText,
          next: result.text,
        });
      }
    }

    if (changes.length === 0) {
      setErrorMessage(
        skippedProtectedMatches > 0
          ? 'Only protected syntax matches were found. Enable "Include protected syntax" only if you deliberately need to edit placeholders, tags, URLs, or § literals.'
          : `No matches found in ${replaceScopeLabel}.`
      );
      return;
    }

    setReplacingAll(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const operation: WorkspaceEditOperation = {
        label: 'bulk_replace',
        changes,
      };
      pushEditOperation(operation);
      applyTextChanges(operation.changes, 'redo');
      setSaveState('idle');
      setSuccessMessage(
        `Replaced ${replacePreview.matches} match${replacePreview.matches === 1 ? '' : 'es'} in ${changes.length} ${replaceScopeLabel}.` +
          (skippedProtectedMatches > 0 ? ` Skipped ${skippedProtectedMatches} protected match${skippedProtectedMatches === 1 ? '' : 'es'}.` : '')
      );
      setReplaceModalOpen(false);
    } finally {
      setReplacingAll(false);
    }
  };

  const handleRunAiEvaluation = async () => {
    if (allWorkspaceSelected) {
      const estimatedChunks = Math.max(1, Math.ceil(totalItems / 10));
      setConfirmDialog({
        action: 'bulk-ai',
        operation: 'evaluate',
        title: 'Queue bulk AI evaluation?',
        description: `This will evaluate all ${totalItems} rows matching the current Workspace filters in the background, split into about ${estimatedChunks} chunk${estimatedChunks === 1 ? '' : 's'}. Existing active, waiting, or delayed AI rows will be skipped by the worker.`,
        confirmLabel: 'Queue Bulk Evaluate',
        tone: 'warning',
      });
      return;
    }

    if (selectedIds.length === 0 || bulkEvaluating) return;
    if (selectedEvaluableIds.length === 0) {
      setErrorMessage('Select at least one non-approved, non-processing row to run AI evaluation.');
      return;
    }

    setBulkEvaluating(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const result = await queueEvaluationJobs(selectedEvaluableIds);
      clearSelection();
      if ((result.clearedEvaluationCount ?? 0) > 0) {
        refreshSuggestions();
      }
      setSuccessMessage(
        result.queuedCount > 0
          ? `Queued ${result.queuedCount} AI evaluation jobs out of ${result.eligibleCount} eligible selections. ${result.clearedEvaluationCount ? `Cleared ${result.clearedEvaluationCount} old score${result.clearedEvaluationCount === 1 ? '' : 's'} first.` : ''}`.trim()
          : result.clearedEvaluationCount
            ? `Cleared ${result.clearedEvaluationCount} old score${result.clearedEvaluationCount === 1 ? '' : 's'}, but no new AI evaluation jobs were queued.`
            : 'No new AI evaluation jobs were queued for the selected rows.'
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to queue AI evaluation jobs');
    } finally {
      setBulkEvaluating(false);
    }
  };

  const handleRunAiEvaluationAndApprove = async () => {
    if (allWorkspaceSelected) {
      const estimatedChunks = Math.max(1, Math.ceil(totalItems / 10));
      setConfirmDialog({
        action: 'bulk-ai',
        operation: 'evaluate_approve',
        title: 'Queue bulk evaluation + approval?',
        description: `This will re-evaluate all ${totalItems} rows matching the current Workspace filters, including approved rows, then approve only options that pass the current quality gates. Work will run in the background across about ${estimatedChunks} chunk${estimatedChunks === 1 ? '' : 's'}.`,
        confirmLabel: 'Queue Eval + Approve',
        tone: 'warning',
      });
      return;
    }

    if (selectedIds.length === 0 || bulkEvaluateApproving) return;
    if (selectedReevaluationApprovalIds.length === 0) {
      setErrorMessage('Select at least one non-processing row to run AI evaluation + approval.');
      return;
    }

    setBulkEvaluateApproving(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const result = await queueEvaluationJobs(selectedReevaluationApprovalIds, {
        autoApprove: true,
        forceApprove: true,
      });
      clearSelection();
      if ((result.clearedEvaluationCount ?? 0) > 0) {
        refreshSuggestions();
      }
      setSuccessMessage(
        result.queuedCount > 0
          ? `Queued ${result.queuedCount} AI evaluation + approval job${result.queuedCount === 1 ? '' : 's'} out of ${result.eligibleCount} eligible selection${result.eligibleCount === 1 ? '' : 's'}. ${result.clearedEvaluationCount ? `Cleared ${result.clearedEvaluationCount} old score${result.clearedEvaluationCount === 1 ? '' : 's'} first.` : ''}`.trim()
          : result.clearedEvaluationCount
            ? `Cleared ${result.clearedEvaluationCount} old score${result.clearedEvaluationCount === 1 ? '' : 's'}, but no new AI evaluation + approval jobs were queued.`
            : 'No new AI evaluation + approval jobs were queued for the selected rows.'
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to queue AI evaluation + approval jobs');
    } finally {
      setBulkEvaluateApproving(false);
    }
  };

  const buildWorkspaceBulkSelection = useCallback(() => ({
    mode: 'filter' as const,
    filters: {
      projectId: selectedProjectId ?? undefined,
      fileId: selectedFileId ?? undefined,
      packs: workspacePackFilter,
      status: statusFilter !== 'all' ? statusFilter : undefined,
      sourceState: sourceFilter !== 'all' ? sourceFilter : undefined,
      aiScore: aiScoreFilter !== 'all' ? aiScoreFilter : undefined,
      content: contentFilter !== 'all' ? contentFilter : undefined,
      search: deferredSearchQuery.trim() || undefined,
    },
  }), [
    aiScoreFilter,
    contentFilter,
    deferredSearchQuery,
    selectedFileId,
    selectedProjectId,
    sourceFilter,
    statusFilter,
    workspacePackFilter,
  ]);

  const queueEvaluationFilterScope = async (
    options: { autoApprove?: boolean; forceApprove?: boolean } = {}
  ) => {
    const response = await fetch('/api/workspace/evaluate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-editor-id': EDITOR_ID,
      },
      body: JSON.stringify({
        selection: buildWorkspaceBulkSelection(),
        autoApprove: options.autoApprove === true,
        forceApprove: options.forceApprove === true,
      }),
    });
    const payload = await readJsonResponse<WorkspaceEvaluateResponse>(response, '/api/workspace/evaluate');
    if (!response.ok || !payload.success || !payload.data) {
      throw new Error(getErrorMessageFromPayload(payload, 'Failed to queue bulk AI evaluation'));
    }
    return payload.data;
  };

  const queueBatchTranslateFilterScope = async () => {
    const response = await fetch('/api/workspace/batch-translate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-editor-id': EDITOR_ID,
      },
      body: JSON.stringify({
        selection: buildWorkspaceBulkSelection(),
      }),
    });
    const payload = await readJsonResponse<WorkspaceBatchTranslateResponse>(
      response,
      '/api/workspace/batch-translate'
    );
    if (!response.ok || !payload.success || !payload.data) {
      throw new Error(getErrorMessageFromPayload(payload, 'Failed to queue bulk batch AI translation'));
    }
    return payload.data;
  };

  const handleBatchAiTranslate = async () => {
    if (allWorkspaceSelected) {
      const estimatedChunks = Math.max(1, Math.ceil(totalItems / 20));
      setConfirmDialog({
        action: 'bulk-ai',
        operation: 'batch_translate',
        title: 'Queue bulk AI translation?',
        description: `This will translate all ${totalItems} rows matching the current Workspace filters in the background, split into about ${estimatedChunks} chunk${estimatedChunks === 1 ? '' : 's'}. Existing active, waiting, or delayed AI rows will be skipped by the worker.`,
        confirmLabel: 'Queue Batch AI Translate',
        tone: 'warning',
      });
      return;
    }

    if (selectedIds.length === 0 || bulkBatchTranslating) return;
    if (selectedBatchTranslatableIds.length === 0) {
      setErrorMessage('Selected rows are currently processing and cannot be queued again yet.');
      return;
    }

    setBulkBatchTranslating(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const result = await queueBatchTranslateJobs(selectedBatchTranslatableIds);
      clearSelection();
      setSuccessMessage(
        result.acceptedCount > 0
          ? `Queued ${result.acceptedCount} rows for batch AI translation across ${result.chunkCount} chunk${result.chunkCount === 1 ? '' : 's'}.`
          : 'No new batch AI translation jobs were queued for the selected rows.'
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to queue batch AI translation jobs');
    } finally {
      setBulkBatchTranslating(false);
    }
  };

  const handleRunSingleAiEvaluation = async () => {
    if (!detail || !selectedId || singleEvaluating || detailMutationLocked) return;

    const originalSelectedId = selectedId;
    markProcessing([originalSelectedId]);
    setSingleEvaluating(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const generationParams = new URLSearchParams();
      if (selectedProjectId) generationParams.set('projectId', selectedProjectId);
      if (selectedFileId) generationParams.set('fileId', selectedFileId);
      const generationQuery = generationParams.toString();
      const response = await fetch(
        `/api/workspace/strings/${encodeURIComponent(selectedId)}/generate-ai-suggestion${generationQuery ? `?${generationQuery}` : ''}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-editor-id': EDITOR_ID,
          },
          body: JSON.stringify({}),
        }
      );
      const payload = await readJsonResponse<WorkspaceSuggestionCreateResponse>(
        response,
        `/api/workspace/strings/${selectedId}/generate-ai-suggestion`
      );

      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(getErrorMessageFromPayload(payload, 'Failed to generate AI suggestion'));
      }

      const queuedSuggestion = normalizeWorkspaceOption(payload.data.suggestion);
      const translationId = payload.data.translationId ?? queuedSuggestion.translationId;
      const queuePatch: Partial<WorkspaceListItem> = {
        aiProcessing: true,
        aiProcessingSuggestionId: queuedSuggestion.id,
        hasSuggestions: true,
        displayStatus: detail.displayStatus === 'approved' ? detail.displayStatus : 'ai_suggested',
        suggestionCount: Math.max(Number(detail.suggestionCount ?? 0), 1),
      };

      if (detail.translationId === null) {
        promoteSourceRowToTarget(originalSelectedId, translationId, queuePatch);
      } else {
        updateSelectedItem(originalSelectedId, queuePatch);
      }
      clearProcessing([originalSelectedId]);
      markProcessing([`target:${translationId}`]);

      setSuggestions((current) => [
        queuedSuggestion,
        ...current.filter((suggestion) => suggestion.optionKey !== queuedSuggestion.optionKey),
      ]);
      setDetail((current) =>
        current
          ? {
              ...current,
              id: current.translationId === null ? `target:${translationId}` : current.id,
              translationId,
              aiProcessing: true,
              aiProcessingSuggestionId: queuedSuggestion.id,
              hasSuggestions: true,
              displayStatus: current.displayStatus === 'approved' ? current.displayStatus : 'ai_suggested',
              suggestionCount: Math.max(Number(current.suggestionCount ?? 0), 1),
              options: [
                queuedSuggestion,
                ...(current.options ?? []).filter((option) => option.optionKey !== queuedSuggestion.optionKey),
              ],
            }
          : current
      );
      trackTranslationIds([translationId]);
      resumeQueuePolling();

      setSuccessMessage(
        payload.data.created
          ? `Initiated AI suggestion for ${detail.stringKey || detail.instanceId}.`
          : 'This AI suggestion is already in progress or exists.'
      );
    } catch (error) {
      clearProcessing([originalSelectedId]);
      setErrorMessage(error instanceof Error ? error.message : 'Failed to generate AI suggestion');
    } finally {
      setSingleEvaluating(false);
    }
  };

  const handleBulkApprove = async () => {
    if (allWorkspaceSelected) {
      setErrorMessage('Select-all across workspace currently supports bulk delete only.');
      return;
    }

    if (selectedIds.length === 0 || bulkApproving) return;
    if (selectedApprovableIds.length === 0) {
      setErrorMessage('Select at least one non-approved, non-processing row to auto approve.');
      return;
    }

    setBulkApproving(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const response = await fetch('/api/workspace/strings/bulk-approve', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-editor-id': EDITOR_ID,
        },
        body: JSON.stringify({ ids: selectedApprovableIds }),
      });

      const payload = await readJsonResponse<WorkspaceBulkApproveResponse>(
        response,
        '/api/workspace/strings/bulk-approve'
      );
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(getErrorMessageFromPayload(payload, 'Failed to bulk approve translations'));
      }

      clearSelection();
      refreshWorkspaceData({ list: true, detail: true, suggestions: true });
      const message =
        payload.data.skippedCount > 0
          ? `Đã duyệt ${payload.data.approvedCount} dòng; bỏ qua ${payload.data.skippedCount} dòng.`
          : `Đã duyệt ${payload.data.approvedCount} dòng.`;
      setSuccessMessage(message);
      const undoEntries = toBulkApprovalUndoEntries(payload.data);
      setBulkApproveUndo(undoEntries.length > 0 ? { entries: undoEntries, message } : null);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to bulk approve translations');
    } finally {
      setBulkApproving(false);
    }
  };

  const handleBulkApproveBest = async () => {
    if (allWorkspaceSelected) {
      setErrorMessage('Select-all across workspace currently supports queued AI work and bulk delete only.');
      return;
    }

    if (selectedIds.length === 0 || bulkApprovingBest) return;
    if (selectedApprovableIds.length === 0) {
      setErrorMessage('Select at least one non-approved, non-processing row with evaluated options.');
      return;
    }

    setBulkApprovingBest(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const response = await fetch('/api/workspace/strings/bulk-approve-best', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-editor-id': EDITOR_ID,
        },
        body: JSON.stringify({ ids: selectedApprovableIds }),
      });

      const payload = await readJsonResponse<WorkspaceBulkApproveResponse>(
        response,
        '/api/workspace/strings/bulk-approve-best'
      );
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(getErrorMessageFromPayload(payload, 'Failed to bulk approve best options'));
      }

      clearSelection();
      refreshWorkspaceData({ list: true, detail: true, suggestions: true });
      setSuccessMessage(
        payload.data.skippedCount > 0
          ? `Approved ${payload.data.approvedCount} best options. ${payload.data.skippedCount} skipped.`
          : `Approved ${payload.data.approvedCount} best options successfully.`
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to bulk approve best options');
    } finally {
      setBulkApprovingBest(false);
    }
  };

  const handleUndoBulkApprove = async () => {
    if (!bulkApproveUndo || undoingBulkApprove) return;
    const { entries } = bulkApproveUndo;
    setUndoingBulkApprove(true);
    setErrorMessage(null);

    try {
      const response = await fetch('/api/workspace/strings/bulk-approve/revert', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-editor-id': EDITOR_ID,
        },
        body: JSON.stringify({ entries }),
      });
      const payload = await readJsonResponse<WorkspaceBulkApprovalRevertResponse>(
        response,
        '/api/workspace/strings/bulk-approve/revert'
      );
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(getErrorMessageFromPayload(payload, 'Không hoàn tác được lần duyệt hàng loạt.'));
      }

      refreshWorkspaceData({ list: true, detail: true, suggestions: true });
      // A newer bulk approve may have finished meanwhile; keep its undo button and message.
      if (bulkApproveUndoRef.current?.entries !== entries) return;
      setBulkApproveUndo(null);
      setSuccessMessage(
        payload.data.skippedCount > 0
          ? `Đã hoàn tác ${payload.data.revertedCount} dòng về trạng thái trước khi duyệt; ${payload.data.skippedCount} dòng đã bị sửa sau đó nên giữ nguyên.`
          : `Đã hoàn tác ${payload.data.revertedCount} dòng về trạng thái trước khi duyệt.`
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không hoàn tác được lần duyệt hàng loạt.');
    } finally {
      setUndoingBulkApprove(false);
    }
  };

  const handleBulkUnapprove = async () => {
    if (allWorkspaceSelected) {
      setErrorMessage('Select-all across workspace currently supports bulk delete only.');
      return;
    }

    if (selectedIds.length === 0 || bulkUnapproving) return;
    if (selectedUnapprovableIds.length === 0) {
      setErrorMessage('Select at least one approved, non-processing row to unapprove.');
      return;
    }

    setBulkUnapproving(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const response = await fetch('/api/workspace/strings/bulk-unapprove', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-editor-id': EDITOR_ID,
        },
        body: JSON.stringify({ ids: selectedUnapprovableIds }),
      });

      const payload = await readJsonResponse<WorkspaceBulkUnapproveResponse>(
        response,
        '/api/workspace/strings/bulk-unapprove'
      );
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(getErrorMessageFromPayload(payload, 'Failed to bulk unapprove translations'));
      }

      clearSelection();
      refreshWorkspaceData({ list: true, detail: true, suggestions: true });
      setSuccessMessage(
        payload.data.skippedCount > 0
          ? `Moved ${payload.data.unapprovedCount} strings back to Needs Review. ${payload.data.skippedCount} skipped.`
          : `Moved ${payload.data.unapprovedCount} strings back to Needs Review.`
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to bulk unapprove translations');
    } finally {
      setBulkUnapproving(false);
    }
  };

  const handleCancelRemaining = async () => {
    if (cancellingQueue) return;

    if (queueSnapshot.queuedCount <= 0) {
      setSuccessMessage(
        queueSnapshot.processingCount > 0
          ? `${queueSnapshot.processingCount} AI task${queueSnapshot.processingCount === 1 ? '' : 's'} already running. Stop queued is only available for pending jobs.`
          : 'No queued AI tasks were found.'
      );
      resumeQueuePolling();
      return;
    }

    setConfirmDialog({
      action: 'cancel-remaining',
      title: 'Stop queued AI tasks?',
      description: 'This removes waiting or delayed AI jobs only. Running jobs are left untouched.',
      confirmLabel: 'Stop Queued',
      tone: 'warning',
    });
  };

  const handleBulkDelete = async () => {
    if (selectedCount === 0 || bulkDeleting) return;

    const deleteEntireScope = allWorkspaceSelected;

    const deletableIds = deleteEntireScope
      ? []
      : selectedRows
          .filter((row) => row.translationId !== null && !processingIdSet.has(row.id))
          .map((row) => row.translationId as number);
    if (!deleteEntireScope && deletableIds.length === 0) {
      setErrorMessage('Selected rows are currently processing and cannot be deleted right now.');
      return;
    }

    setConfirmDialog({
      action: 'bulk-delete',
      deleteEntireScope,
      deletableIds,
      title: deleteEntireScope ? 'Delete all strings in scope?' : 'Delete selected strings?',
      description: deleteEntireScope
        ? `This will permanently remove all ${totalItems} strings in the current workspace scope and their version history.`
        : `This will permanently remove ${deletableIds.length} selected strings and their version history.`,
      confirmLabel: deleteEntireScope ? 'Delete All in Scope' : 'Delete Selected Strings',
      tone: 'danger',
    });
  };

  const handleApplyTranslationMemory = async (text: string, sourceLabel: string) => {
    if (!detail || detailMutationLocked) return;

    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const result = await createSuggestion('tm', text);
      refreshSuggestions();
      setSuccessMessage(
        result.created
          ? `Added translation memory suggestion from ${sourceLabel}.`
          : `Translation memory suggestion from ${sourceLabel} already exists.`
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to add translation memory suggestion');
    }
  };

  // One click: add the memory text as a TM suggestion, then approve it through the normal approve flow.
  const handleApproveExactMemoryMatch = async (text: string, sourceLabel: string, matchKey: string) => {
    if (!detail || detailMutationLocked || approvingSuggestionId !== null || approvingExactMatchRef.current) return;
    if (!selectedId || suggestionsLoadedFor !== selectedId) {
      setErrorMessage('Vietnamese Options for this row are still loading. Try again once they appear.');
      return;
    }

    // Evaluation blockers live on the loaded options (deduplicated by text), so match by text before creating.
    const blockedMessage =
      'This translation already has evaluation blockers or could not be checked. Review it in Vietnamese Options before approving.';
    const sameText = (suggestion: WorkspaceSuggestion) =>
      getWorkspaceOptionTextKey(suggestion.suggestedText ?? suggestion.text ?? '') === getWorkspaceOptionTextKey(text);
    if (suggestionsRef.current.some((suggestion) => sameText(suggestion) && hasBlockingEvaluationRisk(suggestion))) {
      setErrorMessage(blockedMessage);
      return;
    }

    approvingExactMatchRef.current = true;
    setApprovingExactMatchKey(matchKey);
    // 0 matches no option: it disables every other approve control (and the Enter shortcut) during creation.
    setApprovingSuggestionId(0);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const result = await createSuggestion('tm', text);
      const option = normalizeWorkspaceOption(result.suggestion);
      if (hasBlockingEvaluationRisk(option)) {
        refreshSuggestions();
        setErrorMessage(blockedMessage);
        return;
      }

      if (await handleApproveSuggestion(option)) {
        setSuccessMessage(`Approved the exact translation memory match from ${sourceLabel}.`);
      } else {
        refreshSuggestions();
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to approve translation memory match');
    } finally {
      approvingExactMatchRef.current = false;
      setApprovingExactMatchKey(null);
      setApprovingSuggestionId(null);
    }
  };

  const handleDeleteSemanticMemory = async (memoryId: number) => {
    if (!detail || deletingMemoryId !== null) {
      return;
    }

    setDeletingMemoryId(memoryId);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const response = await fetch(`/api/workspace/memory/${memoryId}`, {
        method: 'DELETE',
        headers: {
          'x-editor-id': EDITOR_ID,
        },
      });
      const payload = await readJsonResponse<WorkspaceMemoryDeleteResponse>(
        response,
        `/api/workspace/memory/${memoryId}`
      );

      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(getErrorMessageFromPayload(payload, 'Failed to delete vector memory record.'));
      }

      setDetail((current) =>
        current
          ? {
              ...current,
              vectorContext: current.vectorContext.filter((entry) => entry.memoryId !== memoryId),
              translationMemory: current.translationMemory.filter((entry) => entry.memoryId !== memoryId),
            }
          : current
      );
      setSemanticContext((current) => ({
        ...current,
        vectorContext: current.vectorContext.filter((entry) => entry.memoryId !== memoryId),
        translationMemory: current.translationMemory.filter((entry) => entry.memoryId !== memoryId),
      }));
      setSuccessMessage('Vector memory record deleted.');
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to delete vector memory record.');
    } finally {
      setDeletingMemoryId(null);
    }
  };

  const handleConfirmDialog = async () => {
    if (!confirmDialog) return;

    setErrorMessage(null);
    setSuccessMessage(null);

    if (confirmDialog.action === 'delete-suggestion') {
      setDeletingSuggestionId(confirmDialog.suggestionId);

      try {
        const response = await fetch(`/api/workspace/suggestions/${confirmDialog.suggestionId}`, {
          method: 'DELETE',
          headers: {
            'x-editor-id': EDITOR_ID,
          },
        });
        const payload = await readJsonResponse<WorkspaceSuggestionDeleteResponse>(
          response,
          `/api/workspace/suggestions/${confirmDialog.suggestionId}`
        );

        if (!response.ok || !payload.success || !payload.data) {
          throw new Error(getErrorMessageFromPayload(payload, 'Failed to delete suggestion'));
        }

        if (payload.data.workspaceRow) {
          applyWorkspaceRowSnapshot(payload.data.workspaceRow);
        } else {
          setSuggestions((current) => current.filter((suggestion) => suggestion.id !== payload.data!.deletedId));
        }
        setEditingSuggestionId((current) => (current === payload.data!.deletedId ? null : current));
        setSuccessMessage('Suggestion deleted.');
        setConfirmDialog(null);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Failed to delete suggestion');
      } finally {
        setDeletingSuggestionId(null);
      }
      return;
    }

    if (confirmDialog.action === 'delete-translation') {
      if (!confirmDialog.translationId) {
        setErrorMessage('This source row has no target translation to delete.');
        setConfirmDialog(null);
        return;
      }
      setDeleting(true);

      try {
        const response = await fetch(`/api/workspace/strings/${confirmDialog.translationId}`, {
          method: 'DELETE',
          headers: {
            'x-editor-id': EDITOR_ID,
          },
        });
        const payload = await readJsonResponse<WorkspaceDeleteResponse>(
          response,
          `/api/workspace/strings/${confirmDialog.translationId} delete`
        );

        if (!response.ok || !payload.success || !payload.data) {
          throw new Error(getErrorMessageFromPayload(payload, 'Failed to delete translation'));
        }

        const deletedRowId = `target:${payload.data.id}`;
        if (payload.data.replacement) {
          const replacement = payload.data.replacement;
          setItems((current) =>
            current.map((item) => (item.id === deletedRowId ? { ...item, ...replacement } : item))
          );
          setSelectedIds((current) => current.map((id) => (id === deletedRowId ? replacement.id : id)));
          setSelectedId(replacement.id);
          setDetail(replacement);
          setSuggestions([]);
        } else {
          removeItemAndAdvance(deletedRowId);
          setSelectedIds((current) => current.filter((id) => id !== deletedRowId));
        }
        setSuccessMessage('String deleted successfully.');
        setConfirmDialog(null);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Failed to delete translation');
      } finally {
        setDeleting(false);
      }
      return;
    }

    if (confirmDialog.action === 'cancel-remaining') {
      setCancellingQueue(true);

      try {
        const response = await fetch('/api/workspace/queue-cancel', {
          method: 'POST',
        });
        const payload = await readJsonResponse<WorkspaceQueueCancelResponse>(
          response,
          '/api/workspace/queue-cancel'
        );

        if (!response.ok || !payload.success || !payload.data) {
          throw new Error(getErrorMessageFromPayload(payload, 'Failed to cancel pending jobs'));
        }

        const cancelledQueuedCount = payload.data.cancelledQueuedCount ?? payload.data.cancelledCount;
        const activeUntouchedCount = payload.data.activeUntouchedCount ?? 0;
        const failedSuggestionCount = payload.data.failedSuggestionCount ?? 0;
        const resultParts = [
          cancelledQueuedCount > 0 ? `${cancelledQueuedCount} queued jobs` : null,
          failedSuggestionCount > 0 ? `${failedSuggestionCount} AI placeholders` : null,
        ].filter((part): part is string => Boolean(part));

        const activeMessage =
          activeUntouchedCount > 0
            ? ` ${activeUntouchedCount} running task${activeUntouchedCount === 1 ? ' was' : 's were'} left running.`
            : '';
        setSuccessMessage(
          resultParts.length > 0
            ? `Stopped ${resultParts.join(', ')}.${activeMessage}`
            : `No queued AI tasks were found.${activeMessage}`
        );
        resumeQueuePolling();
        refreshSuggestions();
        refreshDetail();
        setConfirmDialog(null);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Failed to cancel pending jobs');
      } finally {
        setCancellingQueue(false);
      }
      return;
    }

    if (confirmDialog.action === 'bulk-ai') {
      const operation = confirmDialog.operation;
      if (operation === 'batch_translate') {
        setBulkBatchTranslating(true);
      } else if (operation === 'evaluate_approve') {
        setBulkEvaluateApproving(true);
      } else {
        setBulkEvaluating(true);
      }

      try {
        if (operation === 'batch_translate') {
          const result = await queueBatchTranslateFilterScope();
          clearSelection();
          setSuccessMessage(
            result.bulkJobId
              ? `Queued bulk batch AI translation for ${totalItems} matching rows. Track job ${result.bulkJobId} in AI Tasks.`
              : 'Queued bulk batch AI translation. Open AI Tasks to monitor progress.'
          );
        } else {
          const result = await queueEvaluationFilterScope({
            autoApprove: operation === 'evaluate_approve',
            forceApprove: operation === 'evaluate_approve',
          });
          clearSelection();
          setSuccessMessage(
            result.bulkJobId
              ? `Queued bulk ${operation === 'evaluate_approve' ? 'evaluation + approval' : 'AI evaluation'} for ${totalItems} matching rows. Track job ${result.bulkJobId} in AI Tasks.`
              : `Queued bulk ${operation === 'evaluate_approve' ? 'evaluation + approval' : 'AI evaluation'}. Open AI Tasks to monitor progress.`
          );
        }
        resumeQueuePolling();
        setConfirmDialog(null);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Failed to queue bulk AI work');
      } finally {
        setBulkBatchTranslating(false);
        setBulkEvaluateApproving(false);
        setBulkEvaluating(false);
      }
      return;
    }

    if (confirmDialog.action === 'bulk-delete') {
      setBulkDeleting(true);

      try {
        const response = await fetch('/api/workspace/strings/bulk-delete', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-editor-id': EDITOR_ID,
          },
          body: JSON.stringify(
            confirmDialog.deleteEntireScope
              ? {
                  scope: 'all',
                  filters: {
                    fileId: selectedFileId ?? undefined,
                    status: statusFilter !== 'all' ? statusFilter : undefined,
                    search: searchQuery.trim() || undefined,
                  },
                }
              : { ids: confirmDialog.deletableIds }
          ),
        });

        const payload = await readJsonResponse<WorkspaceBulkDeleteResponse>(
          response,
          '/api/workspace/strings/bulk-delete'
        );
        if (!response.ok || !payload.success || !payload.data) {
          throw new Error(getErrorMessageFromPayload(payload, 'Failed to bulk delete translations'));
        }

        if (confirmDialog.deleteEntireScope) {
          clearSelection();
          clearEditorState();
          setItems([]);
          setPendingTextOverrides({});
          setHistoryStack([]);
          setFutureStack([]);
          refreshWorkspaceData({ list: true, detail: true, suggestions: true });
          setSuccessMessage(`Deleted ${payload.data.deletedCount} strings across the entire workspace scope.`);
        } else {
          applyBulkRemoval((payload.data.deletedIds ?? []).map((id) => `target:${id}`));
          setSuccessMessage(`Deleted ${payload.data.deletedCount} selected strings successfully.`);
        }

        setConfirmDialog(null);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Failed to bulk delete translations');
      } finally {
        setBulkDeleting(false);
      }
    }
  };

  const handleApproveSuggestionRef = useRef(handleApproveSuggestion);
  const handleBulkApproveRef = useRef(handleBulkApprove);
  handleApproveSuggestionRef.current = handleApproveSuggestion;
  handleBulkApproveRef.current = handleBulkApprove;

  const selectNextWorkspaceRow = useCallback(() => {
    const currentSelectedId = selectedIdRef.current;
    const safeItems = itemsRef.current;
    if (!currentSelectedId || safeItems.length === 0) return;
    const currentIndex = safeItems.findIndex((item) => item.id === currentSelectedId);
    if (currentIndex >= 0 && currentIndex < safeItems.length - 1) {
      setSelectedId(safeItems[currentIndex + 1].id);
    }
  }, [setSelectedId]);

  const handleApproveRecommendedAndAdvance = useCallback(async () => {
    const safeSuggestions = suggestionsRef.current;
    const recommended = safeSuggestions.find(isSafeRecommendedWorkspaceOption);
    if (!recommended) {
      setErrorMessage('No safe recommended/best option is available for Ctrl+Enter. Run Evaluate or resolve blocking warnings first.');
      return;
    }

    const approved = await handleApproveSuggestionRef.current(recommended, { advance: true });
    if (approved) {
      selectNextWorkspaceRow();
    }
  }, [selectNextWorkspaceRow]);

  const handleApproveRecommendedAndAdvanceRef = useRef(handleApproveRecommendedAndAdvance);
  handleApproveRecommendedAndAdvanceRef.current = handleApproveRecommendedAndAdvance;

  const handleCopyInstanceId = useCallback(async (instanceId: string) => {
    try {
      await navigator.clipboard.writeText(instanceId);
      setSuccessMessage(`Copied ${instanceId} to clipboard.`);
    } catch {
      setErrorMessage('Failed to copy Instance ID.');
    }
  }, []);

  const handleCopySourceText = useCallback(async (englishText: string) => {
    try {
      await navigator.clipboard.writeText(englishText);
      setSuccessMessage('Copied source text to clipboard.');
    } catch {
      setErrorMessage('Failed to copy source text.');
    }
  }, []);

  const handleRetryDetail = () => {
    if (!selectedId || detailLoading) return;
    retryDetail();
  };

  const handleRetryWorkspaceSync = useCallback(() => {
    if (workspaceKind !== 'vanilla') {
      refreshList();
      return;
    }

    if (!selectedFileId) {
      setErrorMessage('Cannot sync workspace because no workspace file is selected.');
      return;
    }

    setLastWorkspaceSyncSummary(null);
    void runVanillaWorkspaceSync({ manual: true });
  }, [refreshList, runVanillaWorkspaceSync, selectedFileId, workspaceKind]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (warningApproval) return;
      const isMod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      const target = event.target as HTMLElement | null;
      const isEditableTarget =
        !!target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      const inFindReplaceModal = Boolean(target?.closest('[data-find-replace-modal="true"]'));
      const inDraftTextarea = target === draftTextareaRef.current;

      if (key === 'escape' && replaceModalOpen && !replacingAll) {
        event.preventDefault();
        closeFindReplaceModal();
        return;
      }

      if (key === 'escape' && !replaceModalOpen && !isEditableTarget) {
        if (selectedIds.length > 0) {
          event.preventDefault();
          clearSelection();
          return;
        } else if (selectedId) {
          event.preventDefault();
          clearSelection();
          return;
        }
      }

      if (key === 'tab' && !isMod && !isEditableTarget) {
        event.preventDefault();
        const safeItems = itemsRef.current;
        if (safeItems.length === 0) return;
        const currentIndex = selectedId === null ? -1 : safeItems.findIndex(i => i.id === selectedId);

        if (event.shiftKey) {
          if (currentIndex > 0) {
            setSelectedId(safeItems[currentIndex - 1].id);
          }
        } else {
          if (currentIndex >= 0 && currentIndex < safeItems.length - 1) {
            setSelectedId(safeItems[currentIndex + 1].id);
          } else if (currentIndex === -1 && safeItems.length > 0) {
            setSelectedId(safeItems[0].id);
          }
        }
        return;
      }

      if (key === 'enter' && !isMod && !isEditableTarget) {
        if (selectedIds.length > 0) {
          event.preventDefault();
          void handleBulkApproveRef.current();
          return;
        } else if (selectedId) {
          // No bulk selection, just one item selected
          event.preventDefault();

          const safeSuggestions = suggestionsRef.current;
          if (safeSuggestions && safeSuggestions.length > 0) {
              const topSuggestion =
                safeSuggestions.find(
                  (suggestion) =>
                    !suggestion.isScoreStale &&
                    (suggestion.autoApproveEligible === true ||
                      (suggestion.isRecommended === true && !hasBlockingEvaluationRisk(suggestion)))
                ) ?? safeSuggestions[0];
              if (topSuggestion && topSuggestion.id) {
                  if (hasBlockingEvaluationRisk(topSuggestion)) return;
                  void handleApproveSuggestionRef.current(topSuggestion);
              }
          }
        }
      }

      const shortcut = getWorkspaceShortcutAction(event, {
        modalOpen: replaceModalOpen || confirmDialog !== null,
        inOtherEditable: isEditableTarget && !inDraftTextarea,
      });
      if (shortcut) {
        event.preventDefault();
        if (shortcut.type === 'jump-unapproved') {
          const safeItems = itemsRef.current;
          const currentIndex = selectedId === null ? -1 : safeItems.findIndex((item) => item.id === selectedId);
          const nextIndex = findNextUnapprovedIndex(safeItems, currentIndex, shortcut.direction);
          if (nextIndex !== null) setSelectedId(safeItems[nextIndex].id);
        } else if (!selectedId) {
          return;
        } else if (shortcut.type === 'copy-source') {
          handleCopySourceToDraft();
        } else if (!suggestionsLoading && suggestionsLoadedFor === selectedId) {
          // Options from the previous row stay in state until the new row's fetch succeeds.
          const suggestion = displaySuggestions[shortcut.index];
          if (suggestion) handleEditSuggestion(suggestion);
        }
        return;
      }

      if (!isMod) {
        return;
      }

      if (key === 'enter') {
        event.preventDefault();
        void handleApproveRecommendedAndAdvanceRef.current();
        return;
      }

      if (key === 'h' || key === 'f') {
        event.preventDefault();
        openFindReplaceModal();
        return;
      }

      if (inFindReplaceModal && isEditableTarget) {
        return;
      }

      if (isEditableTarget) {
        if (inDraftTextarea && key === 'z' && !event.shiftKey) {
          event.preventDefault();
          handleDraftUndo();
          return;
        }
        if (inDraftTextarea && (key === 'y' || (key === 'z' && event.shiftKey))) {
          event.preventDefault();
          handleDraftRedo();
        }
        return;
      }

      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        handleUndo();
        return;
      }

      if (key === 'y' || (key === 'z' && event.shiftKey)) {
        event.preventDefault();
        handleRedo();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    clearSelection,
    closeFindReplaceModal,
    confirmDialog,
    displaySuggestions,
    handleCopySourceToDraft,
    handleDraftRedo,
    handleDraftUndo,
    handleEditSuggestion,
    handleRedo,
    handleUndo,
    openFindReplaceModal,
    replaceModalOpen,
    replacingAll,
    selectedId,
    selectedIds.length,
    setSelectedId,
    suggestionsLoadedFor,
    suggestionsLoading,
    warningApproval,
  ]);

  const editingOption = editingSuggestionId === null
    ? null
    : suggestions.find((suggestion) => suggestion.id === editingSuggestionId) ?? null;
  const editingOptionIsApproved = isWorkspaceOptionApproved(detail, editingOption);
  const listErrorForDisplay = focusedExternalItem ? null : listError;
  const activeErrorMessage = errorMessage ?? optionsError ?? listErrorForDisplay;
  const showBulkBar = selectedCount > 0;
  const baseWorkspaceScreenState = useWorkspaceScreenState({
    optionsLoading,
    optionsError,
    listError: listErrorForDisplay,
    isEmptyModScope,
    selectedProjectId,
    selectedFileId,
    syncingWorkspace: syncingWorkspaceFromDictionary,
    listState,
    emptyReason,
    hasLoadedWorkspace: hasLoadedList,
  });
  const workspaceScreenState =
    focusedExternalItem &&
    (baseWorkspaceScreenState === 'empty_filtered' ||
      baseWorkspaceScreenState === 'empty_unsynced' ||
      baseWorkspaceScreenState === 'empty_truly_empty' ||
      baseWorkspaceScreenState === 'error' ||
      baseWorkspaceScreenState === 'loading' ||
      baseWorkspaceScreenState === 'scope_unresolved')
      ? 'ready'
      : baseWorkspaceScreenState;
  const showWorkspaceEmpty =
    workspaceScreenState === 'empty_filtered' ||
    workspaceScreenState === 'empty_unsynced' ||
    workspaceScreenState === 'empty_truly_empty';
  const isVanillaWithNoSelectedPacks = workspaceKind === 'vanilla' && selectedPackKeys.length === 0;
  const workspaceScopeDebug = useMemo(() => {
    if (!showWorkspaceEmpty) {
      return null;
    }

    const projectName =
      projectOptions.find((option) => option.id === selectedProjectId)?.name ?? selectedProjectId ?? 'Unknown';
    const fileTitle =
      fileOptions.find((option) => option.id === selectedFileId)?.title ?? selectedFileId ?? 'Unknown';
    const scopedSyncSummary =
      lastWorkspaceSyncSummary && lastWorkspaceSyncSummary.scopeKey === scopeKey
        ? lastWorkspaceSyncSummary.data
        : null;
    const sourceRows = scopedSyncSummary?.syncedCount ?? scopeTotal;
    const projectedRows = scopedSyncSummary?.scopeTotalAfterSync ?? scopeTotal;

    const headline =
      isVanillaWithNoSelectedPacks
        ? 'No pack scopes are selected. Use Select All or choose at least one pack to query Dictionary source rows.'
        : workspaceScreenState === 'empty_filtered'
        ? 'Rows exist in this workspace scope, but the current filters or search query hide them.'
        : workspaceScreenState === 'empty_unsynced'
          ? sourceRows === 0
            ? 'No English Dictionary source rows exist for this selected pack scope yet. Upload a Dictionary CSV first.'
            : projectedRows === 0
              ? 'Source strings were found, but no target translations match the selected filters.'
              : null
          : 'This selected workspace scope does not have any English Dictionary source rows yet.';

    return {
      headline,
      projectName,
      fileTitle,
      sourceRows,
      projectedRows,
      filteredRows: totalItems,
      resolvedScope,
    };
  }, [
    fileOptions,
    isVanillaWithNoSelectedPacks,
    lastWorkspaceSyncSummary,
    projectOptions,
    resolvedScope,
    selectedFileId,
    selectedProjectId,
    showWorkspaceEmpty,
    scopeKey,
    scopeTotal,
    totalItems,
    workspaceScreenState,
  ]);
  const computeWorkspaceItemKey = useCallback((_: number, item: WorkspaceListItemHook) => item.id, []);
  const renderWorkspaceListItem = useCallback(
    (index: number, item: WorkspaceListItemHook) => {
      const rowIsProcessing = processingIdSet.has(item.id);
      const rowIsUnsaved = pendingTextOverrides[item.id] !== undefined;
      const rowQueueItem =
        item.translationId !== null ? queueItemsByTranslationId.get(item.translationId) ?? null : null;

      return (
        <div className="pb-2">
          <WorkspaceListRow
            item={item}
            index={index}
            isActive={selectedId === item.id}
            isSelected={selectedIdSet.has(item.id)}
            isProcessing={rowIsProcessing}
            isExternalFocusHighlighted={highlightedExternalRowId === item.id}
            aiQueueState={getWorkspaceRowQueueState(rowQueueItem)}
            aiTaskKind={rowQueueItem?.taskKind}
            aiQueueError={rowQueueItem?.errorMessage}
            hasSuggestions={item.hasSuggestions}
            isUnsaved={rowIsUnsaved}
            onRowSelect={handleInteraction}
            onRowToggleSelect={handleCheckboxInteraction}
            onCopyInstanceId={handleCopyInstanceId}
          />
        </div>
      );
    },
    [
      handleCheckboxInteraction,
      handleCopyInstanceId,
      handleInteraction,
      pendingTextOverrides,
      processingIdSet,
      queueItemsByTranslationId,
      selectedId,
      selectedIdSet,
      highlightedExternalRowId,
    ]
  );
  const sourceDiff = useMemo(() => {
    if (!detail) return null;
    const previousText = detail.sourceChangeSummary?.previousText ?? detail.previousSourceText ?? null;
    const currentText = detail.sourceChangeSummary?.currentText ?? detail.currentSourceText ?? detail.sourceText ?? '';
    if (!detail.sourceContentChanged || !previousText || previousText === currentText) return null;
    return buildTextDiff(previousText, currentText);
  }, [detail]);
  const sourceMissing = detail?.sourceLifecycle === 'missing' || Boolean(detail?.sourceChangeSummary?.missing);

  // Vanilla rows span many pack files, so only a single selected pack maps to one exportable file.
  const exportFileId =
    workspaceKind === 'vanilla'
      ? selectedPackKeys.length === 1
        ? (fileOptions.find((option) => option.sourceScopeKey === selectedPackKeys[0])?.id ?? null)
        : null
      : selectedFileId;
  const changePackSelection = (nextValues: string[]) => {
    clearSelection();
    setHistoryStack([]);
    setFutureStack([]);
    setPendingTextOverrides({});
    setReplaceModalOpen(false);
    setSelectedPackKeys(nextValues);
  };
  const approvedPackCount = fileOptions.filter(
    (option) => (approvedCountsByFile ? (approvedCountsByFile[option.id] ?? 0) : (option.approvedCount ?? 0)) > 0
  ).length;
  const selectApprovedPacks = async () => {
    const startedFor = scopeKey;
    setSelectingApprovedPacks(true);
    try {
      const counts = await refreshApprovedCounts();
      if (latestScopeKeyRef.current !== startedFor) return;
      const keys = fileOptions.filter((option) => (counts[option.id] ?? 0) > 0).map((option) => option.sourceScopeKey);
      if (keys.length === 0) {
        setErrorMessage('No packs have approved translations yet.');
        return;
      }
      changePackSelection(keys);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to load approved counts.');
    } finally {
      setSelectingApprovedPacks(false);
    }
  };
  // Several selected packs export together as one .package (STBL stays one file per pack).
  const bundleFileIds =
    workspaceKind === 'vanilla' && selectedPackKeys.length > 1
      ? selectedPackKeys.flatMap((key) => fileOptions.find((option) => option.sourceScopeKey === key)?.id ?? [])
      : [];
  const downloadWorkspaceExport = async (format: 'package' | 'stbl', test = false) => {
    const bundle = format === 'package' && bundleFileIds.length > 1;
    if ((!exportFileId && !bundle) || exportingFormat) return;

    setExportingFormat(test ? 'test' : format);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const target = bundle
        ? `file_ids=${bundleFileIds.map(encodeURIComponent).join(',')}`
        : `file_id=${encodeURIComponent(exportFileId ?? '')}`;
      const response = await fetch(`/api/workspace/export?${target}&format=${format}${test ? '&test=1' : ''}`);

      if (!response.ok) {
        const payload = await readJsonResponse<{ error?: { message?: string } }>(response, '/api/workspace/export');
        throw new Error(getErrorMessageFromPayload(payload, 'Export failed.'));
      }

      const blob = await response.blob();
      const filename =
        /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ??
        `translated_strings.${format}`;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);

      const warningCount = Number(response.headers.get('x-export-warning-count') ?? 0);
      const packCount = response.headers.get('x-export-pack-count');
      const skippedPacks = response.headers.get('x-export-skipped-packs')?.split(',').filter(Boolean) ?? [];
      // The slug list header is capped, so the count header is authoritative for the total.
      const skippedCount = Number(response.headers.get('x-export-skipped-count') ?? skippedPacks.length);
      setSuccessMessage(
        `Exported ${response.headers.get('x-export-record-count') ?? '0'} records` +
          (packCount ? ` from ${packCount} packs` : '') +
          ` to ${filename}.` +
          (warningCount > 0 ? ` ${warningCount} preflight warning(s).` : '') +
          (skippedCount > 5
            ? ` Skipped ${skippedCount} packs with no approved strings.`
            : skippedPacks.length > 0
              ? ` Skipped (no approved strings): ${skippedPacks.join(', ')}.`
              : '')
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Export failed.');
    } finally {
      setExportingFormat(null);
    }
  };

  return (
    <div className="h-full overflow-hidden bg-background px-4 py-3 text-foreground md:px-6">
      <div className="mx-auto flex h-full min-h-0 max-w-[1800px] flex-col gap-3">
        <div className="shrink-0 rounded-2xl border border-border bg-card px-5 py-3 shadow-2xl shadow-black/20">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">
                <CheckSquare className="h-4 w-4 text-blue-700" />
                Translator Workspace
              </div>
              <h1
                ref={workspaceHeadingRef}
                tabIndex={-1}
                className="mt-1 rounded-md text-2xl font-black tracking-tight text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                Sims 4 Localization Workspace
              </h1>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3">
              <WorkspaceScopeSelect
                value={workspaceKind}
                options={workspaceKindOptions}
                placeholder="Select workspace kind"
                leadingIcon={<BookOpen className="h-4 w-4" />}
                  className="min-w-[220px] lg:min-w-[300px]"
                onChange={(nextValue) => {
                  if (!nextValue) return;
                  clearSelection();
                  setHistoryStack([]);
                  setFutureStack([]);
                  setPendingTextOverrides({});
                  setReplaceModalOpen(false);
                  setWorkspaceKind(nextValue as ProjectKind);
                }}
              />

              {workspaceKind === 'vanilla' ? (
                <WorkspacePackMultiSelect
                  values={selectedPackKeys}
                  options={vanillaPackOptions}
                  placeholder={optionsLoading ? 'Loading packs...' : 'Select packs'}
                  leadingIcon={<Gamepad2 className="h-4 w-4" />}
                  disabled={optionsLoading || vanillaPackOptions.length === 0}
                  className="min-w-[260px] lg:min-w-[330px]"
                  onChange={changePackSelection}
                  onOpen={() => void refreshApprovedCounts().catch(() => undefined)}
                />
              ) : (
                <div className="flex items-center gap-2">
                  <WorkspaceScopeSelect
                    value={selectedProjectId}
                    options={modProjectOptions}
                    placeholder={optionsLoading ? 'Loading projects...' : 'Select project'}
                    leadingIcon={<Puzzle className="h-4 w-4" />}
                    disabled={optionsLoading || modProjectOptions.length === 0}
                    className="min-w-[220px]"
                    onChange={(nextValue) => {
                      clearSelection();
                      setHistoryStack([]);
                      setFutureStack([]);
                      setPendingTextOverrides({});
                      setReplaceModalOpen(false);
                      setSelectedProjectId(nextValue);
                    }}
                  />

                  <WorkspaceScopeSelect
                    value={selectedFileId}
                    options={modFileOptions}
                    placeholder="Select file"
                    leadingIcon={<FolderOpen className="h-4 w-4" />}
                    disabled={optionsLoading || modFileOptions.length === 0}
                    className="min-w-[200px]"
                    onChange={(nextValue) => {
                      clearSelection();
                      setHistoryStack([]);
                      setFutureStack([]);
                      setPendingTextOverrides({});
                      setReplaceModalOpen(false);
                      setSelectedFileId(nextValue);
                    }}
                  />
                </div>
              )}

              {workspaceKind === 'vanilla' || selectedFileId ? (
                <div role="group" aria-label="Export" className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Export</span>
                  {exportFileId ? null : bundleFileIds.length > 1 ? (
                    <span className="text-xs text-muted-foreground">
                      {bundleFileIds.length} packs in one .package; STBL needs a single pack
                    </span>
                  ) : (
                    <span className="text-xs text-muted-foreground">Select packs to export</span>
                  )}
                  {workspaceKind === 'vanilla' ? (
                    <button
                      type="button"
                      disabled={optionsLoading || exportingFormat !== null || selectingApprovedPacks}
                      onClick={() => void selectApprovedPacks()}
                      title="Select only the packs that have approved translations"
                      className={cn(
                        compactActionButtonBase,
                        actionButtonVariants.outline,
                        'whitespace-nowrap normal-case tracking-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'
                      )}
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Approved packs ({approvedPackCount})
                    </button>
                  ) : null}
                  {(
                    [
                      { format: 'package', label: 'Download .package', variant: actionButtonVariants.primary },
                      { format: 'stbl', label: 'Download STBL', variant: actionButtonVariants.outline },
                    ] as const
                  ).map(({ format, label, variant }) => (
                    <button
                      key={format}
                      type="button"
                      disabled={
                        (!exportFileId && !(format === 'package' && bundleFileIds.length > 1)) ||
                        exportingFormat !== null
                      }
                      onClick={() => void downloadWorkspaceExport(format)}
                      className={cn(
                        compactActionButtonBase,
                        variant,
                        'whitespace-nowrap normal-case tracking-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'
                      )}
                    >
                      {exportingFormat === format ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Download className="h-4 w-4" />
                      )}
                      {label}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={(!exportFileId && bundleFileIds.length <= 1) || exportingFormat !== null}
                    onClick={() => void downloadWorkspaceExport('package', true)}
                    title="Prefixes each string with [key] to check in-game which strings are translated. Do not distribute."
                    className={cn(
                      compactActionButtonBase,
                      actionButtonVariants.outline,
                      'whitespace-nowrap normal-case tracking-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'
                    )}
                  >
                    {exportingFormat === 'test' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Download className="h-4 w-4" />
                    )}
                    Test .package
                  </button>
                </div>
              ) : null}
            </div>
          </div>

          <div className="mt-4 flex flex-col gap-3 border-t border-border/50 pt-4 md:flex-row md:items-center md:justify-between">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1 rounded-2xl border border-border bg-card/30 p-1 backdrop-blur-sm">
                <WorkspaceScopeSelect
                  key={`aiScore-${aiScoreFilter}`}
                  value={aiScoreFilter}
                  options={aiScoreFilterOptions.map((f) => ({
                    id: f,
                    label: getAiScoreFilterLabel(f),
                    icon: <Sparkles className="h-4 w-4" />,
                  }))}
                  placeholder="AI Score"
                  leadingIcon={<Sparkles className="h-4 w-4" />}
                  className="h-9 border-none bg-transparent shadow-none"
                  compact
                  onChange={(nextValue) => {
                    clearSelection();
                    setAiScoreFilter(nextValue as WorkspaceAiScoreFilter);
                  }}
                />
                <div className="h-4 w-px bg-border/50" />
                <WorkspaceScopeSelect
                  key={`content-${contentFilter}`}
                  value={contentFilter}
                  options={[
                    { id: 'all', label: 'All Rows', icon: <CheckCircle2 className="h-4 w-4" /> },
                    { id: 'empty', label: 'Empty Rows', icon: <X className="h-4 w-4" /> },
                    { id: 'has_content', label: 'Translated Rows', icon: <FileText className="h-4 w-4" /> },
                    // Filtered on the server with the same rules as the row badges (components/workspace/review-signals.ts).
                    { id: 'long_target', label: 'Dài bất thường so với EN', icon: <MoveHorizontal className="h-4 w-4" /> },
                    { id: 'same_as_source', label: 'VI trùng EN', icon: <Languages className="h-4 w-4" /> },
                  ]}
                  placeholder="Content Filter"
                  leadingIcon={<FileText className="h-4 w-4" />}
                  className="h-9 border-none bg-transparent shadow-none"
                  compact
                  onChange={(nextValue) => {
                    clearSelection();
                    setContentFilter(nextValue as WorkspaceContentFilter);
                  }}
                />
              </div>

            </div>

            <div className="flex flex-wrap items-center justify-end gap-3">
              <Link
                href="/workspace/source-changes"
                lang="vi"
                className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 text-xs font-bold text-foreground transition hover:-translate-y-0.5 hover:border-blue-400/30 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                title="Dòng có bản tiếng Anh đổi sau khi đã lưu bản dịch"
              >
                <FileDiff className="h-4 w-4" aria-hidden="true" />
                EN đã đổi
              </Link>
              <button
                type="button"
                onClick={openFindReplaceModal}
                disabled={initialListLoading || items.length === 0}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 text-xs font-bold text-foreground transition-all hover:-translate-y-0.5 hover:border-blue-400/30 hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
                title="Find & Replace (Ctrl+H or Ctrl+F)"
              >
                <Search className="h-4 w-4" />
                Find & Replace
              </button>

              {showReplaceHistoryControls ? (
                <div
                  className="flex items-center gap-1 rounded-xl border border-border bg-card/30 p-1"
                  aria-label="Find and Replace history controls"
                >
                  <button
                    type="button"
                    onClick={handleUndo}
                    disabled={!canUndo}
                    className="flex h-8 w-10 items-center justify-center rounded-lg text-foreground transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-30"
                    title="Undo the last Find & Replace change"
                    aria-label="Undo Find and Replace change"
                  >
                    <Undo2 className="h-4 w-4" />
                  </button>
                  <div className="h-4 w-px bg-border/50" />
                  <button
                    type="button"
                    onClick={handleRedo}
                    disabled={!canRedo}
                    className="flex h-8 w-10 items-center justify-center rounded-lg text-foreground transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-30"
                    title="Redo the last Find & Replace change"
                    aria-label="Redo Find and Replace change"
                  >
                    <Redo2 className="h-4 w-4" />
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        <FindReplaceModal
          isOpen={replaceModalOpen}
          findWhat={replaceFindWhat}
          replaceWith={replaceWithValue}
          matchCase={replaceMatchCase}
          includeProtectedSyntax={replaceIncludeProtectedSyntax}
          replacing={replacingAll}
          previewMatches={replacePreview.matches}
          previewRows={replacePreview.rows}
          skippedProtectedMatches={replacePreview.skippedProtected}
          scopeLabel={replaceScopeLabel}
          hasUnsavedReplacements={hasUnsavedReplacements}
          onFindWhatChange={setReplaceFindWhat}
          onReplaceWithChange={setReplaceWithValue}
          onMatchCaseChange={setReplaceMatchCase}
          onIncludeProtectedSyntaxChange={setReplaceIncludeProtectedSyntax}
          onClearUnsavedReplacements={handleClearUnsavedReplacements}
          onClose={closeFindReplaceModal}
          onReplaceAll={handleReplaceAll}
        />

        <WorkspaceConfirmDialog
          isOpen={Boolean(confirmDialog)}
          title={confirmDialog?.title ?? ''}
          description={confirmDialog?.description ?? ''}
          confirmLabel={confirmDialog?.confirmLabel ?? 'Confirm'}
          confirming={Boolean(
            (confirmDialog?.action === 'delete-suggestion' && deletingSuggestionId !== null) ||
            (confirmDialog?.action === 'delete-translation' && deleting) ||
            (confirmDialog?.action === 'cancel-remaining' && cancellingQueue) ||
            (confirmDialog?.action === 'bulk-delete' && bulkDeleting) ||
            (confirmDialog?.action === 'bulk-ai' && (bulkEvaluating || bulkEvaluateApproving || bulkBatchTranslating))
          )}
          tone={confirmDialog?.tone}
          onCancel={() => {
            if (!deletingSuggestionId && !deleting && !cancellingQueue && !bulkDeleting && !bulkEvaluating && !bulkEvaluateApproving && !bulkBatchTranslating) {
              setConfirmDialog(null);
            }
          }}
          onConfirm={() => void handleConfirmDialog()}
        />

        <WorkspaceConfirmDialog
          isOpen={warningApproval !== null}
          title="Approve despite warnings?"
          description="This translation has audit warnings. Give a short reason to approve it anyway; the reason is recorded with the approval."
          confirmLabel="Approve Anyway"
          confirming={approvingSuggestionId !== null}
          confirmDisabled={!warningReason.trim()}
          tone="warning"
          onCancel={() => setWarningApproval(null)}
          onConfirm={() => {
            const reason = warningReason.trim();
            if (!warningApproval || !reason) return;
            // Keep the dialog (and the typed reason) open when the approval fails.
            void handleApproveSuggestion(warningApproval.option, {
              warningReason: reason,
              advance: warningApproval.advance,
            }).then((ok) => {
              if (!ok) return;
              setWarningApproval(null);
              if (warningApproval.advance) selectNextWorkspaceRow();
            });
          }}
        >
          <ul className="max-h-48 list-disc space-y-1 overflow-y-auto pl-5 text-sm text-foreground">
            {warningApproval?.warnings.map((warning, index) => (
              <li key={`${index}:${warning}`}>{warning}</li>
            ))}
          </ul>
          <label className="mt-4 block text-sm font-semibold text-foreground">
            Reason <span className="font-normal text-muted-foreground">(required)</span>
            <textarea
              value={warningReason}
              onChange={(event) => setWarningReason(event.target.value)}
              maxLength={500}
              rows={3}
              placeholder="Why this warning is acceptable"
              className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm font-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </label>
          {/* The page-level error banner sits behind the dialog overlay. */}
          {errorMessage ? (
            <div role="alert" className="mt-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-700">
              {errorMessage}
            </div>
          ) : null}
        </WorkspaceConfirmDialog>

        <AnimatePresence>
          {activeErrorMessage ? (
            <motion.div
              key="error-message"
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700"
            >
              {activeErrorMessage}
            </motion.div>
          ) : null}
        </AnimatePresence>

        <AnimatePresence>
          {successMessage ? (
            <motion.div
              key="success-message"
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              role="status"
              className="flex flex-wrap items-center gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700"
            >
              <span className="min-w-0 flex-1">{successMessage}</span>
              {bulkApproveUndo?.message === successMessage ? (
                <button
                  ref={bulkApproveUndoButtonRef}
                  type="button"
                  lang="vi"
                  onClick={() => void handleUndoBulkApprove()}
                  // aria-disabled, not disabled: a disabled button drops keyboard focus while the undo runs.
                  aria-disabled={undoingBulkApprove}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-card px-3 text-xs font-bold text-emerald-800 transition-colors hover:bg-emerald-500/10 aria-disabled:cursor-wait aria-disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/60"
                  title="Đưa các dòng vừa duyệt về trạng thái trước đó; dòng đã bị sửa sau lần duyệt được giữ nguyên"
                >
                  {undoingBulkApprove ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  Hoàn tác ({bulkApproveUndo.entries.length} dòng)
                </button>
              ) : null}
            </motion.div>
          ) : null}
        </AnimatePresence>

        <AppErrorBoundary
          title="Error loading workspace"
          description="This workspace section hit a rendering error. Sidebar navigation and the rest of the app should remain usable."
          resetKey={`${scopeKey ?? 'no-scope'}:${selectedId ?? 'none'}:${workspaceQueueBoundaryResetKey}`}
          retryLabel="Retry Workspace"
          onRetry={() => {
            refreshList();
            retryDetail();
            refreshSuggestions();
          }}
        >
        {workspaceScreenState === 'empty_mod_scope' ? (
          <WorkspaceEmptyState
            title="No Custom Mod Projects Yet"
            description="The Workspace is ready for mod translations, but there are no custom mod projects to open yet. Create one in the Projects page, then come back here to translate its strings."
            icon={<BookOpen className="h-10 w-10 text-muted-foreground" />}
            actions={[
              {
                label: 'Go to Projects',
                href: '/projects',
                icon: <CheckSquare className="h-4 w-4" />,
              },
            ]}
          />
        ) : null}

        {(workspaceScreenState === 'loading' || workspaceScreenState === 'scope_unresolved') && !hasLoadedList ? (
          <WorkspaceProgressOverlay
            title="Preparing Workspace"
            description="Resolving the selected scope and loading the current translation rows for this project file."
          />
        ) : null}

        {workspaceScreenState === 'syncing' ? (
          <WorkspaceProgressOverlay
            title="Syncing Workspace"
            description="Pulling source strings into the selected workspace scope and refreshing the visible list once the sync completes."
          />
        ) : null}

        {workspaceScreenState === 'error' ? (
          <WorkspaceEmptyState
            title="Workspace Failed to Load"
            description={activeErrorMessage || 'The workspace could not be loaded for the selected scope.'}
            icon={<AlertCircle className="h-10 w-10 text-rose-700" />}
            actions={[
              {
                label: 'Retry Workspace',
                onClick: handleRetryWorkspaceSync,
                icon: <RefreshCcw className="h-4 w-4" />,
                tone: 'secondary',
              },
            ]}
          />
        ) : null}

        {showWorkspaceEmpty ? (
          <WorkspaceEmptyState
            title={
              isVanillaWithNoSelectedPacks
                ? 'No Packs Selected'
                : workspaceScreenState === 'empty_filtered'
                ? 'No Rows Match Current Filters'
                : workspaceScreenState === 'empty_unsynced'
                  ? 'Dictionary Source Rows Needed'
                  : 'No Dictionary Source Rows Found'
            }
            description={
              isVanillaWithNoSelectedPacks
                ? 'The Workspace is set to query Dictionary source rows, but every pack scope is currently disabled. Select all packs or choose a focused subset to continue.'
                : workspaceScreenState === 'empty_filtered'
                ? 'Rows exist in this workspace scope, but the current pack, status, or search filters hide them. Clear the filters to reveal the source-backed rows.'
                : workspaceScreenState === 'empty_unsynced'
                  ? 'No English Dictionary source rows are visible for this vanilla scope. Upload the Desktop Extractor CSV, then return here to translate targets.'
                  : 'This workspace scope has no English Dictionary source rows yet. Import source rows before creating Vietnamese target translations.'
            }
            detailCard={
              workspaceScopeDebug ? (
                <div className="w-full max-w-xl rounded-xl border border-border bg-card/80 p-4 text-left">
                  {workspaceScopeDebug.headline ? (
                    <p className="mb-3 text-sm font-semibold text-amber-800">{workspaceScopeDebug.headline}</p>
                  ) : null}
                  <div className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-2">
                    <div>
                      <span className="text-muted-foreground">Project:</span> {workspaceScopeDebug.projectName}
                    </div>
                    <div>
                      <span className="text-muted-foreground">File:</span> {workspaceScopeDebug.fileTitle}
                    </div>
                    <div>
                      <span className="text-muted-foreground">Scope rows:</span> {workspaceScopeDebug.projectedRows}
                    </div>
                    <div>
                      <span className="text-muted-foreground">Visible rows:</span> {workspaceScopeDebug.filteredRows}
                    </div>
                    {workspaceKind === 'vanilla' ? (
                      <div>
                        <span className="text-muted-foreground">Source rows:</span> {workspaceScopeDebug.sourceRows}
                      </div>
                    ) : null}
                    <div>
                      <span className="text-muted-foreground">Scope key:</span> {workspaceScopeDebug.resolvedScope?.sourceScopeKey ?? 'Unknown'}
                    </div>
                  </div>
                </div>
              ) : null
            }
            actions={
              workspaceScreenState === 'empty_filtered' || isVanillaWithNoSelectedPacks
                ? [
                    {
                      label: isVanillaWithNoSelectedPacks ? 'Select All Packs' : 'Clear Filters',
                      onClick: () => {
                        setAllWorkspaceSelected(false);
                        setSelectedIds([]);
                        if (isVanillaWithNoSelectedPacks) {
                          setSelectedPackKeys(fileOptions.map((file) => file.sourceScopeKey));
                        } else {
                          clearFilters();
                        }
                      },
                      icon: <X className="h-4 w-4" />,
                    },
                    {
                      label: workspaceKind === 'vanilla' ? 'Go to Dictionary' : 'Go to Projects',
                      href: workspaceKind === 'vanilla' ? '/dictionary' : '/projects',
                      icon: <CheckSquare className="h-4 w-4" />,
                      tone: 'secondary',
                    },
                  ]
                : workspaceKind === 'vanilla'
                  ? [
                      {
                        label: 'Upload Dictionary CSV',
                        href: '/upload',
                        icon: <Download className="h-4 w-4" />,
                      },
                      {
                        label: 'Go to Dictionary',
                        href: '/dictionary',
                        icon: <CheckSquare className="h-4 w-4" />,
                        tone: 'secondary',
                      },
                    ]
                : [
                    {
                      label: 'Go to Upload',
                      href: '/upload',
                      icon: <RefreshCcw className="h-4 w-4" />,
                    },
                    {
                      label: 'Go to Projects',
                      href: '/projects',
                      icon: <CheckSquare className="h-4 w-4" />,
                      tone: 'secondary',
                    },
                  ]
            }
          />
        ) : null}

        {workspaceScreenState === 'ready' ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3 xl:flex-row">
          <section className="flex h-full min-h-0 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl shadow-black/20 xl:w-[420px] xl:min-w-[420px]">
            <div className="border-b border-border px-3 py-2.5">
              <div className="flex flex-col gap-2.5">
                <div className="flex items-center justify-between gap-3">
                  <label className="flex items-center gap-2 rounded-full border border-border bg-background px-3 py-1.5 text-xs font-semibold text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAllVisible}
                      className="h-3.5 w-3.5 rounded border-border bg-card text-blue-700 focus:ring-blue-400"
                    />
                    Select page
                  </label>
                  {workspaceRefreshing ? (
                    <div className="inline-flex items-center gap-1.5 rounded-full border border-blue-500/30 bg-blue-500/10 px-3 py-1 text-xs font-semibold text-blue-700">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      Refreshing
                    </div>
                  ) : null}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="mb-1 block text-[0.65rem] font-black uppercase tracking-[0.16em] text-muted-foreground">
                      Status
                    </span>
                    <select
                      value={statusFilter}
                      onChange={(event) => {
                        setAllWorkspaceSelected(false);
                        setSelectedIds([]);
                        setStatusFilter(event.target.value as WorkspaceFilter);
                      }}
                      className="h-9 w-full rounded-lg border border-border bg-background px-2 text-xs font-bold text-foreground outline-none transition focus:border-blue-400"
                    >
                      {quickFilterOptions.map((status) => (
                        <option key={status} value={status}>
                          {getStatusLabel(status)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[0.65rem] font-black uppercase tracking-[0.16em] text-muted-foreground">
                      Source
                    </span>
                    <select
                      value={sourceFilter}
                      onChange={(event) => {
                        setAllWorkspaceSelected(false);
                        setSelectedIds([]);
                        setSourceFilter(event.target.value as WorkspaceSourceFilter);
                      }}
                      className="h-9 w-full rounded-lg border border-border bg-background px-2 text-xs font-bold text-foreground outline-none transition focus:border-blue-400"
                    >
                      {sourceFilterOptions.map((sourceOption) => (
                        <option key={sourceOption} value={sourceOption}>
                          {getSourceFilterLabel(sourceOption)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(event) => {
                      setAllWorkspaceSelected(false);
                      setSelectedIds([]);
                      setSearchQuery(event.target.value);
                    }}
                    placeholder="Search key, source text, Vietnamese text, or AI options across selected packs..."
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-blue-500/50 focus:outline-none"
                  />
                </div>
                {statusFilter === 'approved' ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-2 text-[11px] font-semibold text-amber-950 shadow-sm">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full border border-amber-300 bg-white px-2 py-0.5 font-black">
                        Approved audit: {approvedAudit ? `${approvedAudit.auditedCount} checked` : 'not scanned'}
                      </span>
                      <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 font-black text-emerald-800">
                        {approvedAudit ? `${approvedAudit.severeCount} severe` : '0 severe'}
                      </span>
                      <span className="rounded-full border border-amber-300 bg-white px-2 py-0.5 font-black">
                        {approvedAudit ? `${approvedAudit.warningCount} warnings` : 'warnings unknown'}
                      </span>
                      <span className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 font-black text-blue-800">
                        {approvedWarningProgressText}
                      </span>
                      <button
                        type="button"
                        onClick={() => setApprovedQualityActionsOpen((current) => !current)}
                        className="ml-auto inline-flex items-center rounded-md border border-amber-300 bg-white px-2 py-0.5 font-black uppercase tracking-[0.1em] text-amber-900 transition hover:bg-amber-100"
                        aria-expanded={approvedQualityActionsOpen}
                      >
                        Quality actions
                      </button>
                    </div>
                    {approvedAuditError ? (
                      <div className="mt-2 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 font-semibold text-rose-700">
                        {approvedAuditError}
                      </div>
                    ) : null}
                    {approvedQualityActionsOpen ? (
                      <div className="mt-2 rounded-lg border border-amber-200 bg-white/80 p-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void loadApprovedQualityAudit()}
                            disabled={approvedAuditLoading}
                            className="inline-flex items-center gap-1 rounded-md border border-amber-500 bg-white px-2.5 py-1 font-bold text-amber-900 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            {approvedAuditLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCcw className="h-3.5 w-3.5" />}
                            Scan
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleEvaluateApprovedWarnings()}
                            disabled={!approvedAudit || approvedAudit.warningCount === 0 || approvedAuditEvaluating}
                            className="inline-flex items-center gap-1 rounded-md border border-amber-600 bg-amber-600 px-2.5 py-1 font-bold text-white transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            {approvedAuditEvaluating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                            Evaluate warnings
                          </button>
                        </div>
                        {approvedAudit ? (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {approvedAudit.topReasons.slice(0, 5).map((item) => (
                              <span key={item.reason} className="rounded-full border border-amber-300 bg-white px-2 py-0.5 font-bold">
                                {item.reason.replaceAll('_', ' ')}: {item.count}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <div className="mt-2 text-amber-900/80">
                            Scan approved rows to find deterministic warnings before re-evaluating them.
                          </div>
                        )}
                        <ApprovedConsistencyPanel
                          onApplied={() => refreshWorkspaceData({ list: true, detail: true, suggestions: true })}
                        />
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {canSelectAcrossWorkspace ? (
                  <div className="rounded-xl border border-blue-300 bg-blue-50 px-3 py-2 text-xs font-semibold text-blue-950 shadow-sm">
                    All {selectableVisibleItemIds.length} rows on this page are selected.
                    <button
                      type="button"
                      onClick={selectAllAcrossWorkspace}
                      className="ml-2 inline-flex items-center rounded-md border border-blue-600 bg-blue-600 px-2.5 py-1 font-bold text-white transition hover:bg-blue-700"
                    >
                      Select all {totalItems} rows in current filters
                    </button>
                  </div>
                ) : null}
                {!countsExact && allVisibleSelected ? (
                  <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs font-semibold text-blue-900">
                    All {selectableVisibleItemIds.length} rows on this page are selected.{' '}
                    {countsPending
                      ? 'Counting the full filtered total...'
                      : 'Exact total is unavailable; list selection is limited to visible rows for now.'}
                  </div>
                ) : null}
                {allWorkspaceSelected ? (
                  <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-950">
                    All {totalItems} rows in the current filtered workspace are selected.
                  </div>
                ) : null}
              </div>
            </div>

            <div
              ref={workspaceListRef}
              tabIndex={-1}
              role="region"
              aria-label="Danh sách chuỗi"
              className="workspace-list-scrollbar order-3 min-h-0 flex-1 overflow-y-auto py-3 pr-4 pl-3 select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              {initialListLoading ? (
                <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Loading strings...
                </div>
              ) : visibleItems.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-sm text-muted-foreground">
                  <FileText className="h-8 w-8 text-muted-foreground" />
                  No strings match the current file/status filter.
                </div>
              ) : (
                <Virtuoso
                  className="h-full"
                  data={visibleItems}
                  computeItemKey={computeWorkspaceItemKey}
                  increaseViewportBy={WORKSPACE_LIST_INCREASE_VIEWPORT_BY}
                  overscan={WORKSPACE_LIST_OVERSCAN}
                  itemContent={renderWorkspaceListItem}
                />
              )}
            </div>

            <AnimatePresence>
              {showBulkBar ? (
                <motion.div
                  key="bulk-bar"
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 12 }}
                  transition={{ type: 'spring', stiffness: 260, damping: 24 }}
                  className="order-2 sticky top-0 z-10 shrink-0 border-y border-border bg-card/95 px-3 py-3 shadow-sm"
                >
                  <motion.div
                    className="rounded-xl border border-border bg-background/90 px-3 py-3"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 8 }}
                    transition={{ duration: 0.18 }}
                  >
                    <motion.div className="w-full">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <motion.div
                          key={`selected-count-${selectedCount}-${allWorkspaceSelected ? 'workspace' : 'page'}`}
                          initial={{ opacity: 0.6, scale: 0.92 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0.6, scale: 0.92 }}
                          transition={{ duration: 0.22, ease: 'easeOut' }}
                          className="shrink-0 rounded-full border border-border bg-card px-3 py-1.5 text-sm font-semibold text-foreground whitespace-nowrap"
                        >
                          {allWorkspaceSelected ? `All ${selectedCount} matching rows selected` : `${selectedCount} selected`}
                        </motion.div>
                        <motion.div
                          className="flex flex-wrap items-center justify-end gap-2"
                          initial={{ opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: 8 }}
                          transition={{ duration: 0.18, delay: 0.04 }}
                        >
	                          <button
	                            type="button"
	                            onClick={clearSelection}
	                            className={cn(compactActionButtonBase, actionButtonVariants.outline, 'shrink-0 whitespace-nowrap normal-case tracking-normal')}
	                            title="Clear current selection"
	                          >
                            <X className="h-4 w-4" />
                            Clear Selection
                          </button>
                          <motion.button
                            layout
	                            type="button"
	                            onClick={() => void handleBulkApproveBest()}
	                            disabled={allWorkspaceSelected || bulkApprovingBest || selectedApprovableIds.length === 0}
	                            className={cn(compactActionButtonBase, actionButtonVariants.primary, 'shrink-0 whitespace-nowrap normal-case tracking-normal')}
	                            title="Approve the best evaluated/recommended option for selected rows. Unsafe or stale options are skipped server-side."
	                          >
                            {bulkApprovingBest ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                            <span>{bulkApprovingBest ? 'Approving...' : 'Approve Best'}</span>
                          </motion.button>
                          <motion.button
                            layout
	                            type="button"
	                            onClick={() => void handleBulkApprove()}
	                            disabled={allWorkspaceSelected || bulkApproving || selectedApprovableIds.length === 0}
	                            className={cn(compactActionButtonBase, actionButtonVariants.primary, 'shrink-0 whitespace-nowrap normal-case tracking-normal')}
	                            title="Auto Approve"
	                          >
                            {bulkApproving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                            <span>{bulkApproving ? 'Approving...' : 'Auto Approve'}</span>
                          </motion.button>
                          {selectedUnapprovableIds.length > 0 ? (
                            <motion.button
                              layout
	                              type="button"
	                              onClick={() => void handleBulkUnapprove()}
	                              disabled={allWorkspaceSelected || bulkUnapproving}
	                              className={cn(compactActionButtonBase, actionButtonVariants.warning, 'shrink-0 whitespace-nowrap normal-case tracking-normal')}
	                              title="Unapprove selected strings"
	                            >
                              {bulkUnapproving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />}
                              <span>{bulkUnapproving ? 'Reverting...' : 'Unapprove'}</span>
                            </motion.button>
                          ) : null}
                          <motion.button
                            layout
		                            type="button"
		                            onClick={() => void handleRunAiEvaluation()}
		                            disabled={bulkEvaluating || (!allWorkspaceSelected && selectedEvaluableIds.length === 0)}
		                            className={cn(compactActionButtonBase, actionButtonVariants.secondary, 'shrink-0 whitespace-nowrap normal-case tracking-normal')}
		                            title="Run AI Evaluation"
		                          >
                            {bulkEvaluating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                            <span>{bulkEvaluating ? 'Queueing...' : 'Run AI Evaluation'}</span>
                          </motion.button>
                          <motion.button
                            layout
		                            type="button"
		                            onClick={() => void handleRunAiEvaluationAndApprove()}
		                            disabled={bulkEvaluateApproving || (!allWorkspaceSelected && selectedReevaluationApprovalIds.length === 0)}
		                            className={cn(compactActionButtonBase, actionButtonVariants.primary, 'shrink-0 whitespace-nowrap normal-case tracking-normal')}
		                            title="Re-evaluate selected rows and approve the best safe option, including rows that are already approved"
		                          >
                            {bulkEvaluateApproving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                            <span>{bulkEvaluateApproving ? 'Queueing...' : 'Eval + Approve'}</span>
                          </motion.button>
                          <motion.button
                            layout
		                            type="button"
		                            onClick={() => void handleBatchAiTranslate()}
		                            disabled={bulkBatchTranslating || (!allWorkspaceSelected && selectedBatchTranslatableIds.length === 0)}
		                            className={cn(compactActionButtonBase, actionButtonVariants.ai, 'shrink-0 whitespace-nowrap normal-case tracking-normal')}
		                            title="Batch AI Translate"
		                          >
                            {bulkBatchTranslating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                            <span>{bulkBatchTranslating ? 'Queueing...' : 'Batch AI Translate'}</span>
                          </motion.button>
                          <motion.button
                            layout
	                            type="button"
	                            onClick={() => void handleBulkDelete()}
	                            disabled={bulkDeleting}
	                            className={cn(compactActionButtonBase, actionButtonVariants.destructive, 'shrink-0 whitespace-nowrap normal-case tracking-normal')}
	                            title="Delete selected strings"
	                          >
                            {bulkDeleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                            <span>Delete</span>
                          </motion.button>
                        </motion.div>
                      </div>
                    </motion.div>
                  </motion.div>
                </motion.div>
              ) : null}
            </AnimatePresence>

            <div className="order-4 shrink-0 border-t border-border bg-card px-3 py-2 text-sm text-muted-foreground">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-muted-foreground">
                  Showing <span className="font-semibold text-foreground">{visibleStart}</span> to{' '}
                  <span className="font-semibold text-foreground">{visibleEnd}</span>{' '}
                  {countsExact ? (
                    <>
                      of <span className="font-semibold text-foreground">{totalItems}</span> results
                    </>
                  ) : countsPending ? (
                    <>
                      counting total<span className="ml-1 text-blue-600">...</span>
                    </>
                  ) : (
                    <span
                      title={
                        countsUnavailable
                          ? 'Exact total count is temporarily unavailable; the current page is still usable.'
                          : 'Exact total count is not available for this page yet; the current page is still usable.'
                      }
                    >
                      total unavailable
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => goToWorkspacePage(1)}
                    disabled={workspacePage <= 1 || workspaceRefreshing}
                    className="inline-flex size-9 items-center justify-center rounded-lg border border-border bg-background text-xs font-bold text-foreground transition hover:border-blue-300 disabled:cursor-not-allowed disabled:opacity-45"
                    aria-label="Go to first page"
                    title="First page"
                  >
                    <ChevronsLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => goToWorkspacePage(workspacePage - 1)}
                    disabled={workspacePage <= 1 || workspaceRefreshing}
                    className="inline-flex size-9 items-center justify-center rounded-lg border border-border bg-background text-xs font-bold text-foreground transition hover:border-blue-300 disabled:cursor-not-allowed disabled:opacity-45"
                    aria-label="Go to previous page"
                    title="Previous page"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  {paginationPages.map((pageNumber) => (
                    <button
                      key={pageNumber}
                      type="button"
                      onClick={() => goToWorkspacePage(pageNumber)}
                      disabled={workspaceRefreshing}
                      className={cn(
                        'inline-flex size-9 items-center justify-center rounded-lg border text-xs font-black tabular-nums transition disabled:cursor-not-allowed disabled:opacity-45',
                        pageNumber === workspacePage
                          ? 'border-blue-400 bg-blue-500 text-white'
                          : 'border-border bg-background text-foreground hover:border-blue-300'
                      )}
                    >
                      {pageNumber}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => goToWorkspacePage(workspacePage + 1)}
                    disabled={workspacePage >= workspaceTotalPages || workspaceRefreshing}
                    className="inline-flex size-9 items-center justify-center rounded-lg border border-border bg-background text-xs font-bold text-foreground transition hover:border-blue-300 disabled:cursor-not-allowed disabled:opacity-45"
                    aria-label="Go to next page"
                    title="Next page"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => goToWorkspacePage(workspaceTotalPages)}
                    disabled={workspacePage >= workspaceTotalPages || workspaceRefreshing}
                    className="inline-flex size-9 items-center justify-center rounded-lg border border-border bg-background text-xs font-bold text-foreground transition hover:border-blue-300 disabled:cursor-not-allowed disabled:opacity-45"
                    aria-label="Go to last page"
                    title="Last page"
                  >
                    <ChevronsRight className="h-4 w-4" />
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <label className="flex items-center gap-2 font-semibold text-muted-foreground">
                    Go to
                    <input
                      type="number"
                      min={1}
                      max={workspaceTotalPages}
                      value={pageJumpValue}
                      onChange={(event) => setPageJumpValue(event.target.value)}
                      onBlur={applyPageJumpValue}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.currentTarget.blur();
                        }
                      }}
                      className="h-9 w-16 rounded-lg border border-border bg-background px-2 text-center font-bold tabular-nums text-foreground outline-none focus:border-blue-400"
                    />
                  </label>
                  <span className="text-muted-foreground">of {workspaceTotalPages}</span>
                  <label className="flex items-center gap-2 font-semibold text-muted-foreground">
                    Rows
                    <input
                      type="number"
                      min={WORKSPACE_MIN_PAGE_SIZE}
                      max={WORKSPACE_MAX_PAGE_SIZE}
                      value={pageSizeValue}
                      onChange={(event) => setPageSizeValue(event.target.value)}
                      onBlur={applyPageSizeValue}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.currentTarget.blur();
                        }
                      }}
                      className="h-9 w-20 rounded-lg border border-border bg-background px-2 text-center font-bold tabular-nums text-foreground outline-none focus:border-blue-400"
                    />
                  </label>
                </div>
              </div>
            </div>
          </section>

          <section className="hidden">
            <div className="border-b border-border px-5 py-4">
              <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Context</div>
              <div className="mt-1 text-sm font-semibold text-foreground">
                {detail ? `${detail.projectName || 'Workspace'} / ${detail.fileTitle || detail.fileSlug || 'File'}` : 'Select a string'}
              </div>
            </div>

            <div className="workspace-editor-scrollbar flex-1 overflow-y-auto px-5 pt-0 pb-5">
              {detailLoading ? (
                <div className="space-y-4" aria-live="polite" aria-busy="true">
                  <div className="rounded-2xl border border-border bg-card p-4">
                    <div className="h-3 w-28 animate-pulse rounded-full bg-muted" />
                    <div className="mt-4 space-y-3">
                      <div className="h-6 w-full animate-pulse rounded-lg bg-muted" />
                      <div className="h-6 w-11/12 animate-pulse rounded-lg bg-muted" />
                      <div className="h-6 w-3/4 animate-pulse rounded-lg bg-muted" />
                    </div>
                  </div>
                  <div className="rounded-2xl border border-border bg-card/90 p-4">
                    <div className="h-3 w-24 animate-pulse rounded-full bg-muted" />
                    <div className="mt-4 space-y-3">
                      <div className="h-16 w-full animate-pulse rounded-xl bg-muted" />
                      <div className="h-16 w-full animate-pulse rounded-xl bg-muted" />
                    </div>
                  </div>
                </div>
              ) : detailErrorMessage ? (
                <div className="flex h-full items-center justify-center">
                  <div className="w-full max-w-md rounded-2xl border border-rose-500/25 bg-rose-500/10 p-5 text-center">
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-rose-500/30 bg-rose-500/10">
                      <AlertCircle className="h-6 w-6 text-rose-700" />
                    </div>
                    <h3 className="mt-4 text-lg font-bold text-foreground">Couldn&apos;t load this string</h3>
                    <p className="mt-2 text-sm leading-relaxed text-rose-700/90">{detailErrorMessage}</p>
                    <button
                      type="button"
                      onClick={handleRetryDetail}
                      className="mt-4 inline-flex items-center gap-2 rounded-xl border border-rose-400/30 bg-card/90 px-4 py-2.5 text-sm font-semibold text-foreground transition hover:border-rose-300/50 hover:bg-card"
                    >
                      <RefreshCcw className="h-4 w-4" />
                      Retry
                    </button>
                  </div>
                </div>
              ) : !detail ? (
                <div className="flex h-full flex-col items-center justify-center gap-5 text-center text-sm text-muted-foreground">
                  <div className="flex h-20 w-20 items-center justify-center rounded-3xl border border-border bg-card shadow-inner shadow-black/30">
                    <ArrowLeft className="h-10 w-10 text-muted-foreground" />
                  </div>
                  <div className="space-y-2">
                    <h3 className="text-xl font-bold text-foreground">No String Selected</h3>
                    <p className="max-w-sm leading-relaxed">
                      Select a string from the list to start translating.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-5">
                  <div className="rounded-2xl border border-border bg-card p-4">
                    <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">English Source</div>
                    <div className="mt-3 whitespace-pre-wrap text-xl font-semibold leading-relaxed text-foreground">
                      {detail.sourceText}
                    </div>
                    <div className="mt-4 flex items-center gap-3 text-xs text-muted-foreground">
                      <span className="group/detail-instance inline-flex items-center gap-2 rounded-full border border-border bg-card px-2.5 py-1 font-mono">
                        {detail.instanceId}
                        <button
                          type="button"
                          onClick={() => void handleCopyInstanceId(detail.instanceId)}
                          className="opacity-0 transition-opacity group-hover/detail-instance:opacity-100 text-muted-foreground hover:text-foreground"
                          aria-label={`Copy instance id ${detail.instanceId}`}
                        >
                          <Clipboard className="h-3.5 w-3.5" />
                        </button>
                      </span>
                      <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-2.5 py-1 font-mono">
                        {formatPackLabel(detail.dlcTag)}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-border bg-card/90 p-4">
                    <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">
                      <Sparkles className="h-4 w-4 text-blue-700" />
                      Vector Context
                    </div>
                    <div className="mt-4 space-y-3">
                      {semanticContextLoading ? (
                        <div className="rounded-xl border border-blue-500/20 bg-blue-500/10 px-4 py-5 text-sm text-blue-700">
                          <div className="inline-flex items-center gap-2">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Loading AI Analysis...
                          </div>
                        </div>
                      ) : vectorContext.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
                          No high-confidence semantic matches were found for this source text.
                        </div>
                      ) : (
                        vectorContext.map((context, index) => (
                          <div
                            key={`${context.memoryId}-${context.englishText}-${index}`}
                            className="rounded-xl border border-border bg-card p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-border hover:shadow-lg hover:shadow-black/20"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                                Similarity {(1 - context.distance).toFixed(2)}
                              </div>
                              <button
                                type="button"
                                onClick={() => void handleDeleteSemanticMemory(context.memoryId)}
                                disabled={deletingMemoryId === context.memoryId}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-500/25 bg-rose-500/10 text-rose-700 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                                title="Delete vector memory"
                              >
                                {deletingMemoryId === context.memoryId ? (
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                ) : (
                                  <Trash2 className="h-4 w-4" />
                                )}
                              </button>
                            </div>
                            <div className="mt-2 text-sm font-medium text-foreground">{context.englishText}</div>
                            {context.vietnameseText ? (
                              <div className="mt-3 rounded-lg border border-blue-500/20 bg-blue-500/10 px-3 py-2 text-sm text-blue-700">
                                {context.vietnameseText}
                              </div>
                            ) : null}
                            <div className="mt-2 text-xs text-muted-foreground">
                              {context.instanceId ? `Instance ${context.instanceId}` : null}
                              {context.instanceId && (context.sourceLabel || context.dlcTag) ? ' · ' : null}
                              {context.sourceLabel ?? formatPackLabel(context.dlcTag)}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  <div className="rounded-2xl border border-border bg-card/90 p-4">
                    <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">
                      <BookOpen className="h-4 w-4 text-emerald-700" />
                      Matched Glossary
                    </div>
                    <div className="mt-4 space-y-3">
                      {activeGlossaryMatches.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
                          No glossary terms matched this string.
                        </div>
                      ) : (
                        activeGlossaryMatches.map((entry) => (
                          <div
                            key={`${entry.id ?? 'semantic'}-${entry.englishTerm}-${entry.vietnameseTerm}`}
                            className="rounded-xl border border-border bg-card p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-border hover:shadow-lg hover:shadow-black/20"
                          >
                            <div className="flex items-center justify-between gap-3">
                              <div className="font-semibold text-foreground">{entry.englishTerm}</div>
                              <span className={cn(
                                'rounded-full border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide',
                                entry.isLocked === false
                                  ? 'border-blue-500/30 bg-blue-500/10 text-blue-700'
                                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700'
                              )}>
                                {entry.isLocked === false ? 'Reference' : 'Locked'}
                              </span>
                            </div>
                            <div className="mt-2 text-sm text-emerald-700">{entry.vietnameseTerm}</div>
                            {entry.rulesContext ? (
                              <div className="mt-3 text-xs leading-relaxed text-muted-foreground">
                                {entry.rulesContext}
                              </div>
                            ) : null}
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  {pronounPreview.changes.length > 0 ? (
                    <div className="rounded-2xl border border-border bg-card/90 p-4">
                      <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">
                        <Languages className="h-4 w-4 text-amber-800" />
                        Detected Pronoun Token Rewrites
                      </div>
                      <div className="mt-4 space-y-3">
                        {pronounPreview.changes.slice(0, 5).map((change, index) => (
                          <div
                            key={`${change.token}-${index}-${change.to}`}
                            className="rounded-xl border border-border bg-card p-4"
                          >
                            <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                              {change.token}
                            </div>
                            <div className="mt-2 font-mono text-sm text-rose-700">{change.from}</div>
                            <div className="mt-2 font-mono text-sm text-emerald-700">{change.to}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          </section>

          <section className="flex h-full min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl shadow-black/20">
            <div className="border-b border-border px-5 py-4">
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div>
                  <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Editor</div>
                  {detail ? (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          'inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-black uppercase tracking-wide shadow-sm',
                          getDisplayStatusMeta(detail.displayStatus).panelClassName
                        )}
                      >
                        {getDisplayStatusMeta(detail.displayStatus).label}
                      </span>
                      {detailQueueItem?.state === 'queued' ? (
                        <span className="inline-flex items-center gap-2 rounded-full border border-amber-400/30 bg-amber-500/10 px-3 py-1.5 text-xs font-bold text-amber-800">
                          <Clock3 className="h-3.5 w-3.5" />
                          {detailQueueLabel ?? 'Queued'}
                        </span>
                      ) : detailQueueItem?.state === 'generating' ? (
                        <span className="inline-flex items-center gap-2 rounded-full border border-blue-400/30 bg-blue-500/10 px-3 py-1.5 text-xs font-bold text-blue-700">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          {detailQueueLabel ?? 'Generating'}
                        </span>
                      ) : detailQueueItem?.state === 'failed' ? (
                        <span
                          className="inline-flex items-center gap-2 rounded-full border border-rose-400/30 bg-rose-500/10 px-3 py-1.5 text-xs font-bold text-rose-700"
                          title={detailQueueItem.errorMessage ?? 'AI generation failed'}
                        >
                          <AlertCircle className="h-3.5 w-3.5" />
                          Failed
                        </span>
                      ) : null}
                    </div>
                  ) : (
                    <div className="mt-1 text-sm font-semibold text-foreground">No string selected</div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 text-sm text-muted-foreground">
                  {isDetailProcessing ? (
                    <motion.span
                      className="inline-flex items-center gap-2 rounded-full border border-blue-400/30 bg-blue-500/10 px-2.5 py-1 text-blue-700"
                      animate={{ scale: [1, 1.06, 1] }}
                      transition={{ duration: 1.2, repeat: Infinity, ease: 'easeInOut' }}
                    >
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      AI Processing
                    </motion.span>
                  ) : null}
                  {saveState === 'saving' ? (
                    <span className="inline-flex items-center gap-2 text-blue-700">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Saving...
                    </span>
                  ) : null}
                  {saveState === 'saved' ? (
                    <span className="inline-flex items-center gap-2 text-emerald-700">
                      <CheckCircle2 className="h-4 w-4" />
                      Saved
                    </span>
                  ) : null}
                  {saveState === 'error' ? (
                    <span className="inline-flex items-center gap-2 text-rose-700">
                      <AlertCircle className="h-4 w-4" />
                      Save failed
                    </span>
                  ) : null}
                  <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
	                    type="button"
	                    onClick={() => void handleEvaluateActiveOptions()}
	                    disabled={!detail || evaluatingSuggestionId !== null || detailMutationLocked || (!detail.translationId && !draftText.trim())}
	                    className={cn(actionButtonBase, actionButtonVariants.secondary)}
	                    title="Evaluate all Vietnamese options for this row"
	                  >
                    {evaluatingSuggestionId === -1 || detailEvaluationBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                    {evaluatingSuggestionId === -1 ? 'Queueing...' : evaluateOptionsLabel}
                  </button>
                  <button
	                    type="button"
	                    onClick={() => void handleEvaluateActiveOptions({ evaluationMode: 'deep', rowTimeoutMs: 600_000 })}
	                    disabled={!detail || evaluatingSuggestionId !== null || detailMutationLocked || (!detail.translationId && !draftText.trim())}
	                    className={cn(actionButtonBase, actionButtonVariants.secondary)}
	                    title="Manual evaluate-only pass with thinking enabled and longer timeout for difficult rows"
	                  >
                    {evaluatingSuggestionId === -1 || detailEvaluationBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <BookOpen className="h-4 w-4" />}
                    Deep Evaluate
                  </button>
                  <button
	                    type="button"
	                    onClick={() => void handleEvaluateActiveOptions({ autoApprove: true, forceApprove: true })}
	                    disabled={!detail || evaluatingSuggestionId !== null || detailMutationLocked || (!detail.translationId && !draftText.trim())}
	                    className={cn(actionButtonBase, actionButtonVariants.primary)}
	                    title="Re-evaluate options and approve the best safe result, replacing the current approval if needed"
	                  >
                    {evaluatingSuggestionId === -1 || detailEvaluationBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                    {evaluatingSuggestionId === -1 ? 'Queueing...' : 'Eval + Approve'}
                  </button>
                  <button
	                    type="button"
	                    onClick={() => void handleRunSingleAiEvaluation()}
	                    disabled={!detail || singleEvaluating || detailMutationLocked}
	                    className={cn(actionButtonBase, actionButtonVariants.ai)}
	                    title="Generate an AI suggestion for this string"
	                  >
                    {singleEvaluating || detailGenerationBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                    {generateAiLabel}
                  </button>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                  {editingSuggestionId !== null ? (
                    <button
                      type="button"
                      onClick={() =>
                        editingOptionIsApproved
                          ? void handleUnapprove()
                          : void handleApproveSuggestion(editingOption ?? editingSuggestionId)
                      }
                      disabled={
                        !detail ||
                        detailMutationLocked ||
                        approvingSuggestionId !== null ||
                        deletingSuggestionId !== null ||
                        (editingOptionIsApproved && unapproving)
                      }
                      className={cn(
                        actionButtonBase,
                        editingOptionIsApproved ? actionButtonVariants.warning : actionButtonVariants.primary
                      )}
                      title={editingOptionIsApproved ? 'Unapprove this selected option' : 'Approve the option currently loaded in the editor'}
                    >
                      {approvingSuggestionId === editingSuggestionId || (editingOptionIsApproved && unapproving) ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : editingOptionIsApproved ? (
                        <Undo2 className="h-4 w-4" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4" />
                      )}
                      {editingOptionIsApproved ? 'Unapprove Selected' : 'Approve Selected'}
                    </button>
                  ) : null}
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
	                    type="button"
	                    onClick={() => void handleDelete()}
	                    disabled={!detail || deleting || detailMutationLocked}
	                    className={cn(actionButtonBase, actionButtonVariants.destructive)}
	                    title="Delete this string"
	                  >
                    {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                    Delete
                  </button>
                  {detail && normalizeDisplayStatus(detail.displayStatus) === 'approved' ? (
                    <button
	                      type="button"
	                      onClick={() => void handleUnapprove()}
	                      disabled={!detail || unapproving || detailMutationLocked}
	                      className={cn(actionButtonBase, actionButtonVariants.warning)}
	                      title="Unapprove this string"
	                    >
                      {unapproving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />}
                      Unapprove
                    </button>
                  ) : null}
                  </div>
                </div>
              </div>
            </div>

            <div className="workspace-editor-scrollbar flex-1 overflow-y-auto px-5 pt-0 pb-5">
              {!detail ? (
                <div className="flex h-full flex-col items-center justify-center text-center select-none">
                  <div className="space-y-6">
                    <div className="relative mx-auto flex h-32 w-32 items-center justify-center">
                      <div className="absolute inset-0 animate-pulse rounded-full bg-blue-500/10 blur-3xl" />
                      <div className="relative flex h-24 w-24 items-center justify-center rounded-[2rem] border border-border bg-card/50 shadow-2xl backdrop-blur-xl">
                        <ArrowLeft className="h-10 w-10 text-blue-700/50" />
                      </div>
                    </div>
                    <div className="space-y-2">
                      <h3 className="text-2xl font-black tracking-tight text-foreground">Ready to Translate</h3>
                      <p className="mx-auto max-w-xs text-sm leading-relaxed text-muted-foreground">
                        Select a string from the panel on the left to begin AI-assisted localization.
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  {detailErrorMessage ? (
                    <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800">
                      Couldn&apos;t refresh the latest detail snapshot. Showing the last loaded content instead.
                      <span className="ml-2 text-amber-800/90">{detailErrorMessage}</span>
                    </div>
                  ) : null}

                  <div className="sticky top-0 z-20 rounded-xl border border-border bg-card/95 p-4 shadow-lg shadow-black/10 backdrop-blur-xl">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Source Text</div>
                        <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-2.5 py-1 font-mono text-xs text-muted-foreground">
                          {detail.instanceId}
                        </span>
                        <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-2.5 py-1 font-mono text-xs text-muted-foreground">
                          {detail.sourceLabel ?? formatPackLabel(detail.dlcTag)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopySourceText(detail.sourceText ?? '')}
                        className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-foreground transition hover:border-blue-400/50 hover:text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        aria-label="Copy source text"
                        title="Copy Source Text"
                      >
                        <Copy className="h-4 w-4" />
                      </button>
                    </div>

                    {sourceDiff ? (
                      <div className="mt-4 space-y-4">
                        <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800">
                          <div className="flex items-start gap-2">
                            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                            <div>
                              <div className="font-bold">Source changed since last review</div>
                              <div className="mt-1 text-amber-900/90">
                                Compare the old English source against the current upload before approving or exporting.
                              </div>
                            </div>
                          </div>
                        </div>

                        <div className="grid gap-3 xl:grid-cols-2">
                          <div className="rounded-xl border border-rose-400/20 bg-rose-500/10 p-4">
                            <div className="mb-2 text-[0.68rem] font-black uppercase tracking-[0.22em] text-rose-700">
                              Previous source
                            </div>
                            <div className="whitespace-pre-wrap text-base font-semibold leading-7 text-slate-900">
                              {renderDiffText(sourceDiff.previous, activeGlossaryMatches, insertIntoDraft)}
                            </div>
                          </div>
                          <div className="rounded-xl border border-emerald-400/20 bg-emerald-500/10 p-4">
                            <div className="mb-2 text-[0.68rem] font-black uppercase tracking-[0.22em] text-emerald-700">
                              Current source
                            </div>
                            <div className="whitespace-pre-wrap text-base font-semibold leading-7 text-slate-950">
                              {renderDiffText(sourceDiff.current, activeGlossaryMatches, insertIntoDraft)}
                            </div>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="workspace-soft-scrollbar mt-3 max-h-40 overflow-y-auto rounded-xl border border-border bg-card/40 px-4 py-3">
                        <div className="whitespace-pre-wrap text-[1rem] font-semibold leading-7 text-foreground">
                          {renderSourceText(detail.sourceText ?? '', activeGlossaryMatches, insertIntoDraft)}
                        </div>
                      </div>
                    )}

                    {sourceMissing ? (
                      <div className="mt-4 rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700">
                        <div className="font-bold text-rose-800">Source missing from latest upload</div>
                        <div className="mt-1">
                          This row is retained for history and review, but it is excluded from default export until the source appears again.
                        </div>
                      </div>
                    ) : null}
                  </div>

                  <div className="rounded-2xl border border-border bg-card/90 p-4">
                    <div className="flex items-center justify-between gap-3">
                      <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Official Translation</div>
                      <motion.span
                        layout
                        className={cn(
                          'rounded-full border px-3 py-1.5 text-xs font-black uppercase tracking-wide',
                          getDisplayStatusMeta(detail.displayStatus).badgeClassName
                        )}
                      >
                        {getDisplayStatusMeta(detail.displayStatus).label}
                      </motion.span>
                    </div>

                    <div className="mt-4 rounded-2xl border border-border bg-card/90 px-4 py-4 text-sm leading-relaxed text-foreground">
                      {detail.status === 'approved' && (detail.vietnameseText ?? '').trim().length > 0 ? (
                        <div className="whitespace-pre-wrap">{detail.vietnameseText}</div>
                      ) : (
                        <div className="text-muted-foreground">No approved translation yet.</div>
                      )}
                    </div>
                    {renderReviewAuditPanel(approvedReviewAudit, 'Approved Text Audit')}

                    <div className="mt-4 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5">
                        <Clock3 className="h-3.5 w-3.5" />
                        Last edited by {detail.lastEditedBy}
                      </span>
                      <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5">
                        Updated {formatUpdatedAt(detail.updatedAt)}
                      </span>
                      <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5">
                        Save suggestions first, then approve the best one below
                      </span>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-border bg-card/90 p-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Drafting Area</div>
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {saveState === 'saving' ? (
                          <span className="inline-flex items-center gap-2 text-xs text-blue-700">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Saving suggestion...
                          </span>
                        ) : null}
                        <button
                          type="button"
                          onClick={handleDraftUndo}
                          disabled={detailMutationLocked || draftUndoStack.length === 0}
                          className="inline-flex size-9 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground transition hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                          title="Undo draft edit (Ctrl+Z)"
                          aria-label="Undo draft edit"
                        >
                          <Undo2 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={handleDraftRedo}
                          disabled={detailMutationLocked || draftRedoStack.length === 0}
                          className="inline-flex size-9 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground transition hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                          title="Redo draft edit (Ctrl+Y or Ctrl+Shift+Z)"
                          aria-label="Redo draft edit"
                        >
                          <Redo2 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={handleResetDraftToInitial}
                          disabled={!canResetDraftToInitial}
                          className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-border bg-card px-3 text-xs font-bold text-foreground transition hover:border-blue-300 disabled:cursor-not-allowed disabled:opacity-45"
                          title="Restore the draft to the text first loaded for this row or edited option"
                        >
                          <RefreshCcw className="h-4 w-4" />
                          Reset
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setDraftTextWithHistory('', { start: 0, end: 0 }, 'clear');
                            setEditingSuggestionId(null);
                          }}
                          disabled={savingSuggestion || detailMutationLocked || draftText.trim().length === 0}
                          className="inline-flex h-9 items-center justify-center rounded-lg border border-border bg-card px-3 text-xs font-bold text-foreground transition hover:border-blue-300 disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          Clear
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSaveSuggestion()}
                          disabled={savingSuggestion || detailMutationLocked || draftText.trim().length === 0}
                          className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-emerald-400/40 bg-emerald-500/90 px-3 text-xs font-bold text-white shadow-sm shadow-emerald-950/30 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {savingSuggestion ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                          {savingSuggestion ? 'Saving' : 'Save'}
                        </button>
                      </div>
                    </div>

                    <div className="mt-3">
                      <textarea
                        ref={draftTextareaRef}
                        value={draftText}
                        onChange={(event) => {
                          const selection = {
                            start: event.currentTarget.selectionStart,
                            end: event.currentTarget.selectionEnd,
                          };
                          rememberDraftSelection(event.currentTarget);
                          const inputType = (event.nativeEvent as InputEvent).inputType ?? '';
                          setDraftTextWithHistory(
                            event.target.value,
                            selection,
                            inputType.includes('insertFromPaste') ? 'paste' : 'typing'
                          );
                        }}
                        onClick={(event) => rememberDraftSelection(event.currentTarget)}
                        onFocus={(event) => rememberDraftSelection(event.currentTarget)}
                        onKeyUp={(event) => rememberDraftSelection(event.currentTarget)}
                        onSelect={(event) => rememberDraftSelection(event.currentTarget)}
                        spellCheck={false}
                        disabled={savingSuggestion || detailMutationLocked}
                        placeholder="Draft a new translation suggestion here..."
                        className="min-h-[180px] w-full rounded-2xl border border-border bg-card/50 px-4 py-4 text-sm leading-relaxed text-foreground outline-none transition-all duration-200 placeholder:text-muted-foreground focus:border-blue-500/40 focus:ring-2 focus:ring-blue-500/15 disabled:cursor-not-allowed disabled:opacity-80"
                      />
                    </div>
                    {renderReviewAuditPanel(draftReviewAudit, 'Draft Audit', detail
                      ? {
                          sourceText: detail.sourceText ?? detail.englishText ?? '',
                          targetText: draftText,
                          disabled: savingSuggestion || detailMutationLocked,
                          apply: (text) => setDraftTextWithHistory(text, { start: text.length, end: text.length }, 'replace'),
                        }
                      : undefined)}
                  </div>

                  <div className="rounded-2xl border border-border bg-card/90 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Reference Panel</div>
                      {semanticContextLoading ? (
                        <span className="inline-flex items-center gap-2 text-xs text-blue-700">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Loading AI Analysis...
                        </span>
                      ) : null}
                    </div>

                    <div className="mt-4 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveInsightTab('glossary')}
                        className={cn(
                          'rounded-full border px-3 py-1.5 text-xs font-bold uppercase tracking-wide transition-all duration-200',
                          activeInsightTab === 'glossary'
                            ? 'border-blue-500/40 bg-blue-500/15 text-blue-700'
                            : 'border-border bg-card text-muted-foreground hover:border-border hover:text-foreground'
                        )}
                      >
                        Glossary / Context
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveInsightTab('memory')}
                        className={cn(
                          'rounded-full border px-3 py-1.5 text-xs font-bold uppercase tracking-wide transition-all duration-200',
                          activeInsightTab === 'memory'
                            ? 'border-fuchsia-500/40 bg-fuchsia-500/15 text-fuchsia-700'
                            : 'border-border bg-card text-muted-foreground hover:border-border hover:text-foreground'
                        )}
                      >
                        Translation Memory
                      </button>
                    </div>

                    {activeInsightTab === 'glossary' ? (
                      <>
                        {glossarySuggestionsError ? (
                          <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700">
                            {glossarySuggestionsError}
                          </div>
                        ) : null}

                        <div className="mt-4 grid gap-4 xl:grid-cols-2">
                          <div className="space-y-3">
                            <div className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">Glossary Terms</div>
                            {semanticContextLoading ? (
                              <div className="rounded-xl border border-blue-500/20 bg-blue-500/10 px-4 py-4 text-sm text-blue-700">
                                <div className="inline-flex items-center gap-2">
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                  Loading AI Analysis...
                                </div>
                              </div>
                            ) : (glossarySuggestions ?? []).length === 0 ? (
                              <div className="rounded-xl border border-dashed border-border px-4 py-4 text-sm text-muted-foreground">
                                No glossary matches were detected for this English source.
                              </div>
                            ) : (
                              (glossarySuggestions ?? []).map((entry) => (
                                <div key={`editor-glossary-${entry.id}`} className="rounded-xl border border-border bg-card p-3 transition-all duration-200 hover:border-border">
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="font-semibold text-foreground">{entry.englishTerm ?? ''}</div>
                                    <div className="flex shrink-0 items-center gap-2">
                                      {entry.isLocked ? (
                                        <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-700">
                                          Locked
                                        </span>
                                      ) : null}
                                      <button
                                        type="button"
                                        onClick={() => insertIntoDraft(entry.vietnameseTerm ?? '')}
                                        disabled={detailMutationLocked}
                                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-2 text-xs font-bold text-emerald-800 transition hover:bg-emerald-500/15 disabled:cursor-not-allowed disabled:opacity-40"
                                        aria-label={`Insert glossary term ${entry.englishTerm ?? ''}`}
                                        title={`Insert ${entry.vietnameseTerm ?? ''} into Drafting Area`}
                                      >
                                        <Plus className="h-3.5 w-3.5" />
                                        Insert
                                      </button>
                                    </div>
                                  </div>
                                  <div className="mt-1 text-sm text-emerald-700">{entry.vietnameseTerm ?? ''}</div>
                                  {entry.rulesContext ? (
                                    <div className="mt-2 text-xs leading-relaxed text-muted-foreground">{entry.rulesContext}</div>
                                  ) : null}
                                </div>
                              ))
                            )}
                          </div>

                          <div className="space-y-3">
                            <div className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">Vector Context</div>
                            {semanticContextLoading ? (
                              <div className="rounded-xl border border-blue-500/20 bg-blue-500/10 px-4 py-4 text-sm text-blue-700">
                                <div className="inline-flex items-center gap-2">
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                  Loading AI Analysis...
                                </div>
                              </div>
                            ) : vectorContext.length === 0 ? (
                              <div className="rounded-xl border border-dashed border-border px-4 py-4 text-sm text-muted-foreground">
                                No high-confidence semantic matches were found for this string.
                              </div>
                            ) : (
                              vectorContext.slice(0, 4).map((context, index) => (
                                <div
                                  key={`editor-context-${context.memoryId}-${context.englishText || index}`}
                                  className="rounded-xl border border-border bg-card p-3 transition-all duration-200 hover:border-border"
                                >
                                  <div className="flex items-start justify-between gap-3">
                                    <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                                      Similarity {(1 - (context.distance ?? 1)).toFixed(2)}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteSemanticMemory(context.memoryId)}
                                      disabled={deletingMemoryId === context.memoryId}
                                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-500/25 bg-rose-500/10 text-rose-700 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                                      title="Delete vector memory"
                                    >
                                      {deletingMemoryId === context.memoryId ? (
                                        <Loader2 className="h-4 w-4 animate-spin" />
                                      ) : (
                                        <Trash2 className="h-4 w-4" />
                                      )}
                                    </button>
                                  </div>
                                  <FuzzyMatchSource source={currentSourceText} candidate={context.englishText ?? ''} className="mt-1 text-sm font-medium text-foreground" />
                                  {context.vietnameseText ? (
                                    <div className="mt-2 rounded-lg border border-blue-500/20 bg-blue-500/10 px-2.5 py-2 text-sm text-blue-700">
                                      {context.vietnameseText}
                                    </div>
                                  ) : null}
                                  {context.instanceId || context.sourceLabel || context.dlcTag ? (
                                    <div className="mt-2 text-xs text-muted-foreground">
                                      {context.instanceId ? `Instance ${context.instanceId}` : null}
                                      {context.instanceId && (context.sourceLabel || context.dlcTag) ? ' · ' : null}
                                      {context.sourceLabel ?? formatPackLabel(context.dlcTag)}
                                    </div>
                                  ) : null}
                                </div>
                              ))
                            )}
                          </div>
                        </div>
                      </>
                    ) : (
                      <div className="mt-4 space-y-3">
                          {semanticContextLoading ? (
                            <div className="rounded-xl border border-blue-500/20 bg-blue-500/10 px-4 py-4 text-sm text-blue-700">
                              <div className="inline-flex items-center gap-2">
                                <Loader2 className="h-4 w-4 animate-spin" />
                                Loading AI Analysis...
                              </div>
                            </div>
                          ) : translationMemory.length === 0 ? (
                            <div className="rounded-xl border border-dashed border-border px-4 py-4 text-sm text-muted-foreground">
                              No approved semantic matches were found for this string.
                            </div>
                        ) : (
                          translationMemory.map((match, index) => (
                            <div
                              key={`translation-memory-${match.translationId}-${index}`}
                              className="rounded-xl border border-border bg-card p-4 transition-all duration-200 hover:border-border"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                                  {formatPackLabel(match.dlcTag)} | Similarity {(1 - (match.distance ?? 1)).toFixed(2)}
                                </div>
                                <div className="flex items-center gap-2">
                                  {/* Exact source text only: the % pill ignores case and spacing, which is too loose to approve on. */}
                                  {match.vietnameseText?.trim() && match.englishText?.trim() === currentSourceText.trim() ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleApproveExactMemoryMatch(
                                          match.vietnameseText ?? '',
                                          `${formatPackLabel(match.dlcTag)} reference`,
                                          `${match.translationId}-${index}`
                                        )
                                      }
                                      disabled={
                                        detailMutationLocked ||
                                        approvingSuggestionId !== null ||
                                        approvingExactMatchKey !== null ||
                                        suggestionsLoadedFor !== selectedId
                                      }
                                      className={cn(compactActionButtonBase, actionButtonVariants.primary)}
                                      title="Same English source: add this translation as a suggestion and approve it"
                                    >
                                      {approvingExactMatchKey === `${match.translationId}-${index}` ? (
                                        <Loader2 className="h-4 w-4 animate-spin" />
                                      ) : (
                                        <CheckCircle2 className="h-4 w-4" />
                                      )}
                                      Approve exact match
                                    </button>
                                  ) : null}
                                  <button
                                    type="button"
	                                    onClick={() =>
	                                      void handleApplyTranslationMemory(
	                                        match.vietnameseText ?? '',
	                                        `${formatPackLabel(match.dlcTag)} reference`
	                                      )
	                                    }
	                                    disabled={detailMutationLocked}
	                                    className={cn(
	                                      compactActionButtonBase,
	                                      match.englishText?.trim() === currentSourceText.trim()
	                                        ? actionButtonVariants.outline
	                                        : actionButtonVariants.primary
	                                    )}
	                                  >
	                                    Apply as Suggestion
	                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteSemanticMemory(match.memoryId)}
                                    disabled={deletingMemoryId === match.memoryId}
                                    className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-rose-500/25 bg-rose-500/10 text-rose-700 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                                    title="Delete vector memory"
                                  >
                                    {deletingMemoryId === match.memoryId ? (
                                      <Loader2 className="h-4 w-4 animate-spin" />
                                    ) : (
                                      <Trash2 className="h-4 w-4" />
                                    )}
                                  </button>
                                </div>
                              </div>
                              <FuzzyMatchSource source={currentSourceText} candidate={match.englishText ?? ''} className="mt-3 text-sm font-medium text-foreground" />
                              <div className="mt-2 rounded-lg border border-blue-500/20 bg-blue-500/10 px-3 py-2 text-sm text-blue-700">
                                {match.vietnameseText ?? ''}
                              </div>
                              {match.sourceLabel ? (
                                <div className="mt-2 text-xs text-muted-foreground">{match.sourceLabel}</div>
                              ) : null}
                            </div>
                          ))
                        )}
                        {!semanticContextLoading && communityReference.length > 0 ? (
                          <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-3">
                            <div className="text-xs font-bold uppercase tracking-wide text-amber-700">
                              Community reference — not reviewed
                            </div>
                            {communityReference.map((match) => (
                              <div key={`community-reference-${match.id}`} className="mt-3 rounded-xl border border-border bg-card p-4">
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                  <div className="text-xs font-semibold text-muted-foreground">{match.label}</div>
                                  <button
                                    type="button"
                                    onClick={() => void handleApplyTranslationMemory(match.vietnameseText, match.label)}
                                    disabled={detailMutationLocked}
                                    className={cn(compactActionButtonBase, actionButtonVariants.outline)}
                                  >
                                    Apply as Suggestion
                                  </button>
                                </div>
                                <FuzzyMatchSource source={currentSourceText} candidate={match.englishText} className="mt-3 text-sm font-medium text-foreground" />
                                <div className="mt-2 rounded-lg border border-amber-500/20 bg-amber-500/10 px-3 py-2 text-sm text-amber-700">
                                  {match.vietnameseText}
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    )}
                  </div>

                  <div className="rounded-2xl border border-border bg-card/90 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
	                      <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Vietnamese Options</div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs text-muted-foreground">
                          Ctrl+1–9 apply option · Ctrl+Shift+S copy source · Alt+↑/↓ next unapproved row
                        </span>
                        {(suggestions ?? []).some((suggestion) => getSuggestionScorePercent(suggestion) !== null) ? (
                          <button
                            type="button"
                            onClick={() => void handleClearEvaluationScores()}
                            disabled={clearingEvaluationKey !== null || evaluatingSuggestionId !== null || detailMutationLocked}
                            className={cn(compactActionButtonBase, actionButtonVariants.outline)}
                            title="Clear stored AI scores for this row"
                          >
                            {clearingEvaluationKey === 'all' ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <RefreshCcw className="h-3.5 w-3.5" />
                            )}
                            Reset Scores
                          </button>
                        ) : null}
                        {suggestionsLoading ? (
                          <span className="inline-flex items-center gap-2 text-xs text-blue-700">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Loading suggestions...
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {suggestionsError ? (
                      <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700">
                        {suggestionsError}
                      </div>
                    ) : null}

                    <div className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-5">
                      {[
                        {
                          label: 'Glossary',
                          value: `${activeGlossaryMatches.length} locked`,
                          description: 'Hard prompt constraints',
                          className: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700',
                        },
                        {
                          label: 'Approved memory',
                          value: `${translationMemory.length} matches`,
                          description: 'Trusted Vietnamese reuse',
                          className: 'border-fuchsia-500/25 bg-fuchsia-500/10 text-fuchsia-700',
                        },
                        {
                          label: 'Dictionary vectors',
                          value: semanticContextLoading ? 'Loading' : `${vectorContext.length} matches`,
                          description: 'Semantic source references',
                          className: 'border-blue-500/25 bg-blue-500/10 text-blue-700',
                        },
                        {
                          label: 'Exact references',
                          value: 'Context pack',
                          description: 'Same-instance reference tone',
                          className: 'border-cyan-500/25 bg-cyan-500/10 text-cyan-800',
                        },
                        {
                          label: 'Options',
                          value: `${displaySuggestions.length} candidates`,
                          description: 'Evaluate before approval',
                          className: 'border-amber-500/25 bg-amber-500/10 text-amber-800',
                        },
                      ].map((item) => (
                        <div key={item.label} className={cn('rounded-lg border px-3 py-2 text-xs', item.className)}>
                          <div className="font-black uppercase tracking-[0.14em]">{item.label}</div>
                          <div className="mt-1 font-bold">{item.value}</div>
                          <div className="mt-1 leading-4 text-current/70">{item.description}</div>
                        </div>
                      ))}
                    </div>

                    <div className="mt-3 rounded-lg border border-border bg-card/90 px-3 py-2 text-xs leading-5 text-muted-foreground">
                      Recommended and auto-approve trust only current evaluation scores. Stale Score means the option should be re-evaluated before approving or using it for auto-approve decisions.
                      Dictionary and cross-locale references are reference-only; approved memory or evaluated candidate evidence is required before auto-approve can be trusted.
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-black uppercase tracking-wide">
                      <span className={cn(
                        'rounded-full border px-2.5 py-1',
                        reviewIssueSummary.formatIssues > 0
                          ? 'border-rose-400/35 bg-rose-500/12 text-rose-700'
                          : 'border-emerald-400/30 bg-emerald-500/10 text-emerald-700'
                      )}>
                        Format Issues {reviewIssueSummary.formatIssues}
                      </span>
                      <span className={cn(
                        'rounded-full border px-2.5 py-1',
                        reviewIssueSummary.glossaryIssues > 0
                          ? 'border-amber-400/35 bg-amber-500/12 text-amber-800'
                          : 'border-emerald-400/30 bg-emerald-500/10 text-emerald-700'
                      )}>
                        Glossary Issues {reviewIssueSummary.glossaryIssues}
                      </span>
                      <span className="rounded-full border border-blue-400/30 bg-blue-500/10 px-2.5 py-1 text-blue-700">
                        RAG Warnings {reviewIssueSummary.ragWarnings}
                      </span>
                      <span className="rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-700">
                        Safe Recommended {reviewIssueSummary.safeRecommended}
                      </span>
                    </div>

                    <div className="mt-4 space-y-3">
	                      {displaySuggestions.length === 0 ? (
	                        <div className="rounded-xl border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
	                          No Vietnamese options yet. Save a draft, run AI, or apply Translation Memory to start building options.
	                        </div>
	                      ) : (
	                        <>
		                        {displaySuggestions.map((suggestion) => {
                            const workspaceOptionKey = getWorkspaceOptionKey(suggestion);
	                          const isApprovedSuggestion = isWorkspaceOptionApproved(detail, suggestion);
	                          const isProcessingOption = suggestion.status === 'processing';
	                          const isFailedOption = suggestion.status === 'failed';
	                          const originLabel = getWorkspaceOptionOriginLabel(suggestion);
                            const originLabels = suggestion.originLabels?.length ? suggestion.originLabels : [originLabel];
	                          const scorePercent = getSuggestionScorePercent(suggestion);
                            const isHistoryOption = suggestion.kind === 'history' || suggestion.id < 0;
                            const riskFlags = suggestion.riskFlags ?? [];
                            const splitWarnings = splitSuggestionEvidenceWarnings(suggestion);
                            const contextCompletenessLabel = getContextCompletenessLabel(suggestion.contextCompleteness);
                            const hasEvaluationMetadata =
                              riskFlags.length > 0 ||
                              suggestion.languageStatus !== undefined ||
                              suggestion.formatStatus !== undefined ||
                              suggestion.autoApproveEligible !== undefined ||
                              suggestion.isScoreStale !== undefined;
                            const hasBlockingRisk = hasBlockingEvaluationRisk(suggestion);
                            const scoreCardBlockers = getSuggestionHardBlockers(suggestion);
                            const reviewStateLabel = getSuggestionReviewStateLabel(suggestion, splitWarnings);
                            const offerDeepEvaluate = shouldOfferDeepEvaluate(suggestion, splitWarnings);
                            const legacyRecommended =
                              !suggestion.isScoreStale &&
                              !hasEvaluationMetadata &&
                              scorePercent !== null &&
                              scorePercent >= RECOMMENDED_SCORE_PERCENT;
	                          const isRecommendedSuggestion =
	                            !isProcessingOption &&
	                            !isFailedOption &&
	                            !isApprovedSuggestion &&
                              !suggestion.isScoreStale &&
                              !hasBlockingRisk &&
	                            (suggestion.autoApproveEligible === true ||
                                suggestion.isRecommended === true ||
	                              legacyRecommended);
                            const approvalBlocked = !isApprovedSuggestion && hasBlockingRisk;
                            const optionMutationLocked = detailMutationLocked || isProcessingOption;
                            const suggestionReviewAudit = suggestionReviewAudits.get(workspaceOptionKey) ?? null;

	                          return (
	                            <div
                              key={workspaceOptionKey}
	                              className={cn(
	                                'rounded-xl border p-4 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg hover:shadow-black/20',
	                                isApprovedSuggestion
	                                  ? 'border-emerald-500/35 bg-emerald-50/60 shadow-[0_0_0_1px_rgba(16,185,129,0.12)]'
	                                  : isRecommendedSuggestion
	                                    ? 'border-amber-300/70 bg-gradient-to-br from-amber-50 via-white to-emerald-50/60 shadow-[0_0_0_1px_rgba(251,191,36,0.18)]'
	                                    : 'border-border bg-card'
	                              )}
	                            >
	                              <div className="flex flex-wrap items-start justify-between gap-3">
	                                <div className="flex flex-wrap items-center gap-2">
                                  {originLabels.map((label) => (
                                    <span
                                      key={label}
                                      className={cn(
                                        'rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide',
                                        getWorkspaceOptionOriginBadgeClass(label)
                                      )}
                                    >
                                      {label}
                                    </span>
                                  ))}
                                  {isSuggestionNotScored(suggestion) ? (
                                    <span
                                      className="rounded-full border border-slate-300 bg-slate-100 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-slate-700"
                                      title={getSuggestionScoreTitle(suggestion)}
                                    >
                                      Not scored
                                    </span>
                                  ) : scorePercent !== null ? (
	                                    <span
	                                      className={cn(
	                                        'rounded-full border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide',
	                                        getSuggestionScoreBadgeClass(scorePercent)
	                                      )}
	                                      title={getSuggestionScoreTitle(suggestion)}
	                                    >
	                                      AI Score {Math.round(scorePercent)}/100
	                                    </span>
	                                  ) : null}
                                  {suggestion.isScoreStale ? (
                                    <span
                                      className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/35 bg-amber-500/12 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-amber-800"
                                      title="This score was produced by an older evaluator prompt/model/version. Run Evaluate again before trusting it."
                                    >
                                      <RefreshCcw className="h-3 w-3" />
                                      Stale Score
                                    </span>
                                  ) : null}
                                  {suggestion.ragTrustLevel ? (
                                    <span
                                      className={cn(
                                        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide',
                                        suggestion.ragTrustLevel === 'critical' || suggestion.ragTrustLevel === 'high'
                                          ? 'border-emerald-400/35 bg-emerald-500/12 text-emerald-700'
                                          : suggestion.ragTrustLevel === 'medium'
                                            ? 'border-blue-400/35 bg-blue-500/12 text-blue-700'
                                            : 'border-border bg-card text-muted-foreground'
                                      )}
                                      title={suggestion.ragEvidenceSummary ?? 'RAG evidence trust for this evaluation.'}
                                    >
                                      <BookOpen className="h-3 w-3" />
                                      RAG {suggestion.ragTrustLevel}
                                    </span>
                                  ) : null}
                                  {suggestion.rerankUsed ? (
                                    <span
                                      className="inline-flex items-center gap-1.5 rounded-full border border-purple-400/35 bg-purple-500/12 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-purple-700"
                                      title="Local LLM rerank was used to prioritize selected RAG evidence."
                                    >
                                      Reranked
                                    </span>
                                  ) : null}
                                  {riskFlags.map((flag) => (
                                    <span
                                      key={flag}
                                      className={cn(
                                        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide',
                                        getSuggestionRiskBadgeClass(flag)
                                      )}
                                      title={suggestion.autoApproveBlockedReason ?? getSuggestionRiskLabel(flag)}
                                    >
                                      {flag !== 'close_tie' ? <AlertCircle className="h-3 w-3" /> : null}
                                      {getSuggestionRiskLabel(flag)}
                                    </span>
                                  ))}
                                  {reviewStateLabel ? (
                                    <span
                                      className={cn(
                                        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide',
                                        getSuggestionReviewStateBadgeClass(reviewStateLabel)
                                      )}
                                      title={
                                        reviewStateLabel === 'Fix candidate first'
                                          ? 'Deep Evaluate will not fix deterministic candidate problems such as source-copy, English-dominant text, or protected syntax mismatch.'
                                          : reviewStateLabel === 'Deep Evaluate available'
                                            ? 'This row has review/operational uncertainty; run Deep Evaluate for a slower thinking-enabled score.'
                                            : undefined
                                      }
                                    >
                                      {reviewStateLabel === 'Deep Evaluate available' ? <BookOpen className="h-3 w-3" /> : null}
                                      {reviewStateLabel}
                                    </span>
                                  ) : null}
                                  {suggestion.version ? (
                                    <span className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                                      Version {suggestion.version}
                                    </span>
                                  ) : null}
	                                  {isRecommendedSuggestion ? (
	                                    <span className="rounded-full border border-amber-300/45 bg-amber-400/15 px-2.5 py-1 text-[11px] font-black uppercase tracking-wide text-amber-800 shadow-sm shadow-amber-950/30">
	                                      Recommended
	                                    </span>
	                                  ) : null}
	                                  {isApprovedSuggestion ? (
	                                    <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-emerald-700">
	                                      Approved
                                    </span>
                                  ) : null}
	                                  {isProcessingOption ? (
	                                    <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-400/35 bg-blue-500/12 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-blue-700">
	                                      <Loader2 className="h-3 w-3 animate-spin" />
	                                      AI Processing
	                                    </span>
	                                  ) : null}
	                                  {isFailedOption ? (
	                                    <span
	                                      className="inline-flex items-center gap-1.5 rounded-full border border-rose-400/35 bg-rose-500/12 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-rose-700"
	                                      title={suggestion.errorMessage ?? 'AI suggestion failed.'}
	                                    >
	                                      <AlertCircle className="h-3 w-3" />
	                                      Failed
	                                    </span>
	                                  ) : null}
                                  <span className="text-xs text-muted-foreground">
                                    {formatUpdatedAt(suggestion.createdAt)}
                                  </span>
                                </div>
                                <div className="flex items-center gap-2">
	                                  <button
	                                    type="button"
	                                    onClick={() => handleEditSuggestion(suggestion)}
	                                    disabled={optionMutationLocked}
	                                    className={cn(compactActionButtonBase, actionButtonVariants.secondary)}
	                                  >
	                                    <Edit2 className="h-4 w-4" />
	                                    {editingSuggestionId === suggestion.id ? 'Editing' : 'Edit'}
	                                  </button>
                                  <button
		                                    type="button"
		                                    onClick={() => void handleEvaluateSingleSuggestion(suggestion.id, suggestion.suggestedText ?? '')}
		                                    disabled={optionMutationLocked || detailEvaluationBusy || evaluatingSuggestionId !== null || clearingEvaluationKey !== null}
		                                    className={cn(compactActionButtonBase, actionButtonVariants.secondary)}
		                                  >
	                                    {evaluatingSuggestionId === suggestion.id ? (
	                                      <Loader2 className="h-4 w-4 animate-spin" />
                                    ) : (
                                      <Sparkles className="h-4 w-4" />
                                    )}
                                    {evaluatingSuggestionId === suggestion.id ? 'Evaluating...' : 'Evaluate'}
                                  </button>
                                  {offerDeepEvaluate ? (
                                    <button
		                                    type="button"
		                                    onClick={() => void handleEvaluateActiveOptions({ evaluationMode: 'deep', rowTimeoutMs: 600_000 })}
		                                    disabled={optionMutationLocked || detailEvaluationBusy || evaluatingSuggestionId !== null || clearingEvaluationKey !== null}
		                                    className={cn(compactActionButtonBase, actionButtonVariants.secondary)}
                                      title="Queue a thinking-enabled evaluate-only pass for this row. It cannot approve automatically."
		                                  >
                                      <BookOpen className="h-4 w-4" />
                                      Deep
                                    </button>
                                  ) : null}
                                  {scorePercent !== null ? (
                                    <button
                                      type="button"
                                      onClick={() => void handleClearEvaluationScores(suggestion)}
                                      disabled={optionMutationLocked || evaluatingSuggestionId !== null || clearingEvaluationKey !== null}
                                      className={cn(compactActionButtonBase, actionButtonVariants.outline)}
                                      title="Clear this stored AI score"
                                    >
                                      {clearingEvaluationKey === workspaceOptionKey ? (
                                        <Loader2 className="h-4 w-4 animate-spin" />
                                      ) : (
                                        <RefreshCcw className="h-4 w-4" />
                                      )}
                                      {clearingEvaluationKey === workspaceOptionKey ? 'Clearing...' : 'Clear Score'}
                                    </button>
                                  ) : null}
                                  <button
	                                    type="button"
	                                    onClick={() =>
	                                      isApprovedSuggestion
	                                        ? void handleUnapprove()
	                                        : void handleApproveSuggestion(suggestion)
	                                    }
	                                    disabled={
	                                      optionMutationLocked ||
                                        clearingEvaluationKey !== null ||
                                        approvalBlocked ||
	                                      approvingSuggestionId !== null ||
	                                      deletingSuggestionId !== null ||
	                                      (isApprovedSuggestion && unapproving)
	                                    }
                                      title={
                                        approvalBlocked
                                          ? suggestion.autoApproveBlockedReason ?? 'Resolve blocking evaluation risks before approval.'
                                          : undefined
                                      }
	                                    className={cn(
	                                      compactActionButtonBase,
	                                      isApprovedSuggestion ? actionButtonVariants.warning : actionButtonVariants.primary,
	                                      isRecommendedSuggestion ? 'ring-2 ring-amber-300/25' : ''
	                                    )}
	                                  >
	                                    {approvingSuggestionId === suggestion.id || (isApprovedSuggestion && unapproving) ? (
	                                      <Loader2 className="h-4 w-4 animate-spin" />
                                    ) : isApprovedSuggestion ? (
                                      <Undo2 className="h-4 w-4" />
                                    ) : (
	                                      <CheckCircle2 className="h-4 w-4" />
	                                    )}
	                                    {isApprovedSuggestion
	                                      ? 'Unapprove'
	                                      : isRecommendedSuggestion
	                                        ? 'Approve Recommended'
	                                        : 'Approve'}
	                                  </button>
	                                  <button
	                                    type="button"
	                                    onClick={() => void handleDeleteSuggestion(suggestion.id)}
	                                    disabled={isHistoryOption || optionMutationLocked || clearingEvaluationKey !== null || approvingSuggestionId !== null || deletingSuggestionId !== null}
	                                    className={cn(compactActionButtonBase, actionButtonVariants.destructive)}
                                      title={isHistoryOption ? 'History-backed options are kept for audit and cannot be deleted here.' : 'Delete this option'}
	                                  >
                                    {deletingSuggestionId === suggestion.id ? (
                                      <Loader2 className="h-4 w-4 animate-spin" />
                                    ) : (
                                      <Trash2 className="h-4 w-4" />
                                    )}
                                    Delete
                                  </button>
                                </div>
                              </div>
                              {scoreCardBlockers.length > 0 ? (
                                <div className="mt-3 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs font-semibold leading-5 text-amber-900">
                                  <span className="font-black">Blocked / review reason:</span>{' '}
                                  {scoreCardBlockers.slice(0, 3).join('; ')}
                                  {scoreCardBlockers.length > 3 ? ` +${scoreCardBlockers.length - 3} more` : ''}
                                </div>
                              ) : null}
	                              <div className="mt-3 whitespace-pre-wrap break-words text-sm leading-7 text-foreground">
	                                {isProcessingOption
	                                  ? 'AI suggestion is queued or generating. You can continue editing other rows while this finishes.'
	                                  : renderSourceText(suggestion.suggestedText ?? '', activeGlossaryMatches, insertIntoDraft, {
                                      glossarySide: 'target',
                                      keyPrefix: `vietnamese-option-${workspaceOptionKey}`,
                                    })}
	                              </div>
                                {suggestion.warningOverrideReason ? (
                                  <div className="mt-3 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs leading-5 text-amber-900">
                                    <span className="font-black">Approved despite warnings:</span>{' '}
                                    <span className="whitespace-pre-wrap break-words">{suggestion.warningOverrideReason}</span>
                                  </div>
                                ) : null}
                                {renderReviewAuditPanel(suggestionReviewAudit, 'Format / Glossary Audit')}
	                              {scorePercent !== null || isSuggestionNotScored(suggestion) ? renderWhyThisScore(suggestion, splitWarnings) : null}
                                {suggestion.ragEvidenceSummary ||
                                contextCompletenessLabel ||
                                splitWarnings.qualityWarnings.length > 0 ||
                                splitWarnings.operationalWarnings.length > 0 ? (
                                  <div className="mt-3 rounded-lg border border-blue-500/20 bg-blue-500/10 px-3 py-2 text-xs leading-relaxed text-blue-700">
                                    {suggestion.ragEvidenceSummary ? (
                                      <div>
                                        <span className="font-bold">RAG evidence:</span> {suggestion.ragEvidenceSummary}
                                      </div>
                                    ) : null}
                                    {contextCompletenessLabel ? (
                                      <div className="mt-1">
                                        <span className="font-bold">Context:</span> {contextCompletenessLabel}
                                      </div>
                                    ) : null}
                                    {splitWarnings.qualityWarnings.length > 0 ? (
                                      <div
                                        className="mt-1 text-amber-800"
                                        title="Quality warnings affect trust and can block auto-approve. Exact references and candidate history can help scoring, but approved memory is required for trusted auto-approve."
                                      >
                                        <span className="font-bold">Quality warnings:</span>{' '}
                                        {splitWarnings.qualityWarnings.map(formatEvidenceWarning).join(' ')}
                                      </div>
                                    ) : null}
                                    {splitWarnings.operationalWarnings.length > 0 ? (
                                      <div
                                        className="mt-1 text-slate-600"
                                        title="Operational warnings explain slow or unavailable optional RAG sources. They are diagnostics and do not block trust by themselves."
                                      >
                                        <span className="font-bold">Operational warnings:</span>{' '}
                                        {splitWarnings.operationalWarnings.map(formatEvidenceWarning).join(' ')}
                                      </div>
                                    ) : null}
                                  </div>
                                ) : null}
	                            </div>
	                          );
	                        })}
	                        </>
	                      )}
                    </div>
                  </div>

                </div>
              )}
            </div>
          </section>
        </div>
        ) : null}
        </AppErrorBoundary>
        <AppErrorBoundary
          title="AI task panel failed"
          description="The AI task manager hit a rendering error, but the Workspace editor remains usable."
          resetKey={`${queueSnapshot.processingCount}:${queueSnapshot.queuedCount}:${queueSnapshot.failedCount}:${queueSnapshot.completedCount}:${queueSnapshot.longRunningCount ?? 0}`}
          retryLabel="Retry AI Tasks"
          onRetry={resumeQueuePolling}
        >
          <WorkspaceQueueTracker
            processingCount={queueSnapshot.processingCount}
            queuedCount={queueSnapshot.queuedCount}
            completedCount={queueSnapshot.completedCount}
            failedCount={queueSnapshot.failedCount}
            longRunningCount={queueSnapshot.longRunningCount ?? queueSnapshot.summary.longRunningCount}
            longRunningWarningMs={queueSnapshot.longRunningWarningMs ?? queueSnapshot.summary.longRunningWarningMs}
            items={queueSnapshot.items}
            unavailable={queueUnavailable}
            cancelling={cancellingQueue}
            onCancelQueued={() => void handleCancelRemaining()}
            onRefresh={resumeQueuePolling}
          />
        </AppErrorBoundary>
      </div>
    </div>
  );
}

function WorkspacePageBoundary() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const resetKey = `${pathname}?${searchParams.toString()}`;

  return (
    <AppErrorBoundary
      title="Workspace page failed"
      description="A page-level Workspace component hit a rendering error. Sidebar navigation and the rest of the app should remain usable."
      resetKey={resetKey}
      retryLabel="Retry Workspace"
    >
      <WorkspacePageContent />
    </AppErrorBoundary>
  );
}

export default function WorkspacePage() {
  return (
    <Suspense
      fallback={
        <div className="h-full overflow-hidden bg-background px-4 py-3 text-foreground md:px-6">
          <div className="mx-auto flex h-full min-h-0 max-w-[1800px] flex-col gap-3">
            <WorkspaceProgressOverlay
              title="Preparing Workspace"
              description="Resolving the workspace scope and loading the initial translation surface."
            />
          </div>
        </div>
      }
    >
      <WorkspacePageBoundary />
    </Suspense>
  );
}
