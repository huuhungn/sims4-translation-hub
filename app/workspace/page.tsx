'use client';

import React, { Suspense, startTransition, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { Virtuoso, type VirtuosoHandle } from 'react-virtuoso';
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
  Eye,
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
import { formatNumber } from '@/lib/format-number';
import { getNextMissingTag } from '@/lib/missing-tag';
import { findRowToOpen } from '@/lib/workspace-open-row';
import { getPageJumpStep, PAGE_JUMP_LIMIT, pageJumpRowKey, type PageJump } from '@/lib/workspace-page-jump';
import { cn } from '@/lib/utils';
import { RECOMMENDED_SCORE_PERCENT } from '@/domain/approval-policy/auto-approval';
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
import { ApprovedAuditFindings } from '@/components/workspace/ApprovedAuditFindings';
import { ApprovedConsistencyPanel } from '@/components/workspace/ApprovedConsistencyPanel';
import { WorkspaceConfirmDialog } from '@/components/workspace/WorkspaceConfirmDialog';
import { WorkspaceProgressOverlay } from '@/components/workspace/WorkspaceProgressOverlay';
import { WorkspaceScopeSelect, type WorkspaceScopeOption } from '@/components/workspace/WorkspaceScopeSelect';
import { WorkspacePackMultiSelect, type WorkspacePackMultiSelectOption } from '@/components/workspace/WorkspacePackMultiSelect';
import { WorkspaceQueueTracker } from '@/components/workspace/WorkspaceQueueTracker';
import { FuzzyMatchSource } from '@/components/workspace/FuzzyMatchSource';
import { GameUsage } from '@/components/workspace/GameUsage';
import { GenderPreview } from '@/components/workspace/GenderPreview';
import {
  useWorkspaceScope,
  type WorkspaceAiScoreFilter,
  type WorkspaceContentFilter,
  type WorkspaceDisplayStatus,
  type WorkspaceFilter,
  type WorkspaceSort,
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
import {
  findNextUnapprovedIndex,
  getWorkspaceKeyFocus,
  getWorkspaceRowKeyAction,
  getWorkspaceShortcutAction,
} from '@/lib/workspace-shortcuts';
import { buildWorkspaceFocusHref, buildWorkspaceScopedHref } from '@/lib/workspace-url';
import { localizeWorkspaceOriginLabels } from '@/lib/workspace-origin-labels';
import {
  buildTranslationReviewAudit,
  getApprovalWarnings,
  type ReviewGlossaryEntry,
  type TranslationReviewAudit,
} from '@/lib/translation-review-audit';
import { applyTranslationLintFixes, DISMISSABLE_LINT_CODES } from '@/lib/translation-lint';
import type { LintDismissals } from '@/lib/lint-dismissal';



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
    skippedProtected?: number;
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

function getJumpEndMessage(jump: Pick<PageJump, 'direction' | 'unapprovedOnly'>): string {
  if (!jump.unapprovedOnly) return 'Đã duyệt. Đây là dòng cuối của danh sách.';
  return jump.direction === 1 ? 'Không còn dòng chưa duyệt nào phía sau.' : 'Không còn dòng chưa duyệt nào phía trước.';
}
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
  'inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-bold transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-50';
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
  return suggestion.notScoredReason ?? suggestion.qualityFallbackReason ?? suggestion.llmFallbackReason ?? 'Bộ chấm điểm không trả về điểm dùng được.';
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
      return 'Bị loại: chép nguyên bản tiếng Anh';
    case 'english_dominant':
      return 'Phần lớn là tiếng Anh';
    case 'mixed_language':
      return 'Lẫn ngôn ngữ';
    case 'literal_mistranslation':
      return 'Dịch sai do bám sát chữ';
    case 'format_mismatch':
      return 'Sai định dạng';
    case 'grounding_hallucination':
      return 'Không khớp nguồn tham chiếu';
    case 'empty_translation':
      return 'Trống';
    case 'close_tie':
      return 'Cần soát: điểm sát nhau';
    default:
      return 'Cần soát';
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
    return `Chưa chấm điểm: ${getSuggestionNotScoredReason(suggestion) ?? 'hãy chấm điểm lại trước khi soát.'}`;
  }
  const rubric = suggestion.rubric;
  const parts = [
    suggestion.scoreReasoning,
    rubric
      ? `Tiêu chí: nghĩa ${rubric.meaningAccuracy}, độ tự nhiên ${rubric.vietnameseNaturalness}, thuật ngữ ${rubric.terminologyConsistency}, giọng điệu ${rubric.simsTone}, định dạng ${rubric.formatIntegrity}, ngữ cảnh ${rubric.contextFit}.`
      : null,
    suggestion.autoApproveBlockedReason ? `Chặn tự động duyệt: ${suggestion.autoApproveBlockedReason}` : null,
  ].filter(Boolean);
  return parts.join('\n') || 'Điểm chấm AI';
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
    blockers.add('Sai cú pháp được bảo vệ');
  }
  if (suggestion.languageStatus === 'source_copy') {
    blockers.add('Chép nguyên bản tiếng Anh');
  }
  for (const warning of suggestion.groundingWarnings ?? []) {
    blockers.add(`Nguồn tham chiếu: ${warning}`);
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
  if (isSuggestionNotScored(suggestion)) return 'Chưa chấm điểm';
  if (shouldFixCandidateBeforeDeepEvaluate(suggestion)) return 'Sửa phương án trước';
  if (hasOperationalTimeoutEvidence(suggestion, splitWarnings)) return 'Quá thời gian vận hành';
  if (hasOperationalWarningEvidence(suggestion, splitWarnings)) return 'Cảnh báo vận hành';
  if (shouldOfferDeepEvaluate(suggestion, splitWarnings)) return 'Có thể chấm điểm sâu';
  if (hasBlockingEvaluationRisk(suggestion)) return 'Lỗi chặn';
  return null;
}

function getSuggestionReviewStateBadgeClass(label: string): string {
  if (label === 'Có thể chấm điểm sâu') return 'border-blue-400/35 bg-blue-500/12 text-blue-700';
  if (label === 'Quá thời gian vận hành' || label === 'Cảnh báo vận hành' || label === 'Chưa chấm điểm') return 'border-amber-400/35 bg-amber-500/12 text-amber-800';
  return 'border-rose-400/35 bg-rose-500/12 text-rose-700';
}

function formatEvidenceWarning(warning: string): string {
  if (warning === 'no_approved_memory_evidence') {
    return 'Cần soát thủ công: không có bằng chứng từ bộ nhớ đã duyệt.';
  }
  if (warning === 'reference_only_context') {
    return 'Cần soát thủ công: ngữ cảnh RAG đã chọn chỉ để tham khảo.';
  }
  if (warning === 'llm_rerank_fallback') {
    return 'Rerank dự phòng: bằng chứng đã chọn được dùng mà không qua LLM rerank.';
  }
  if (warning.startsWith('source_timeout:')) {
    const source = warning.split(':')[1]?.replaceAll('_', ' ') || 'nguồn RAG';
    return `Ngữ cảnh tùy chọn bị quá thời gian: ${source}.`;
  }
  if (warning.startsWith('source_failed:')) {
    const source = warning.split(':')[1]?.replaceAll('_', ' ') || 'nguồn RAG';
    return `Không lấy được ngữ cảnh tùy chọn: ${source}.`;
  }
  return warning;
}

function formatReviewAuditItem(value: string): string {
  return value.replace(/^(tag|placeholder|token|sims_literal):/, '');
}

// Lint codes the reviewer dismissed for exactly this text; a text that differs from the one they were saved for gets none.
function dismissedLintCodesFor(detail: { lintDismissals?: LintDismissals } | null, targetText: string): string[] | undefined {
  return detail?.lintDismissals?.forText === targetText ? detail.lintDismissals.codes : undefined;
}

function renderReviewAuditPanel(
  audit: TranslationReviewAudit | null,
  title: string,
  lintFix?: { sourceText: string; targetText: string; apply: (text: string) => void; disabled?: boolean },
  lintDismiss?: { disabled?: boolean; dismiss: (code: string) => void; restore: (code: string) => void }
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
          {hasIssues ? `${protectedIssueCount + lockedMissingCount} lỗi` : 'Đạt'}
        </span>
      </div>

      {audit.protectedSyntax.status === 'mismatch' ? (
        <div className="mt-2 space-y-1">
          {audit.protectedSyntax.missing.length > 0 ? (
            <div>
              <span className="font-bold">Thiếu cú pháp:</span>{' '}
              {audit.protectedSyntax.missing.map(formatReviewAuditItem).join(', ')}
            </div>
          ) : null}
          {audit.protectedSyntax.unexpected.length > 0 ? (
            <div>
              <span className="font-bold">Cú pháp thừa:</span>{' '}
              {audit.protectedSyntax.unexpected.map(formatReviewAuditItem).join(', ')}
            </div>
          ) : null}
          {audit.protectedSyntax.lineBreakMismatch ? (
            <div>
              <span className="font-bold">Xuống dòng:</span> bản tiếng Anh {audit.protectedSyntax.sourceLineBreaks.length}, bản dịch {audit.protectedSyntax.targetLineBreaks.length}
            </div>
          ) : null}
        </div>
      ) : null}

      {lockedMissingCount > 0 ? (
        <div className="mt-2">
          <span className="font-bold">Thiếu thuật ngữ khóa:</span>{' '}
          {audit.glossaryAudit.lockedMissing
            .map((entry) => `${entry.englishTerm} -> ${entry.vietnameseTerm}`)
            .join('; ')}
        </div>
      ) : null}

      {audit.glossaryAudit.referenceMatched.length > 0 ? (
        <div className="mt-2 text-current/75">
          <span className="font-bold">Thuật ngữ tham khảo:</span>{' '}
          {audit.glossaryAudit.referenceMatched
            .slice(0, 4)
            .map((entry) => `${entry.englishTerm} -> ${entry.vietnameseTerm}`)
            .join('; ')}
        </div>
      ) : null}

      {audit.lint.length > 0 ? (
        <div role="group" className="mt-2 border-t border-current/15 pt-2 text-amber-900" aria-label="Kiểm tra văn phong">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold">Kiểm tra văn phong ({audit.lint.length}):</span>
            {lintFix && audit.lint.filter((issue) => issue.fixed !== undefined).length > 1 ? (
              <button
                type="button"
                disabled={lintFix.disabled}
                onClick={() => lintFix.apply(
                    applyTranslationLintFixes(
                      lintFix.sourceText,
                      lintFix.targetText,
                      audit.lintDismissed.map((issue) => issue.code)
                    )
                  )}
                aria-label={`Sửa tất cả ${audit.lint.filter((issue) => issue.fixed !== undefined).length} lỗi văn phong`}
                className="rounded-full border border-amber-500/40 bg-background/70 px-2 py-0.5 font-bold transition-colors hover:bg-amber-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40 disabled:cursor-not-allowed disabled:opacity-60"
              >
                Sửa tất cả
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
                    aria-label={`Sửa: ${issue.message}`}
                    className="rounded-full border border-amber-500/40 bg-background/70 px-2 py-0.5 font-bold transition-colors hover:bg-amber-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    Sửa
                  </button>
                ) : null}
                {lintDismiss && DISMISSABLE_LINT_CODES.has(issue.code) ? (
                  <button
                    type="button"
                    disabled={lintDismiss.disabled}
                    onClick={() => lintDismiss.dismiss(issue.code)}
                    aria-label={`Bỏ qua cảnh báo: ${issue.message}`}
                    title="Cảnh báo sẽ hiện lại nếu bản gốc hoặc bản dịch thay đổi"
                    className="rounded-full border border-amber-500/40 bg-background/70 px-2 py-0.5 font-bold transition-colors hover:bg-amber-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    Bỏ qua
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {lintDismiss && audit.lintDismissed.length > 0 ? (
        <div role="group" className="mt-2 border-t border-current/15 pt-2 text-current/75" aria-label="Cảnh báo văn phong đã bỏ qua">
          <span className="font-bold">Đã bỏ qua ({audit.lintDismissed.length}):</span>
          <ul className="mt-1 space-y-1">
            {audit.lintDismissed.map((issue) => (
              <li key={issue.code} className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1">{issue.message}</span>
                <button
                  type="button"
                  disabled={lintDismiss.disabled}
                  onClick={() => lintDismiss.restore(issue.code)}
                  aria-label={`Hiện lại cảnh báo: ${issue.message}`}
                  className="rounded-full border border-amber-500/40 bg-background/70 px-2 py-0.5 font-bold transition-colors hover:bg-amber-500/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/40 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Hiện lại
                </button>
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
    suggestion.contextBuildMs !== undefined ? `Ngữ cảnh ${formatScoreTraceMs(suggestion.contextBuildMs)}` : null,
    suggestion.ragOnlyMs !== undefined ? `RAG ${formatScoreTraceMs(suggestion.ragOnlyMs)}` : null,
    suggestion.llmEvalMs !== undefined ? `LLM ${formatScoreTraceMs(suggestion.llmEvalMs)}` : null,
    suggestion.retryMs !== undefined ? `Thử lại ${formatScoreTraceMs(suggestion.retryMs)}` : null,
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
        {isNotScored ? 'Vì sao chưa chấm điểm?' : 'Vì sao có điểm này?'}
      </summary>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <div className="rounded-lg border border-border bg-background px-3 py-2">
          <div className="font-black uppercase tracking-[0.14em] text-foreground">Kết luận</div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {isNotScored ? (
              <span className="rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 font-black text-slate-700">
                Chưa chấm điểm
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
                {suggestion.autoApproveEligible ? 'Đủ điều kiện tự duyệt' : 'Không đủ điều kiện tự duyệt'}
              </span>
            ) : null}
          </div>
          {isNotScored && notScoredReason ? (
            <div className="mt-2 text-amber-800">Cần chấm lại: {notScoredReason}</div>
          ) : null}
          {suggestion.scoreReasoning ? (
            <div className="mt-2 text-foreground/80">{suggestion.scoreReasoning}</div>
          ) : null}
        </div>

        <div className="rounded-lg border border-border bg-background px-3 py-2">
          <div className="font-black uppercase tracking-[0.14em] text-foreground">Lỗi chặn</div>
          {hardBlockers.length > 0 ? (
            <ul className="mt-2 space-y-1 text-rose-700">
              {hardBlockers.map((blocker) => (
                <li key={blocker}>- {blocker}</li>
              ))}
            </ul>
          ) : (
            <div className="mt-2 text-emerald-700">Không ghi nhận lỗi nào.</div>
          )}
        </div>

        <div className="rounded-lg border border-border bg-background px-3 py-2">
          <div className="font-black uppercase tracking-[0.14em] text-foreground">Bằng chứng RAG</div>
          <div className="mt-2 space-y-1">
            {suggestion.ragTrustLevel ? <div><span className="font-bold">Độ tin cậy:</span> {formatTraceToken(suggestion.ragTrustLevel)}</div> : null}
            {suggestion.contextCompleteness ? <div><span className="font-bold">Độ đầy đủ:</span> {formatTraceToken(suggestion.contextCompleteness)}</div> : null}
            {suggestion.contextProfile ? <div><span className="font-bold">Hồ sơ:</span> {formatTraceToken(suggestion.contextProfile)}</div> : null}
            {suggestion.ragEvidenceSummary ? (
              <div><span className="font-bold">Bằng chứng:</span> {suggestion.ragEvidenceSummary}</div>
            ) : (
              <div className="text-muted-foreground">Chưa có tóm tắt bằng chứng.</div>
            )}
          </div>
        </div>

        <div className="rounded-lg border border-border bg-background px-3 py-2">
          <div className="font-black uppercase tracking-[0.14em] text-foreground">Cảnh báo</div>
          {splitWarnings.qualityWarnings.length > 0 ? (
            <div className="mt-2 text-amber-800">
              <span className="font-bold">Chất lượng:</span>{' '}
              {splitWarnings.qualityWarnings.map(formatEvidenceWarning).join(' ')}
            </div>
          ) : null}
          {splitWarnings.operationalWarnings.length > 0 ? (
            <div className="mt-2 text-slate-600">
              <span className="font-bold">Vận hành:</span>{' '}
              {splitWarnings.operationalWarnings.map(formatEvidenceWarning).join(' ')}
            </div>
          ) : null}
          {splitWarnings.qualityWarnings.length === 0 && splitWarnings.operationalWarnings.length === 0 ? (
            <div className="mt-2 text-emerald-700">Không ghi nhận cảnh báo nào.</div>
          ) : null}
        </div>

        <div className="rounded-lg border border-border bg-background px-3 py-2 md:col-span-2">
          <div className="font-black uppercase tracking-[0.14em] text-foreground">Thời gian</div>
          <div className="mt-2 flex flex-wrap gap-2 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
            {suggestion.evaluationMode ? <span>Chế độ: {suggestion.evaluationMode}</span> : null}
            {suggestion.thinkingEnabled !== undefined ? <span>Suy luận: {suggestion.thinkingEnabled ? 'bật' : 'tắt'}</span> : null}
            {suggestion.modelName ? <span>Mô hình: {suggestion.modelName}</span> : null}
            {suggestion.evaluationJobId ? (
              <a
                href={`/ai-tasks?jobId=${encodeURIComponent(suggestion.evaluationJobId)}`}
                className="inline-flex items-center gap-1 text-blue-700 underline-offset-2 hover:underline"
                title="Mở bằng chứng tác vụ AI đã lưu cho điểm này"
              >
                Tác vụ: {suggestion.evaluationJobId}
                <ExternalLink className="h-3 w-3" />
              </a>
            ) : null}
            {suggestion.evaluationRunCircuitKey ? <span>Lượt chạy: {suggestion.evaluationRunCircuitKey}</span> : null}
            {suggestion.evaluationJobCreatedAt ? <span>Vào hàng đợi lúc: {formatUpdatedAt(suggestion.evaluationJobCreatedAt)}</span> : null}
            {suggestion.evaluationVersion ? <span>Phiên bản chấm điểm: {suggestion.evaluationVersion}</span> : null}
            {timingItems.map((item) => <span key={item}>{item}</span>)}
            {suggestion.qualityFallbackReason ? <span>Dự phòng: {suggestion.qualityFallbackReason}</span> : null}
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
      return 'Ngữ cảnh đầy đủ';
    case 'degraded_safe':
      return 'Ngữ cảnh thiếu nhưng an toàn';
    case 'degraded_review_required':
      return 'Ngữ cảnh thiếu: cần soát';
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

  if (option.kind === 'history') return 'Lịch sử phiên bản';
  if (source === 'ai') return 'Gợi ý AI';
  if (source === 'tm') return 'Bộ nhớ dịch';
  if (editSource.includes('import') || createdBy.includes('import') || existingLabel?.toLowerCase() === 'upload') {
    return 'Bản nháp đã nhập';
  }
  if (existingLabel && !/^version\s+\d+$/i.test(existingLabel)) {
    if (existingLabel === 'Human Draft') return 'Thủ công';
    if (existingLabel === 'AI Suggestion') return 'Gợi ý AI';
    if (existingLabel === 'Approved') return 'Thủ công';
    return existingLabel;
  }
  return 'Thủ công';
}

function getWorkspaceOptionOriginBadgeClass(label: string): string {
  if (label === 'Gợi ý AI') return 'border border-blue-500/30 bg-blue-500/10 text-blue-700';
  if (label === 'Bộ nhớ dịch') return 'border border-fuchsia-500/30 bg-fuchsia-500/10 text-fuchsia-700';
  if (label === 'Bản nháp đã nhập') return 'border border-cyan-400/35 bg-cyan-500/12 text-cyan-800';
  if (label === 'Lịch sử phiên bản') return 'border border-violet-400/35 bg-violet-500/12 text-violet-700';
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
    for (const label of localizeWorkspaceOriginLabels([primaryLabel, ...(option.originLabels ?? [])])) {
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
  if (item.state === 'queued') return 'Chấm điểm đang chờ';
  if (item.state !== 'generating') return null;

  const progress = readQueueProgress(item.progress);
  if (
    progress.stage === 'recording_scores' &&
    progress.completed !== null &&
    progress.total !== null &&
    progress.total > 0
  ) {
    return `Đang chấm phương án ${Math.min(progress.completed + 1, progress.total)}/${progress.total}`;
  }
  if (progress.stage === 'evaluating_options_batch' && progress.total !== null && progress.total > 0) {
    return `Đang chấm ${progress.total} phương án`;
  }
  return 'Đang chấm điểm';
}

function getQueueStatusLabel(item: QueueStatusItem | null | undefined): string | null {
  if (!item) return null;
  if (item.taskKind === 'evaluation') return getEvaluationQueueLabel(item);
  if (item.taskKind === 'batch_translate') {
    return item.state === 'queued' ? 'Dịch đang chờ' : item.state === 'generating' ? 'Đang dịch' : null;
  }
  if (item.taskKind === 'generation') {
    return item.state === 'queued' ? 'Tạo gợi ý đang chờ' : item.state === 'generating' ? 'Đang tạo gợi ý' : null;
  }
  return item.state === 'queued' ? 'Đang chờ' : item.state === 'generating' ? 'Đang chạy' : null;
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
    originLabels: option.originLabels?.length ? localizeWorkspaceOriginLabels(option.originLabels) : [sourceLabel],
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
    label: 'Chờ xử lý',
    badgeClassName: 'border-slate-500/40 bg-slate-500/10 text-slate-700',
  },
  ai_translated: {
    label: 'AI gợi ý',
    badgeClassName: 'border-blue-500/30 bg-blue-500/12 text-blue-700',
  },
  human_edited: {
    label: 'Người dịch đã sửa',
    badgeClassName: 'border-amber-500/30 bg-amber-500/12 text-amber-800',
  },
  approved: {
    label: 'Đã duyệt',
    badgeClassName: 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700',
  },
  rejected: {
    label: 'Từ chối',
    badgeClassName: 'border-rose-500/30 bg-rose-500/12 text-rose-700',
  },
  needs_review: {
    label: 'Cần soát',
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
    label: 'Chưa dịch',
    badgeClassName: 'border-slate-500/40 bg-slate-500/12 text-slate-700',
    panelClassName: 'border-slate-500/30 bg-slate-500/10 text-slate-700',
  },
  draft: {
    label: 'Nháp',
    badgeClassName: 'border-amber-400/40 bg-amber-500/15 text-amber-800',
    panelClassName: 'border-amber-400/35 bg-amber-500/12 text-amber-800',
  },
  ai_suggested: {
    label: 'AI gợi ý',
    badgeClassName: 'border-indigo-400/40 bg-indigo-500/15 text-indigo-700',
    panelClassName: 'border-indigo-400/35 bg-indigo-500/12 text-indigo-700',
  },
  needs_review: {
    label: 'Cần soát',
    badgeClassName: 'border-orange-400/40 bg-orange-500/15 text-orange-800',
    panelClassName: 'border-orange-400/35 bg-orange-500/12 text-orange-800',
  },
  approved: {
    label: 'Đã duyệt',
    badgeClassName: 'border-emerald-400/45 bg-emerald-500/15 text-emerald-700',
    panelClassName: 'border-emerald-400/35 bg-emerald-500/12 text-emerald-700',
  },
  rejected: {
    label: 'Từ chối',
    badgeClassName: 'border-rose-400/45 bg-rose-500/15 text-rose-700',
    panelClassName: 'border-rose-400/35 bg-rose-500/12 text-rose-700',
  },
};

function getStatusLabel(status: WorkspaceFilter | TranslationStatus | WorkspaceDisplayStatus): string {
  if (status === 'all') return 'Mọi trạng thái';
  if (status in displayStatusMeta) return displayStatusMeta[status as WorkspaceDisplayStatus].label;
  return statusMeta[status as TranslationStatus]?.label ?? status;
}

function getSourceFilterLabel(sourceFilter: WorkspaceSourceFilter): string {
  if (sourceFilter === 'changed') return 'Bản tiếng Anh đã đổi';
  if (sourceFilter === 'missing') return 'Mất bản tiếng Anh';
  if (sourceFilter === 'active') return 'Bản tiếng Anh hiện hành';
  if (sourceFilter === 'new') return 'Bản tiếng Anh mới nhập';
  if (sourceFilter === 'target_new') return 'Bản dịch mới tải lên';
  if (sourceFilter === 'target_changed') return 'Bản dịch đã đổi';
  if (sourceFilter === 'target_candidate_added') return 'Đã thêm phương án từ tệp tải lên';
  if (sourceFilter === 'target_unchanged') return 'Bản dịch không đổi';
  return 'Tất cả nguồn';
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
      return 'Tất cả điểm AI';
    case 'evaluated':
      return 'Đã chấm điểm (có điểm)';
    case 'pending':
      return 'Chưa chấm điểm (không có điểm)';
    case 'high_confidence':
      return 'Độ tin cậy cao (>= 85)';
    case 'low_confidence':
      return 'Độ tin cậy thấp (< 85)';
    default:
      return filter;
  }
}

function getDisplayStatusMeta(status: unknown) {
  return displayStatusMeta[normalizeDisplayStatus(status)];
}

function formatUpdatedAt(value: string | null | undefined): string {
  if (!value) return 'Không rõ';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Không rõ' : date.toLocaleString('vi-VN');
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
          ? `Chèn xuống dòng ${formatLineBreakChip(value)}`
          : `Chèn cú pháp được bảo vệ ${value}`,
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
            ? `Chèn bản dịch thuật ngữ ${match.vietnameseTerm}`
            : `Chèn thuật ngữ ${match.englishTerm} thành ${match.vietnameseTerm}`,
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
    return 'Soát bảng thuật ngữ';
  }
  return 'Tác vụ AI';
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
    throw new Error(`Lỗi máy chủ (${response.status}): nhận phản hồi không phải JSON từ ${context}.`);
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
    throw new Error(`Lỗi máy chủ (${response.status}): nhận phản hồi JSON không hợp lệ từ ${context}.`);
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
    sortOrder,
    setSortOrder,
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
    loadedPage: loadedWorkspacePage,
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
    sort: sortOrder,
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
    // Without a preview the text of the row before stays in the editor until this one has loaded.
    selectedPreview: selectedPreview ?? (focusedExternalItem?.id === selectedId ? focusedExternalItem : null),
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
          throw new Error(payload.error?.message || 'Không tải được bảng thuật ngữ.');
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
            dismissedLintCodes: dismissedLintCodesFor(detail, detail.vietnameseText ?? ''),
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
            dismissedLintCodes: dismissedLintCodesFor(detail, draftText),
          })
        : null,
    [detail, draftText, reviewGlossaryEntries]
  );
  const nextMissingTag = useMemo(
    () => (detail ? getNextMissingTag(detail.sourceText ?? detail.englishText ?? '', draftText) : null),
    [detail, draftText]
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
          dismissedLintCodes: dismissedLintCodesFor(detail, suggestion.suggestedText ?? ''),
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
  const [lintDismissing, setLintDismissing] = useState(false);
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
  const [approvedAuditReason, setApprovedAuditReason] = useState<string | null>(null);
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
  const [pageJumping, setPageJumping] = useState(false);
  // Undo for the last bulk approve, shown only while its own success message is on screen.
  const [bulkApproveUndo, setBulkApproveUndo] = useState<{ entries: BulkApprovalUndoEntry[]; message: string } | null>(null);
  const [undoingBulkApprove, setUndoingBulkApprove] = useState(false);
  const bulkApproveUndoRef = useRef(bulkApproveUndo);
  useEffect(() => {
    bulkApproveUndoRef.current = bulkApproveUndo;
  }, [bulkApproveUndo]);
  const workspaceListRef = useRef<HTMLDivElement | null>(null);
  const virtuosoRef = useRef<VirtuosoHandle | null>(null);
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
          throw new Error(payload.error?.message || 'Không xác định được dòng cần mở trong Không gian dịch.');
        }
        if (cancelled) return;

        setFocusedExternalItem(payload.data.item);
        setSelectedIds([]);
        setAllWorkspaceSelected(false);
        setSelectedId(payload.data.rowId);
        setHighlightedExternalRowId(payload.data.rowId);
        const focusSourceLabel = getWorkspaceFocusSourceLabel(workspaceFocusRequest.focusSource);
        setSuccessMessage(`Đã mở ${payload.data.item.instanceId} từ ${focusSourceLabel}.`);
        skipNextFocusScopeResetRef.current = true;
        router.replace(buildResolvedFocusScopedHref(pathname, searchParamsKey, payload.data.item), { scroll: false });
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return;
        if (!cancelled) {
          setFocusedExternalItem(null);
          setErrorMessage(error instanceof Error ? error.message : 'Không xác định được dòng cần mở trong Không gian dịch.');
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
        label: 'Game gốc',
        description: 'Chuỗi của game gốc và các pack DLC chính thức, lấy từ Từ điển',
        icon: <Gamepad2 className="h-4 w-4" />,
      },
      {
        id: 'mod',
        label: 'Mod tùy chỉnh',
        description: 'Không gian dịch mod theo từng dự án',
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
      throw new Error(getErrorMessageFromPayload(payload, 'Không tải được số chuỗi đã duyệt.'));
    }

    setApprovedCountsByFile(payload.data);
    return payload.data;
  }, []);
  const vanillaPackOptions = useMemo<WorkspacePackMultiSelectOption[]>(
    () =>
      fileOptions.map((option) => ({
        id: option.sourceScopeKey,
        label: formatPackLabel(option.sourceScopeKey),
        description: `${option.sourceScopeKey === 'BASE_GAME' ? 'Chuỗi gốc của game' : option.sourceScopeKey} · ${formatNumber(
          // The counts route omits files with no approved rows, so a loaded map means 0 when absent.
          approvedCountsByFile ? (approvedCountsByFile[option.id] ?? 0) : (option.approvedCount ?? 0)
        )} đã duyệt`,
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
  // Follows the selection only (arrow keys, jump to unapproved, approve and advance): a list refresh must not scroll.
  const scrollSelectedRowIntoView = useEffectEvent((isCurrent: () => boolean) => {
    const index = visibleItems.findIndex((item) => item.id === selectedId);
    if (index < 0) return;
    virtuosoRef.current?.scrollIntoView({
      index,
      // The focus follows the selection when it was on a row, or the next key would act from the old row.
      done: () => {
        // A scroll that ends late must not pull the focus back to a row the selection has left.
        if (!selectedId || !isCurrent() || !document.activeElement?.matches('[data-workspace-row]')) return;
        document
          .querySelector<HTMLElement>(`[data-workspace-row="${CSS.escape(selectedId)}"]`)
          ?.focus({ preventScroll: true });
      },
    });
  });
  useEffect(() => {
    let current = true;
    scrollSelectedRowIntoView(() => current);
    return () => {
      current = false;
    };
  }, [selectedId]);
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
  const detailMutationLocked = detailAiBusy || pageJumping;
  const evaluateOptionsLabel =
    evaluatingSuggestionId === -1
      ? 'Đang xếp hàng…'
      : detailEvaluationBusy
        ? detailQueueLabel ?? 'Đang chấm điểm'
        : 'Chấm điểm phương án';
  const generateAiLabel =
    singleEvaluating
      ? 'Đang bắt đầu…'
      : detailGenerationBusy
        ? detailQueueLabel ?? 'Đang tạo gợi ý…'
        : detailEvaluationBusy
          ? detailQueueLabel ?? 'Chấm điểm đang chờ'
          : detailQueueItem?.taskKind === 'batch_translate' && isQueueItemBusy(detailQueueItem)
            ? detailQueueLabel ?? 'Đang dịch…'
            : 'Tạo gợi ý AI';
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
      ? `Chấm lại: ${approvedWarningQueueProgress.completed}/${approvedWarningQueueProgress.total} xong${
          approvedWarningQueueProgress.running > 0 ? `, ${approvedWarningQueueProgress.running} đang chạy` : ''
        }${approvedWarningQueueProgress.queued > 0 ? `, ${approvedWarningQueueProgress.queued} đang chờ` : ''}${
          approvedWarningQueueProgress.failed > 0 ? `, ${approvedWarningQueueProgress.failed} thất bại` : ''
        }`
      : approvedAudit?.warningCount
        ? 'Chấm lại: chưa xếp hàng'
        : 'Chấm lại: không có việc';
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
    replaceScopeRows.kind === 'selected' ? 'dòng đã chọn' : 'dòng đã tải';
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

  const draftSyncStateRef = useRef<{
    selectedId: string | null;
    sourceKey: string | null;
    dirty: boolean;
  }>({
    selectedId: null,
    sourceKey: null,
    dirty: false,
  });

  // A row gets a new id with its first translation. Everything that points at the row has to follow in the same render,
  // or the page takes the row for gone.
  const renameRow = useCallback((previousId: string, nextId: string) => {
    if (previousId === nextId) return;
    const rename = (id: string) => (id === previousId ? nextId : id);
    setSelectedIds((current) => [...new Set(current.map(rename))]);
    setPendingTextOverrides((current) => {
      if (!(previousId in current)) {
        return current;
      }

      const { [previousId]: override, ...rest } = current;
      return { ...rest, [nextId]: override };
    });
    setFocusedExternalItem((current) => (current?.id === previousId ? { ...current, id: nextId } : current));
    // The same row is open, so a draft typed meanwhile stays.
    if (draftSyncStateRef.current.selectedId === previousId) draftSyncStateRef.current.selectedId = nextId;
    setSelectedId((current) => current && rename(current));
  }, [setSelectedId, setSelectedIds]);

  useEffect(() => {
    detailRef.current = detail as WorkspaceDetail | null;
  }, [detail]);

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

  // A move to the next unapproved row that waits for another page. `from` and `fromState` are what the list showed at
  // the start. Until it ends the draft, the ticks and the open row are locked: the landing would drop a change to them.
  const pageJumpRef = useRef<(PageJump & { from: { page: number }; fromState: typeof listState }) | null>(null);
  const setPageJump = useCallback((jump: typeof pageJumpRef.current) => {
    pageJumpRef.current = jump;
    setPageJumping(jump !== null);
  }, []);
  useEffect(() => {
    setPageJump(null);
  }, [aiScoreFilter, contentFilter, deferredSearchQuery, scopeKey, setPageJump, sortOrder, sourceFilter, statusFilter, workspacePageSize]);

  // After the draft effect above: a rename here changes its ref, and it must not see that with the old selection.
  const rowsWithOpenRowRef = useRef<WorkspaceListItem[]>([]);
  useEffect(() => {
    const openRowInList = items.some((item) => item.id === selectedId);
    if (openRowInList) rowsWithOpenRowRef.current = items;

    const jump = pageJumpRef.current;
    const loadFailed = listState.kind === 'error' || (listState.kind === 'ready' && Boolean(listState.refreshError));
    if (jump && loadFailed && listState !== jump.fromState) {
      setPageJump(null);
    } else if (jump && loadedWorkspacePage && loadedWorkspacePage !== jump.from && loadedWorkspacePage.page === workspacePage) {
      const step = getPageJumpStep(jump, { rows: items, page: workspacePage, totalPages: workspaceTotalPages });
      if ('page' in step) {
        setPageJump({ ...jump, page: step.page, pagesLeft: jump.pagesLeft - 1, from: loadedWorkspacePage, fromState: listState });
        setWorkspacePage(step.page);
        return;
      }
      setPageJump(null);
      if ('open' in step) {
        setSelectedId(step.open);
        return;
      }
      setSuccessMessage(
        step.stop === 'limit'
          ? `Đã xem ${PAGE_JUMP_LIMIT} trang mà chưa gặp dòng chưa duyệt. Bấm lại để tìm tiếp, hoặc lọc theo trạng thái cho nhanh.`
          : getJumpEndMessage(jump)
      );
    }

    if (listState.kind !== 'ready' && listState.kind !== 'empty') {
      return;
    }

    if (items.length === 0) {
      if (listState.kind === 'empty' && selectedId !== focusedExternalItem?.id) {
        setSelectedId(null);
      }
      return;
    }

    if (!selectedId || (!openRowInList && selectedId !== focusedExternalItem?.id)) {
      const nextId = findRowToOpen(items, selectedId, rowsWithOpenRowRef.current);
      const sourceOf = (rows: WorkspaceListItem[], id: string | null) => rows.find((item) => item.id === id)?.sourceId;
      const openSourceId = sourceOf(rowsWithOpenRowRef.current, selectedId);
      if (selectedId && nextId && openSourceId && openSourceId === sourceOf(items, nextId)) {
        // Translated in another tab: the same row, so its unsaved draft stays.
        renameRow(selectedId, nextId);
      } else {
        setSelectedId(nextId);
      }
    }
  }, [
    focusedExternalItem?.id,
    items,
    listState,
    loadedWorkspacePage,
    renameRow,
    selectedId,
    setPageJump,
    setSelectedId,
    setWorkspacePage,
    workspacePage,
    workspaceTotalPages,
  ]);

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
        throw new Error(getErrorMessageFromPayload(payload, 'Không đồng bộ được Không gian dịch từ Từ điển.'));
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
            ? `Đã đồng bộ ${formatNumber(payload.data.syncedCount)} dòng bản tiếng Anh. Không gian dịch hiện có ${formatNumber(payload.data.scopeTotalAfterSync)} bản ghi trong phạm vi.`
            : 'Đồng bộ xong nhưng không có bản ghi nào được đưa vào phạm vi Không gian dịch game gốc hiện tại.'
        );
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? `Đồng bộ Từ điển thất bại: ${error.message}`
          : 'Đồng bộ Từ điển thất bại cho tệp hiện tại của Không gian dịch.'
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
          `AI xử lý xong: ${completed}/${currentToast.total} hoàn tất, ${failed} thất bại.`
        );
      } else {
        setSuccessMessage(`AI xử lý xong: ${currentToast.total}/${currentToast.total} hoàn tất.`);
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

    // Not replaceItem: it updates the list in a transition, after the selection already has the new id.
    setItems((current) => current.map((item) => (item.id === sourceRowId ? { ...item, ...rowPatch } : item)));
    setDetail((current) =>
      current && current.id === sourceRowId
        ? {
            ...current,
            ...rowPatch,
          }
        : current
    );
    renameRow(sourceRowId, targetRowId);
    return targetRowId;
  };

  const applyWorkspaceRowSnapshot = (workspaceRow: WorkspaceDetail | undefined | null) => {
    if (!workspaceRow) return;

    const isSameRow = (row: WorkspaceListItem) =>
      row.id === workspaceRow.id ||
      (workspaceRow.translationId !== null && row.translationId === workspaceRow.translationId) ||
      (workspaceRow.sourceId !== null && row.sourceId === workspaceRow.sourceId);
    setItems((current) => current.map((item) => (isSameRow(item) ? { ...item, ...workspaceRow } : item)));
    setDetail((current) => (current && isSameRow(current) ? { ...current, ...workspaceRow } : current));
    setFocusedExternalItem((current) => (current && isSameRow(current) ? { ...current, ...workspaceRow } : current));
    for (const item of visibleItems) if (isSameRow(item)) renameRow(item.id, workspaceRow.id);
    // The selection may have moved while the request ran; the options on screen belong to the selected row.
    const selectedRow = visibleItems.find((item) => item.id === selectedIdRef.current);
    if (selectedRow && isSameRow(selectedRow)) setSuggestions((workspaceRow.options ?? []).map(normalizeWorkspaceOption));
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
    setSuccessMessage(operation.label === 'bulk_replace' ? 'Đã hoàn tác lần thay thế.' : 'Đã hoàn tác.');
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
    setSuccessMessage(operation.label === 'bulk_replace' ? 'Đã làm lại lần thay thế.' : 'Đã làm lại.');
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
      setPageJump(null);
      setWorkspacePage(safePage);
    },
    [clearSelection, setPageJump, setWorkspacePage, workspaceTotalPages]
  );

  const applyPageJumpValue = useCallback(() => {
    const parsed = Math.floor(Number(pageJumpValue)) || workspacePage;
    const page = Math.min(Math.max(1, parsed), Math.max(1, workspaceTotalPages));
    setPageJumpValue(String(page));
    // Leaving the field without a new page keeps the ticked rows.
    if (page !== workspacePage) goToWorkspacePage(page);
  }, [goToWorkspacePage, pageJumpValue, workspacePage, workspaceTotalPages]);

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
      throw new Error('Các dòng đã chọn đang được xử lý, chưa thể xếp hàng lại.');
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
        throw new Error(getErrorMessageFromPayload(payload, 'Không xếp hàng được tác vụ chấm điểm AI'));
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
        throw new Error(getErrorMessageFromPayload(payload, 'Không tải được kết quả kiểm tra chất lượng dòng đã duyệt'));
      }
      setApprovedAudit(payload.data);
    } catch (error) {
      setApprovedAuditError(error instanceof Error ? error.message : 'Không tải được kết quả kiểm tra chất lượng dòng đã duyệt');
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
      setSuccessMessage('Không có dòng đã duyệt nào có cảnh báo cần chấm điểm.');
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
          ? `Đã xếp hàng chấm điểm chất lượng (chỉ chấm, không duyệt) cho ${formatNumber(result.queuedCount)} dòng đã duyệt có cảnh báo, mỗi dòng một tác vụ. Hãy soát điểm trước khi duyệt lại.`
          : 'Không có dòng đã duyệt có cảnh báo nào được xếp hàng chấm điểm.'
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không xếp hàng được việc chấm điểm các dòng đã duyệt có cảnh báo');
    } finally {
      setApprovedAuditEvaluating(false);
    }
  };

  const queueBatchTranslateJobs = async (translationIds: number[]) => {
    const trackedIds = [...new Set(translationIds)];
    const queueableIds = trackedIds.filter((id) => !processingIdSet.has(`target:${id}`));
    const trackedRowIds = trackedIds.map((id) => `target:${id}`);
    if (queueableIds.length === 0) {
      throw new Error('Các dòng đã chọn đang được xử lý, chưa thể xếp hàng lại.');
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
        throw new Error(getErrorMessageFromPayload(payload, 'Không xếp hàng được tác vụ dịch AI hàng loạt'));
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
      throw new Error('Chọn một bản dịch trước khi tạo gợi ý.');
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
      throw new Error(getErrorMessageFromPayload(payload, 'Không tạo được gợi ý'));
    }

    return payload.data;
  };

  const handleSaveSuggestion = async (): Promise<number | null> => {
    if (!detail || !selectedId || savingSuggestion || detailMutationLocked) return null;

    const suggestedText = draftText;
    if (!/\S/u.test(suggestedText)) {
      setErrorMessage('Nhập bản nháp gợi ý trước khi lưu.');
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
      setSuccessMessage(result.created ? 'Đã lưu gợi ý.' : 'Gợi ý này đã có.');
      // Another row was opened meanwhile: the options, the detail and the editor on screen are not of this row.
      if (selectedIdRef.current !== selectedId) {
        setSaveState('idle');
        return savedSuggestion.translationId;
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
      window.setTimeout(() => {
        setSaveState((current) => (current === 'saved' ? 'idle' : current));
      }, 1000);
      return savedSuggestion.translationId;
    } catch (error) {
      setSaveState('error');
      setErrorMessage(error instanceof Error ? error.message : 'Không lưu được gợi ý');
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
        throw new Error(getErrorMessageFromPayload(payload, 'Không chấm điểm được gợi ý'));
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
      setSuccessMessage(`Điểm chấm AI: ${scorePercent}/100. ${payload.data.reasoning}`);
    } catch (err) {
      console.error(err);
      setErrorMessage(err instanceof Error ? err.message : 'Đã xảy ra lỗi khi chấm điểm');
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
        throw new Error(getErrorMessageFromPayload(payload, 'Không xóa được điểm chấm AI'));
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
            ? 'Đã xóa điểm AI. Chạy Chấm điểm lại để chấm phương án này.'
            : `Đã xóa ${formatNumber(payload.data.clearedCount)} điểm AI đã lưu. Chạy Chấm điểm phương án để chấm lại.`
          : 'Không có điểm AI nào được lưu cho lựa chọn này.'
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không xóa được điểm chấm AI');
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
        setErrorMessage('Lưu một bản nháp tiếng Việt trước khi chấm điểm phương án cho dòng này.');
        return;
      }

      const result = await queueEvaluationJobs([translationId], options);
      if ((result.clearedEvaluationCount ?? 0) > 0) {
        refreshSuggestions();
      }
      setSuccessMessage(
        result.queuedCount > 0
          ? `${options.evaluationMode === 'deep' ? 'Đã xếp hàng chấm điểm sâu (chỉ chấm)' : options.autoApprove ? 'Đã xếp hàng chấm điểm AI + duyệt' : 'Đã xếp hàng chấm điểm AI'} cho ${formatNumber(result.eligibleCount)} bộ phương án. ${result.clearedEvaluationCount ? `Đã xóa ${formatNumber(result.clearedEvaluationCount)} điểm cũ trước.` : ''}`.trim()
          : result.clearedEvaluationCount
            ? `Đã xóa ${formatNumber(result.clearedEvaluationCount)} điểm cũ, nhưng không có tác vụ chấm điểm AI mới nào được xếp hàng.`
            : 'Không có tác vụ chấm điểm AI mới nào được xếp hàng cho dòng này.'
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không xếp hàng được việc chấm điểm AI');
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
          dismissedLintCodes: dismissedLintCodesFor(detail, requestedOption.suggestedText ?? ''),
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
        const rowStillOpen = selectedIdRef.current === selectedId;
        if (rowStillOpen) setSuggestions((current) => [
          materializedOption,
          ...current.filter((suggestion) => getWorkspaceOptionKey(suggestion) !== getWorkspaceOptionKey(materializedOption)),
        ]);
        if (rowStillOpen) setDetail((current) =>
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
        throw new Error(getErrorMessageFromPayload(payload, 'Không duyệt được gợi ý'));
      }

      applyWorkspaceRowSnapshot(payload.data.workspaceRow);
      setSuccessMessage('Đã duyệt gợi ý và lập chỉ mục vào bộ nhớ ngữ nghĩa.');
      return true;
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không duyệt được gợi ý');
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
      title: 'Xóa gợi ý này?',
      description: 'Bản nháp/gợi ý đã chọn sẽ bị xóa vĩnh viễn.',
      confirmLabel: 'Xóa gợi ý',
      tone: 'danger',
    });
  };

  // The server dismisses on the row's saved text, so the controls show only for a text equal to it.
  const handleLintDismissal = async (code: string, dismiss: boolean) => {
    if (!detail?.translationId || lintDismissing) return;
    const url = `/api/workspace/strings/${detail.translationId}/lint-dismissals`;
    setLintDismissing(true);
    setErrorMessage(null);
    try {
      const response = await fetch(url, {
        method: dismiss ? 'POST' : 'DELETE',
        headers: { 'Content-Type': 'application/json', 'x-editor-id': EDITOR_ID },
        // The text the reviewer saw: the server refuses a dismissal when the row has changed since.
        body: JSON.stringify({ code, sourceText: detail.sourceText ?? detail.englishText ?? '', targetText: detail.vietnameseText ?? '' }),
      });
      const payload = await readJsonResponse<{
        success: boolean;
        data?: { lintDismissals: LintDismissals };
        error?: { message?: string };
      }>(response, url);
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(getErrorMessageFromPayload(payload, 'Không lưu được thao tác bỏ qua cảnh báo'));
      }
      const { lintDismissals } = payload.data;
      setDetail((current) => (current && current.translationId === detail.translationId ? { ...current, lintDismissals } : current));
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không lưu được thao tác bỏ qua cảnh báo');
    } finally {
      setLintDismissing(false);
    }
  };

  const lintDismissFor = (targetText: string) =>
    detail?.translationId && detail.lintDismissals && !detailMutationLocked && targetText === detail.vietnameseText
      ? {
          disabled: lintDismissing,
          dismiss: (code: string) => void handleLintDismissal(code, true),
          restore: (code: string) => void handleLintDismissal(code, false),
        }
      : undefined;

  const handleUnapprove = async () => {
    if (!detail || !selectedId || unapproving || detailMutationLocked || normalizeDisplayStatus(detail.displayStatus) !== 'approved') return;
    if (!detail.translationId) {
      setErrorMessage('Dòng này chưa có bản dịch để bỏ duyệt.');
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
        throw new Error(getErrorMessageFromPayload(payload, 'Không bỏ duyệt được bản dịch'));
      }

      const updatedData = payload.data;
      if (updatedData.workspaceRow) {
        applyWorkspaceRowSnapshot(updatedData.workspaceRow);
      } else {
        applySingleStatusChange(selectedId, 'needs_review', updatedData.version, updatedData.updatedAt, 'unapprove');
      }
      setSuccessMessage(`Đã chuyển ${detail.stringKey || detail.instanceId} về Cần soát.`);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không bỏ duyệt được bản dịch');
    } finally {
      setUnapproving(false);
    }
  };

  const handleDelete = async () => {
    if (!detail || !selectedId || deleting || detailMutationLocked || processingIdSet.has(selectedId)) return;
    if (!detail.translationId) {
      setErrorMessage('Dòng này chỉ có trong bảng bản tiếng Anh; không có bản dịch tiếng Việt để xóa.');
      return;
    }

    setConfirmDialog({
      action: 'delete-translation',
      rowId: selectedId,
      translationId: detail.translationId,
      title: 'Xóa chuỗi này?',
      description: `${detail.stringKey || detail.instanceId} và lịch sử phiên bản của nó sẽ bị xóa vĩnh viễn.`,
      confirmLabel: 'Xóa chuỗi',
      tone: 'danger',
    });
  };

  const handleInteraction = useCallback((
    event: React.MouseEvent<HTMLElement>,
    id: string,
    index: number,
    isCheckboxClick = false
  ) => {
    if (pageJumpRef.current) return;
    if (isCheckboxClick) {
      setAllWorkspaceSelected(false);
    }
    selectionHandleInteraction(event, id, index, isCheckboxClick);
  }, [selectionHandleInteraction]);

  const handleCheckboxInteraction = useCallback((id: string, index: number) => {
    if (pageJumpRef.current) return;
    setAllWorkspaceSelected(false);
    selectionHandleCheckboxInteraction(id, index);
  }, [selectionHandleCheckboxInteraction]);

  const toggleSelectAllVisible = useCallback(() => {
    if (pageJumpRef.current) return;
    setAllWorkspaceSelected(false);

    if (allVisibleSelected) {
      const selectableSet = new Set(selectableVisibleItemIds);
      setSelectedIds((current) => current.filter((id) => !selectableSet.has(id)));
      return;
    }

    setSelectedIds((current) => [...new Set([...current, ...selectableVisibleItemIds])]);
  }, [allVisibleSelected, selectableVisibleItemIds, setSelectedIds]);

  const selectAllAcrossWorkspace = () => {
    if (pageJumpRef.current) return;
    if (totalItems <= 0) {
      return;
    }

    setAllWorkspaceSelected(true);
    setSelectedIds(selectableVisibleItemIds);
    setSuccessMessage(`Đã chọn tất cả ${formatNumber(totalItems)} chuỗi trong phạm vi Không gian dịch hiện tại.`);
  };

  const openFindReplaceModal = useCallback(() => {
    if (listLoadingRef.current) {
      return;
    }
    setErrorMessage(null);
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
    setSuccessMessage('Đã xóa các thay thế cục bộ và tải lại các dòng của Không gian dịch.');
  }, [refreshWorkspaceData]);

  const handleReplaceAll = () => {
    const needle = replaceFindWhat;
    if (!needle) {
      setErrorMessage('Nhập nội dung vào ô "Tìm gì" trước khi thay thế.');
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
          ? 'Chỉ tìm thấy kết quả nằm trong cú pháp được bảo vệ. Chỉ bật "Gồm cả cú pháp được bảo vệ" khi bạn thật sự cần sửa placeholder, thẻ, URL hoặc ký tự §.'
          : `Không tìm thấy kết quả nào trong ${replaceScopeLabel}.`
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
        `Đã thay ${replacePreview.matches} kết quả trong ${changes.length} ${replaceScopeLabel}.` +
          (skippedProtectedMatches > 0 ? ` Bỏ qua ${skippedProtectedMatches} kết quả trong cú pháp được bảo vệ.` : '')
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
        title: 'Xếp hàng chấm điểm AI hàng loạt?',
        description: `Toàn bộ ${formatNumber(totalItems)} dòng khớp bộ lọc hiện tại của Không gian dịch sẽ được chấm điểm ở nền, chia thành khoảng ${formatNumber(estimatedChunks)} lô xử lý. Worker sẽ bỏ qua các dòng AI đang chạy, đang chờ hoặc bị hoãn.`,
        confirmLabel: 'Xếp hàng chấm điểm hàng loạt',
        tone: 'warning',
      });
      return;
    }

    if (selectedIds.length === 0 || bulkEvaluating) return;
    if (selectedEvaluableIds.length === 0) {
      setErrorMessage('Chọn ít nhất một dòng chưa duyệt và không đang xử lý để chấm điểm AI.');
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
          ? `Đã xếp hàng ${formatNumber(result.queuedCount)} tác vụ chấm điểm AI trên ${formatNumber(result.eligibleCount)} lựa chọn hợp lệ. ${result.clearedEvaluationCount ? `Đã xóa ${formatNumber(result.clearedEvaluationCount)} điểm cũ trước.` : ''}`.trim()
          : result.clearedEvaluationCount
            ? `Đã xóa ${formatNumber(result.clearedEvaluationCount)} điểm cũ, nhưng không có tác vụ chấm điểm AI mới nào được xếp hàng.`
            : 'Không có tác vụ chấm điểm AI mới nào được xếp hàng cho các dòng đã chọn.'
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không xếp hàng được tác vụ chấm điểm AI');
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
        title: 'Xếp hàng chấm điểm + duyệt hàng loạt?',
        description: `Toàn bộ ${formatNumber(totalItems)} dòng khớp bộ lọc hiện tại của Không gian dịch, kể cả dòng đã duyệt, sẽ được chấm điểm lại, rồi chỉ duyệt các phương án vượt qua ngưỡng chất lượng hiện tại. Việc này chạy ở nền, chia thành khoảng ${formatNumber(estimatedChunks)} lô xử lý.`,
        confirmLabel: 'Xếp hàng chấm điểm + duyệt',
        tone: 'warning',
      });
      return;
    }

    if (selectedIds.length === 0 || bulkEvaluateApproving) return;
    if (selectedReevaluationApprovalIds.length === 0) {
      setErrorMessage('Chọn ít nhất một dòng không đang xử lý để chấm điểm AI + duyệt.');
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
          ? `Đã xếp hàng ${formatNumber(result.queuedCount)} tác vụ chấm điểm AI + duyệt trên ${formatNumber(result.eligibleCount)} lựa chọn hợp lệ. ${result.clearedEvaluationCount ? `Đã xóa ${formatNumber(result.clearedEvaluationCount)} điểm cũ trước.` : ''}`.trim()
          : result.clearedEvaluationCount
            ? `Đã xóa ${formatNumber(result.clearedEvaluationCount)} điểm cũ, nhưng không có tác vụ chấm điểm AI + duyệt mới nào được xếp hàng.`
            : 'Không có tác vụ chấm điểm AI + duyệt mới nào được xếp hàng cho các dòng đã chọn.'
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không xếp hàng được tác vụ chấm điểm AI + duyệt');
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
      throw new Error(getErrorMessageFromPayload(payload, 'Không xếp hàng được việc chấm điểm AI hàng loạt'));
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
      throw new Error(getErrorMessageFromPayload(payload, 'Không xếp hàng được việc dịch AI hàng loạt'));
    }
    return payload.data;
  };

  const handleBatchAiTranslate = async () => {
    if (allWorkspaceSelected) {
      const estimatedChunks = Math.max(1, Math.ceil(totalItems / 20));
      setConfirmDialog({
        action: 'bulk-ai',
        operation: 'batch_translate',
        title: 'Xếp hàng dịch AI hàng loạt?',
        description: `Toàn bộ ${formatNumber(totalItems)} dòng khớp bộ lọc hiện tại của Không gian dịch sẽ được dịch ở nền, chia thành khoảng ${formatNumber(estimatedChunks)} lô xử lý. Worker sẽ bỏ qua các dòng AI đang chạy, đang chờ hoặc bị hoãn.`,
        confirmLabel: 'Xếp hàng dịch AI hàng loạt',
        tone: 'warning',
      });
      return;
    }

    if (selectedIds.length === 0 || bulkBatchTranslating) return;
    if (selectedBatchTranslatableIds.length === 0) {
      setErrorMessage('Các dòng đã chọn đang được xử lý, chưa thể xếp hàng lại.');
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
          ? `Đã xếp hàng ${formatNumber(result.acceptedCount)} dòng để dịch AI hàng loạt, chia thành ${formatNumber(result.chunkCount)} lô xử lý.`
          : 'Không có tác vụ dịch AI hàng loạt mới nào được xếp hàng cho các dòng đã chọn.'
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không xếp hàng được tác vụ dịch AI hàng loạt');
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
        throw new Error(getErrorMessageFromPayload(payload, 'Không tạo được gợi ý AI'));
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

      const rowStillOpen = selectedIdRef.current === originalSelectedId;
      if (rowStillOpen) setSuggestions((current) => [
        queuedSuggestion,
        ...current.filter((suggestion) => suggestion.optionKey !== queuedSuggestion.optionKey),
      ]);
      if (rowStillOpen) setDetail((current) =>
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
          ? `Đã bắt đầu tạo gợi ý AI cho ${detail.stringKey || detail.instanceId}.`
          : 'Gợi ý AI này đang được tạo hoặc đã có.'
      );
    } catch (error) {
      clearProcessing([originalSelectedId]);
      setErrorMessage(error instanceof Error ? error.message : 'Không tạo được gợi ý AI');
    } finally {
      setSingleEvaluating(false);
    }
  };

  const handleBulkApprove = async () => {
    if (allWorkspaceSelected) {
      setErrorMessage('Chọn tất cả trên toàn Không gian dịch hiện chỉ hỗ trợ xóa hàng loạt.');
      return;
    }

    if (selectedIds.length === 0 || bulkApproving) return;
    if (selectedApprovableIds.length === 0) {
      setErrorMessage('Chọn ít nhất một dòng chưa duyệt và không đang xử lý để tự động duyệt.');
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
        throw new Error(getErrorMessageFromPayload(payload, 'Không duyệt hàng loạt được các bản dịch'));
      }

      clearSelection();
      refreshWorkspaceData({ list: true, detail: true, suggestions: true });
      const message =
        payload.data.skippedCount > 0
          ? `Đã duyệt ${formatNumber(payload.data.approvedCount)} dòng; bỏ qua ${formatNumber(payload.data.skippedCount)} dòng.`
          : `Đã duyệt ${formatNumber(payload.data.approvedCount)} dòng.`;
      setSuccessMessage(message);
      const undoEntries = toBulkApprovalUndoEntries(payload.data);
      setBulkApproveUndo(undoEntries.length > 0 ? { entries: undoEntries, message } : null);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không duyệt hàng loạt được các bản dịch');
    } finally {
      setBulkApproving(false);
    }
  };

  const handleBulkApproveBest = async () => {
    if (allWorkspaceSelected) {
      setErrorMessage('Chọn tất cả trên toàn Không gian dịch hiện chỉ hỗ trợ xếp hàng tác vụ AI và xóa hàng loạt.');
      return;
    }

    if (selectedIds.length === 0 || bulkApprovingBest) return;
    if (selectedApprovableIds.length === 0) {
      setErrorMessage('Chọn ít nhất một dòng chưa duyệt, không đang xử lý và có phương án đã chấm điểm.');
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
        throw new Error(getErrorMessageFromPayload(payload, 'Không duyệt hàng loạt được phương án tốt nhất'));
      }

      clearSelection();
      refreshWorkspaceData({ list: true, detail: true, suggestions: true });
      setSuccessMessage(
        payload.data.skippedCount > 0
          ? `Đã duyệt ${formatNumber(payload.data.approvedCount)} phương án tốt nhất. Bỏ qua ${formatNumber(payload.data.skippedCount)}.`
          : `Đã duyệt thành công ${formatNumber(payload.data.approvedCount)} phương án tốt nhất.`
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không duyệt hàng loạt được phương án tốt nhất');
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
          ? `Đã hoàn tác ${formatNumber(payload.data.revertedCount)} dòng về trạng thái trước khi duyệt; ${formatNumber(payload.data.skippedCount)} dòng đã bị sửa sau đó nên giữ nguyên.`
          : `Đã hoàn tác ${formatNumber(payload.data.revertedCount)} dòng về trạng thái trước khi duyệt.`
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không hoàn tác được lần duyệt hàng loạt.');
    } finally {
      setUndoingBulkApprove(false);
    }
  };

  const handleBulkUnapprove = async () => {
    if (allWorkspaceSelected) {
      setErrorMessage('Chọn tất cả trên toàn Không gian dịch hiện chỉ hỗ trợ xóa hàng loạt.');
      return;
    }

    if (selectedIds.length === 0 || bulkUnapproving) return;
    if (selectedUnapprovableIds.length === 0) {
      setErrorMessage('Chọn ít nhất một dòng đã duyệt và không đang xử lý để bỏ duyệt.');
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
        throw new Error(getErrorMessageFromPayload(payload, 'Không bỏ duyệt hàng loạt được các bản dịch'));
      }

      clearSelection();
      refreshWorkspaceData({ list: true, detail: true, suggestions: true });
      setSuccessMessage(
        payload.data.skippedCount > 0
          ? `Đã chuyển ${formatNumber(payload.data.unapprovedCount)} chuỗi về Cần soát. Bỏ qua ${formatNumber(payload.data.skippedCount)}.`
          : `Đã chuyển ${formatNumber(payload.data.unapprovedCount)} chuỗi về Cần soát.`
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không bỏ duyệt hàng loạt được các bản dịch');
    } finally {
      setBulkUnapproving(false);
    }
  };

  const handleCancelRemaining = async () => {
    if (cancellingQueue) return;

    if (queueSnapshot.queuedCount <= 0) {
      setSuccessMessage(
        queueSnapshot.processingCount > 0
          ? `${queueSnapshot.processingCount} tác vụ AI đang chạy. Chỉ dừng được tác vụ đang chờ.`
          : 'Không có tác vụ AI nào đang chờ.'
      );
      resumeQueuePolling();
      return;
    }

    setConfirmDialog({
      action: 'cancel-remaining',
      title: 'Dừng các tác vụ AI đang chờ?',
      description: 'Chỉ gỡ các tác vụ AI đang chờ hoặc bị hoãn. Tác vụ đang chạy vẫn giữ nguyên.',
      confirmLabel: 'Dừng tác vụ đang chờ',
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
      setErrorMessage('Các dòng đã chọn đang được xử lý, hiện chưa thể xóa.');
      return;
    }

    setConfirmDialog({
      action: 'bulk-delete',
      deleteEntireScope,
      deletableIds,
      title: deleteEntireScope ? 'Xóa tất cả chuỗi trong phạm vi?' : 'Xóa các chuỗi đã chọn?',
      description: deleteEntireScope
        ? `${formatNumber(totalItems)} chuỗi trong phạm vi Không gian dịch hiện tại và lịch sử phiên bản của chúng sẽ bị xóa vĩnh viễn, trừ các chuỗi đã duyệt hoặc đã sửa tay (được giữ lại).`
        : `${deletableIds.length} chuỗi đã chọn và lịch sử phiên bản của chúng sẽ bị xóa vĩnh viễn. Nếu trong số đó có chuỗi đã duyệt hoặc đã sửa tay, lệnh xóa bị từ chối và không chuỗi nào bị xóa; hãy bỏ chọn chuỗi đó, hoặc bỏ duyệt hay đổi trạng thái của nó trước.`,
      confirmLabel: deleteEntireScope ? 'Xóa tất cả trong phạm vi' : 'Xóa các chuỗi đã chọn',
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
          ? `Đã thêm gợi ý từ bộ nhớ dịch (${sourceLabel}).`
          : `Gợi ý từ bộ nhớ dịch (${sourceLabel}) đã có.`
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không thêm được gợi ý từ bộ nhớ dịch');
    }
  };

  // One click: add the memory text as a TM suggestion, then approve it through the normal approve flow.
  const handleApproveExactMemoryMatch = async (text: string, sourceLabel: string, matchKey: string) => {
    if (!detail || detailMutationLocked || approvingSuggestionId !== null || approvingExactMatchRef.current) return;
    if (!selectedId || suggestionsLoadedFor !== selectedId) {
      setErrorMessage('Phương án tiếng Việt của dòng này vẫn đang tải. Hãy thử lại khi chúng hiện ra.');
      return;
    }

    // Evaluation blockers live on the loaded options (deduplicated by text), so match by text before creating.
    const blockedMessage =
      'Bản dịch này đã có lỗi chặn khi chấm điểm hoặc không kiểm tra được. Hãy soát lại trong Phương án tiếng Việt trước khi duyệt.';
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
        setSuccessMessage(`Đã duyệt kết quả khớp chính xác từ bộ nhớ dịch (${sourceLabel}).`);
      } else {
        refreshSuggestions();
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không duyệt được kết quả khớp từ bộ nhớ dịch');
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
        throw new Error(getErrorMessageFromPayload(payload, 'Không xóa được bản ghi bộ nhớ vector.'));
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
      setSuccessMessage('Đã xóa bản ghi bộ nhớ vector.');
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không xóa được bản ghi bộ nhớ vector.');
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
          throw new Error(getErrorMessageFromPayload(payload, 'Không xóa được gợi ý'));
        }

        if (payload.data.workspaceRow) {
          applyWorkspaceRowSnapshot(payload.data.workspaceRow);
        } else {
          setSuggestions((current) => current.filter((suggestion) => suggestion.id !== payload.data!.deletedId));
        }
        setEditingSuggestionId((current) => (current === payload.data!.deletedId ? null : current));
        setSuccessMessage('Đã xóa gợi ý.');
        setConfirmDialog(null);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Không xóa được gợi ý');
      } finally {
        setDeletingSuggestionId(null);
      }
      return;
    }

    if (confirmDialog.action === 'delete-translation') {
      if (!confirmDialog.translationId) {
        setErrorMessage('Dòng này chưa có bản dịch để xóa.');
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
          throw new Error(getErrorMessageFromPayload(payload, 'Không xóa được bản dịch'));
        }

        const deletedRowId = `target:${payload.data.id}`;
        if (payload.data.replacement) {
          const replacement = payload.data.replacement;
          setItems((current) =>
            current.map((item) => (item.id === deletedRowId ? { ...item, ...replacement } : item))
          );
          setSelectedIds((current) => current.map((id) => (id === deletedRowId ? replacement.id : id)));
          setFocusedExternalItem((current) => (current?.id === deletedRowId ? { ...current, ...replacement } : current));
          setSelectedId(replacement.id);
          setDetail(replacement);
          setSuggestions([]);
        } else {
          removeItemAndAdvance(deletedRowId);
          setSelectedIds((current) => current.filter((id) => id !== deletedRowId));
        }
        setSuccessMessage('Đã xóa chuỗi.');
        setConfirmDialog(null);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Không xóa được bản dịch');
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
          throw new Error(getErrorMessageFromPayload(payload, 'Không hủy được các tác vụ đang chờ'));
        }

        const cancelledQueuedCount = payload.data.cancelledQueuedCount ?? payload.data.cancelledCount;
        const activeUntouchedCount = payload.data.activeUntouchedCount ?? 0;
        const failedSuggestionCount = payload.data.failedSuggestionCount ?? 0;
        const resultParts = [
          cancelledQueuedCount > 0 ? `${cancelledQueuedCount} tác vụ đang chờ` : null,
          failedSuggestionCount > 0 ? `${failedSuggestionCount} gợi ý AI tạm` : null,
        ].filter((part): part is string => Boolean(part));

        const activeMessage =
          activeUntouchedCount > 0
            ? ` ${activeUntouchedCount} tác vụ đang chạy vẫn được giữ nguyên.`
            : '';
        setSuccessMessage(
          resultParts.length > 0
            ? `Đã dừng ${resultParts.join(', ')}.${activeMessage}`
            : `Không có tác vụ AI nào đang chờ.${activeMessage}`
        );
        resumeQueuePolling();
        refreshSuggestions();
        refreshDetail();
        setConfirmDialog(null);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Không hủy được các tác vụ đang chờ');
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
              ? `Đã xếp hàng dịch AI hàng loạt cho ${formatNumber(totalItems)} dòng khớp bộ lọc. Theo dõi tác vụ ${result.bulkJobId} trong Tác vụ AI.`
              : 'Đã xếp hàng dịch AI hàng loạt. Mở Tác vụ AI để theo dõi tiến độ.'
          );
        } else {
          const result = await queueEvaluationFilterScope({
            autoApprove: operation === 'evaluate_approve',
            forceApprove: operation === 'evaluate_approve',
          });
          clearSelection();
          setSuccessMessage(
            result.bulkJobId
              ? `Đã xếp hàng ${operation === 'evaluate_approve' ? 'chấm điểm + duyệt' : 'chấm điểm AI'} hàng loạt cho ${formatNumber(totalItems)} dòng khớp bộ lọc. Theo dõi tác vụ ${result.bulkJobId} trong Tác vụ AI.`
              : `Đã xếp hàng ${operation === 'evaluate_approve' ? 'chấm điểm + duyệt' : 'chấm điểm AI'} hàng loạt. Mở Tác vụ AI để theo dõi tiến độ.`
          );
        }
        resumeQueuePolling();
        setConfirmDialog(null);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Không xếp hàng được tác vụ AI hàng loạt');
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
          throw new Error(getErrorMessageFromPayload(payload, 'Không xóa hàng loạt được các bản dịch'));
        }

        if (confirmDialog.deleteEntireScope) {
          clearSelection();
          clearEditorState();
          setItems([]);
          setPendingTextOverrides({});
          setHistoryStack([]);
          setFutureStack([]);
          refreshWorkspaceData({ list: true, detail: true, suggestions: true });
          const skippedProtected = payload.data.skippedProtected ?? 0;
          setSuccessMessage(
            `Đã xóa ${formatNumber(payload.data.deletedCount)} chuỗi trên toàn bộ phạm vi Không gian dịch.` +
              (skippedProtected > 0
                ? ` Giữ lại ${skippedProtected} chuỗi đã duyệt hoặc đã sửa tay (không xóa hàng loạt được).`
                : '')
          );
        } else {
          applyBulkRemoval((payload.data.deletedIds ?? []).map((id) => `target:${id}`));
          setSuccessMessage(`Đã xóa ${formatNumber(payload.data.deletedCount)} chuỗi đã chọn.`);
        }

        setConfirmDialog(null);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Không xóa hàng loạt được các bản dịch');
      } finally {
        setBulkDeleting(false);
      }
    }
  };

  const handleApproveSuggestionRef = useRef(handleApproveSuggestion);
  const handleBulkApproveRef = useRef(handleBulkApprove);
  handleApproveSuggestionRef.current = handleApproveSuggestion;
  handleBulkApproveRef.current = handleBulkApprove;

  const draftBlocksMove = () => {
    const unsaved = draftSyncStateRef.current.dirty && draftText !== initialDraftTextRef.current;
    if (unsaved) setErrorMessage('Bản nháp của dòng này chưa lưu. Hãy bấm Lưu hoặc Đặt lại rồi chuyển dòng.');
    return unsaved;
  };
  const draftBlocksMoveRef = useRef(draftBlocksMove);
  draftBlocksMoveRef.current = draftBlocksMove;

  /** Opens a row of the audit above the list, whatever the filters show. A row of another project opens in a new tab. */
  const auditRowRequestRef = useRef(0);
  const openAuditRow = async (translationId: number) => {
    if (draftBlocksMove()) return;
    const request = ++auditRowRequestRef.current;
    const openId = selectedIdRef.current;
    // Another click, another open row, a page jump or a draft typed while this row was loading wins.
    const overtaken = () => request !== auditRowRequestRef.current || openId !== selectedIdRef.current || pageJumpRef.current !== null;
    try {
      const url = `/api/workspace/focus?focusTranslationId=${translationId}`;
      const response = await fetch(url, { cache: 'no-store' });
      const payload = await readJsonResponse<WorkspaceFocusResponse>(response, url);
      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(getErrorMessageFromPayload(payload, 'Không mở được dòng này.'));
      }
      if (overtaken()) return;

      const { item, rowId } = payload.data;
      if (item.projectId !== selectedProjectId) {
        const opened = window.open(buildWorkspaceFocusHref({ translationId, projectId: item.projectId, fileId: item.fileId }), '_blank');
        if (opened) setSuccessMessage('Dòng này thuộc dự án khác nên đã mở ở tab mới.');
        else setErrorMessage('Dòng này thuộc dự án khác. Hãy cho phép trang mở tab mới rồi bấm lại.');
        return;
      }
      if (draftBlocksMoveRef.current()) return;
      setErrorMessage(null);
      setFocusedExternalItem(item);
      setSelectedId(rowId);
      setHighlightedExternalRowId(rowId);
    } catch (error) {
      if (!overtaken()) setErrorMessage(error instanceof Error ? error.message : 'Không mở được dòng này.');
    }
  };
  const openAuditRowRef = useRef(openAuditRow);
  openAuditRowRef.current = openAuditRow;
  // The same function on every render, so typing a draft does not render the list again.
  const handleOpenAuditRow = useCallback((translationId: number) => void openAuditRowRef.current(translationId), []);

  /** Goes on to the pages after (or before) this one when it holds no row to move to. */
  const startPageJump = (direction: 1 | -1, unapprovedOnly: boolean) => {
    if (pageJumpRef.current || !loadedWorkspacePage) return;
    // After a failed load the rows are still those of the page before it.
    const { page: shownPage } = loadedWorkspacePage;
    // Under a filter the rows saved or approved here leave this page at the next load and rows of the next page slide
    // into their place, so this page is loaded again first.
    const page = direction === 1 && hasActiveWorkspaceFilter ? shownPage : shownPage + direction;
    const jump = {
      direction,
      unapprovedOnly,
      page,
      pagesLeft: PAGE_JUMP_LIMIT,
      seen: new Set(itemsRef.current.map(pageJumpRowKey)),
      from: loadedWorkspacePage,
      fromState: listState,
    };
    if (page < 1 || page > workspaceTotalPages || (unapprovedOnly && statusFilter === 'approved')) {
      setSuccessMessage(getJumpEndMessage(jump));
      return;
    }
    if (selectedIds.length > 0 || allWorkspaceSelected) {
      setErrorMessage('Dòng tiếp theo nằm ở trang khác. Hãy bỏ chọn các dòng đang tích rồi chuyển, vì sang trang sẽ mất các dấu tích.');
      return;
    }
    setPageJump(jump);
    setErrorMessage(null);
    if (page === workspacePage) refreshList();
    else setWorkspacePage(page);
  };
  const startPageJumpRef = useRef(startPageJump);
  startPageJumpRef.current = startPageJump;

  const selectNextWorkspaceRow = useCallback(() => {
    const currentSelectedId = selectedIdRef.current;
    const safeItems = itemsRef.current;
    if (!currentSelectedId || safeItems.length === 0) return;
    const currentIndex = safeItems.findIndex((item) => item.id === currentSelectedId);
    if (currentIndex >= 0 && currentIndex < safeItems.length - 1) {
      setSelectedId(safeItems[currentIndex + 1].id);
    } else if (currentIndex >= 0) {
      startPageJumpRef.current(1, false);
    }
  }, [setSelectedId]);

  const handleApproveRecommendedAndAdvance = useCallback(async () => {
    // Options from the previous row stay in state until the new row's fetch succeeds.
    if (suggestionsLoadedFor !== selectedId) return;
    const safeSuggestions = suggestionsRef.current;
    const recommended = safeSuggestions.find(isSafeRecommendedWorkspaceOption);
    if (!recommended) {
      setErrorMessage('Chưa có phương án đề xuất/tốt nhất an toàn cho Ctrl+Enter. Hãy chạy Chấm điểm hoặc xử lý các cảnh báo chặn trước.');
      return;
    }

    const approved = await handleApproveSuggestionRef.current(recommended, { advance: true });
    if (approved) {
      selectNextWorkspaceRow();
    }
  }, [selectNextWorkspaceRow, selectedId, suggestionsLoadedFor]);

  const handleApproveRecommendedAndAdvanceRef = useRef(handleApproveRecommendedAndAdvance);
  handleApproveRecommendedAndAdvanceRef.current = handleApproveRecommendedAndAdvance;

  const handleCopyInstanceId = useCallback(async (instanceId: string) => {
    try {
      await navigator.clipboard.writeText(instanceId);
      setSuccessMessage(`Đã sao chép ${instanceId} vào bộ nhớ tạm.`);
    } catch {
      setErrorMessage('Không sao chép được Instance ID.');
    }
  }, []);

  const handleCopySourceText = useCallback(async (englishText: string) => {
    try {
      await navigator.clipboard.writeText(englishText);
      setSuccessMessage('Đã sao chép bản tiếng Anh vào bộ nhớ tạm.');
    } catch {
      setErrorMessage('Không sao chép được bản tiếng Anh.');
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
      setErrorMessage('Không thể đồng bộ vì chưa chọn tệp nào trong Không gian dịch.');
      return;
    }

    setLastWorkspaceSyncSummary(null);
    void runVanillaWorkspaceSync({ manual: true });
  }, [refreshList, runVanillaWorkspaceSync, selectedFileId, workspaceKind]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // The dialogs are modal <dialog> elements; their keys must not reach the list behind them. The panels open their
      // own, so the state of this page alone does not tell.
      if (confirmDialog !== null || warningApproval !== null || document.querySelector('dialog[open]')) return;
      // Escape closes an open menu first; the ticked rows stay. The filter menus mark the key as handled.
      if (event.key === 'Escape' && (event.defaultPrevented || document.querySelector(':popover-open'))) return;
      const isMod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      const target = event.target as HTMLElement | null;
      const isEditableTarget =
        !!target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      const inDraftTextarea = target === draftTextareaRef.current;

      // Focus stays on a checkbox after a tick; Escape there unticks as well.
      const isCheckbox = target instanceof HTMLInputElement && target.type === 'checkbox';
      if (key === 'escape' && (!isEditableTarget || isCheckbox)) {
        if (selectedIds.length > 0) {
          // The open row stays open, so an unsaved draft in it stays too.
          event.preventDefault();
          setAllWorkspaceSelected(false);
          setSelectedIds([]);
          return;
        }
      }

      const goToRow = (nextItem: WorkspaceListItem) => {
        event.preventDefault();
        if (pageJumpRef.current) return;
        if (!draftBlocksMoveRef.current()) setSelectedId(nextItem.id);
      };
      const rowKeyAction = getWorkspaceRowKeyAction(event, {
        modalOpen: replaceModalOpen,
        focus: getWorkspaceKeyFocus(target),
      });
      if (rowKeyAction === 'next-row' || rowKeyAction === 'previous-row') {
        const safeItems = itemsRef.current;
        const currentIndex = selectedId === null ? -1 : safeItems.findIndex((item) => item.id === selectedId);
        const nextItem = safeItems[currentIndex + (rowKeyAction === 'next-row' ? 1 : -1)];
        if (nextItem) goToRow(nextItem);
        return;
      }

      if (rowKeyAction === 'approve') {
        if (selectedIds.length > 0) {
          event.preventDefault();
          void handleBulkApproveRef.current();
          return;
        } else if (selectedId) {
          // No bulk selection, just one item selected
          event.preventDefault();
          // Options from the previous row stay in state until the new row's fetch succeeds.
          if (suggestionsLoadedFor !== selectedId) return;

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
        modalOpen: replaceModalOpen,
        inOtherEditable: isEditableTarget && !inDraftTextarea && !isCheckbox,
      });
      if (shortcut) {
        event.preventDefault();
        if (shortcut.type === 'jump-unapproved') {
          if (pageJumpRef.current) return;
          const safeItems = itemsRef.current;
          const currentIndex = selectedId === null ? -1 : safeItems.findIndex((item) => item.id === selectedId);
          const nextIndex = findNextUnapprovedIndex(safeItems, currentIndex, shortcut.direction);
          if (nextIndex !== null) goToRow(safeItems[nextIndex]);
          else if (!draftBlocksMoveRef.current()) startPageJumpRef.current(shortcut.direction, true);
        } else if (!selectedId) {
          return;
        } else if (shortcut.type === 'copy-source') {
          handleCopySourceToDraft();
        } else if (shortcut.type === 'insert-missing-tag') {
          if (nextMissingTag && !savingSuggestion) insertIntoDraft(nextMissingTag);
        } else if (!suggestionsLoading && suggestionsLoadedFor === selectedId) {
          const suggestion = displaySuggestions[shortcut.index];
          if (suggestion) handleEditSuggestion(suggestion);
        }
        return;
      }

      if (!isMod) {
        return;
      }

      if (key === 'enter') {
        if (replaceModalOpen) return;
        event.preventDefault();
        void handleApproveRecommendedAndAdvanceRef.current();
        return;
      }

      if (key === 'h' || key === 'f') {
        event.preventDefault();
        openFindReplaceModal();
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
    confirmDialog,
    displaySuggestions,
    draftText,
    handleCopySourceToDraft,
    handleDraftRedo,
    handleDraftUndo,
    handleEditSuggestion,
    handleRedo,
    handleUndo,
    insertIntoDraft,
    nextMissingTag,
    openFindReplaceModal,
    replaceModalOpen,
    savingSuggestion,
    selectedId,
    selectedIds.length,
    setSelectedId,
    setSelectedIds,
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
      projectOptions.find((option) => option.id === selectedProjectId)?.name ?? selectedProjectId ?? 'Không rõ';
    const fileTitle =
      fileOptions.find((option) => option.id === selectedFileId)?.title ?? selectedFileId ?? 'Không rõ';
    const scopedSyncSummary =
      lastWorkspaceSyncSummary && lastWorkspaceSyncSummary.scopeKey === scopeKey
        ? lastWorkspaceSyncSummary.data
        : null;
    const sourceRows = scopedSyncSummary?.syncedCount ?? scopeTotal;
    const projectedRows = scopedSyncSummary?.scopeTotalAfterSync ?? scopeTotal;

    const headline =
      isVanillaWithNoSelectedPacks
        ? 'Chưa chọn pack nào. Dùng Chọn tất cả hoặc chọn ít nhất một pack để truy vấn các dòng bản tiếng Anh trong Từ điển.'
        : workspaceScreenState === 'empty_filtered'
        ? 'Phạm vi Không gian dịch này có dòng, nhưng bộ lọc hoặc từ khóa tìm kiếm hiện tại đang ẩn chúng.'
        : workspaceScreenState === 'empty_unsynced'
          ? sourceRows === 0
            ? 'Pack đã chọn chưa có dòng bản tiếng Anh nào trong Từ điển. Hãy tải lên CSV Từ điển trước.'
            : projectedRows === 0
              ? 'Đã tìm thấy chuỗi bản tiếng Anh, nhưng không có bản dịch nào khớp bộ lọc đã chọn.'
              : null
          : 'Phạm vi Không gian dịch đã chọn chưa có dòng bản tiếng Anh nào trong Từ điển.';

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
            search={deferredSearchQuery}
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
      deferredSearchQuery,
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
        setErrorMessage('Chưa có pack nào có bản dịch đã duyệt.');
        return;
      }
      changePackSelection(keys);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không tải được số chuỗi đã duyệt.');
    } finally {
      setSelectingApprovedPacks(false);
    }
  };
  // Several selected packs export together as one .package (STBL stays one file per pack).
  const bundleFileIds =
    workspaceKind === 'vanilla' && selectedPackKeys.length > 1
      ? selectedPackKeys.flatMap((key) => fileOptions.find((option) => option.sourceScopeKey === key)?.id ?? [])
      : [];
  // A mod ships as an override of its own string tables, which only the mod's .package names, so ask for that file.
  const modOverrideExport = workspaceKind === 'mod';
  const pickModPackageForExport = (test: boolean) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.package';
    input.onchange = () => {
      const modPackage = input.files?.[0];
      if (modPackage) void downloadWorkspaceExport('package', test, modPackage);
    };
    input.click();
  };
  const downloadWorkspaceExport = async (format: 'package' | 'stbl', test = false, modPackage?: File) => {
    const bundle = format === 'package' && bundleFileIds.length > 1;
    if ((!exportFileId && !bundle) || exportingFormat) return;

    setExportingFormat(test ? 'test' : format);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const target = bundle
        ? `file_ids=${bundleFileIds.map(encodeURIComponent).join(',')}`
        : `file_id=${encodeURIComponent(exportFileId ?? '')}`;
      let response: Response;
      if (modPackage) {
        const form = new FormData();
        form.set('file_id', exportFileId ?? '');
        form.set('mod', modPackage);
        if (test) form.set('test', '1');
        response = await fetch('/api/workspace/export', { method: 'POST', body: form });
      } else {
        response = await fetch(`/api/workspace/export?${target}&format=${format}${test ? '&test=1' : ''}`);
      }

      if (!response.ok) {
        const payload = await readJsonResponse<{ error?: { message?: string } }>(response, '/api/workspace/export');
        throw new Error(getErrorMessageFromPayload(payload, 'Xuất thất bại.'));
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
        `Đã xuất ${response.headers.get('x-export-record-count') ?? '0'} bản ghi` +
          (packCount ? ` từ ${packCount} pack` : '') +
          ` vào ${filename}.` +
          (warningCount > 0 ? ` ${warningCount} cảnh báo kiểm tra trước khi xuất.` : '') +
          (skippedCount > 5
            ? ` Bỏ qua ${skippedCount} pack không có chuỗi đã duyệt.`
            : skippedPacks.length > 0
              ? ` Bỏ qua (không có chuỗi đã duyệt): ${skippedPacks.join(', ')}.`
              : '')
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Xuất thất bại.');
    } finally {
      setExportingFormat(null);
    }
  };

  return (
    <div className="h-full overflow-hidden bg-background px-4 py-3 text-foreground md:px-6">
      <div className="mx-auto flex h-full min-h-0 max-w-[1800px] flex-col gap-3">
        <div className="shrink-0 rounded-2xl border border-border bg-card px-4 py-2.5 shadow-2xl shadow-black/20">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <h1
                data-dialog-return
                ref={workspaceHeadingRef}
                tabIndex={-1}
                className="rounded-md text-lg font-black tracking-tight text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
              >
                Không gian Việt hóa The Sims 4
              </h1>

            <div className="flex flex-wrap items-center gap-2">
              <WorkspaceScopeSelect
                value={workspaceKind}
                options={workspaceKindOptions}
                placeholder="Chọn loại Không gian dịch"
                leadingIcon={<BookOpen className="h-4 w-4" />}
                className="min-w-[190px]"
                onChange={(nextValue) => {
                  if (!nextValue) return;
                  clearSelection();
                  setSelectedId(null);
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
                  placeholder={optionsLoading ? 'Đang tải pack…' : 'Chọn pack'}
                  leadingIcon={<Gamepad2 className="h-4 w-4" />}
                  disabled={optionsLoading || vanillaPackOptions.length === 0}
                  className="min-w-[220px]"
                  onChange={changePackSelection}
                  onOpen={() => void refreshApprovedCounts().catch(() => undefined)}
                />
              ) : (
                <div className="flex items-center gap-2">
                  <WorkspaceScopeSelect
                    value={selectedProjectId}
                    options={modProjectOptions}
                    placeholder={optionsLoading ? 'Đang tải dự án…' : 'Chọn dự án'}
                    leadingIcon={<Puzzle className="h-4 w-4" />}
                    disabled={optionsLoading || modProjectOptions.length === 0}
                    className="min-w-[220px]"
                    onChange={(nextValue) => {
                      clearSelection();
                      setSelectedId(null);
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
                    placeholder="Chọn tệp"
                    leadingIcon={<FolderOpen className="h-4 w-4" />}
                    disabled={optionsLoading || modFileOptions.length === 0}
                    className="min-w-[200px]"
                    onChange={(nextValue) => {
                      clearSelection();
                      setSelectedId(null);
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
                <>
                <button
                  type="button"
                  popoverTarget="workspace-export-menu"
                  aria-haspopup="true"
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-border bg-background px-3 text-xs font-bold text-foreground transition hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [anchor-name:--workspace-export]"
                >
                  {exportingFormat !== null ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                  {exportingFormat !== null ? 'Đang xuất…' : 'Xuất'}
                </button>
                <div
                  id="workspace-export-menu"
                  popover="auto"
                  role="group"
                  aria-label="Xuất"
                  className="w-72 flex-col gap-2 rounded-xl border border-border bg-card p-3 text-foreground shadow-lg m-auto [&:popover-open]:flex supports-[position-area:bottom]:m-0 supports-[position-area:bottom]:mt-2 supports-[position-area:bottom]:[inset:auto] [position-anchor:--workspace-export] [position-area:bottom_span-left]"
                >
                  {exportFileId ? null : (
                    <span className="text-xs text-muted-foreground">
                      {bundleFileIds.length > 1
                        ? `${bundleFileIds.length} pack trong một .package; STBL chỉ xuất được một pack`
                        : 'Chọn pack để xuất'}
                    </span>
                  )}
                  {workspaceKind === 'vanilla' ? (
                    <button
                      type="button"
                      disabled={optionsLoading || exportingFormat !== null || selectingApprovedPacks}
                      onClick={() => void selectApprovedPacks()}
                      title="Chỉ chọn các pack có bản dịch đã duyệt"
                      className={cn(
                        compactActionButtonBase,
                        actionButtonVariants.outline,
                        'whitespace-nowrap normal-case tracking-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'
                      )}
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      Pack đã duyệt ({approvedPackCount})
                    </button>
                  ) : null}
                  {(
                    [
                      { format: 'package', label: 'Tải xuống .package', variant: actionButtonVariants.primary },
                      { format: 'stbl', label: 'Tải xuống STBL', variant: actionButtonVariants.outline },
                    ] as const
                  ).map(({ format, label, variant }) => (
                    <button
                      key={format}
                      type="button"
                      disabled={
                        (!exportFileId && !(format === 'package' && bundleFileIds.length > 1)) ||
                        exportingFormat !== null
                      }
                      onClick={() =>
                        format === 'package' && modOverrideExport
                          ? pickModPackageForExport(false)
                          : void downloadWorkspaceExport(format)
                      }
                      title={
                        format === 'package' && modOverrideExport
                          ? 'Chọn file .package gốc của mod. Bản xuất đè đúng bảng chuỗi tiếng Anh của mod.'
                          : undefined
                      }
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
                    onClick={() =>
                      modOverrideExport ? pickModPackageForExport(true) : void downloadWorkspaceExport('package', true)
                    }
                    title={
                      'Thêm [key] vào đầu mỗi chuỗi để kiểm tra trong game chuỗi nào đã dịch. Không phát hành bản này.' +
                      (modOverrideExport ? ' Chọn file .package gốc của mod.' : '')
                    }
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
                    .package thử nghiệm
                  </button>
                </div>
                </>
              ) : null}
            </div>
          </div>

          <div className="mt-2 flex flex-col gap-2 border-t border-border/50 pt-2 md:flex-row md:items-center md:justify-between">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex flex-wrap items-center gap-1">
                <WorkspaceScopeSelect
                  value={aiScoreFilter}
                  options={aiScoreFilterOptions.map((f) => ({
                    id: f,
                    label: getAiScoreFilterLabel(f),
                    icon: <Sparkles className="h-4 w-4" />,
                  }))}
                  placeholder="Điểm AI"
                  leadingIcon={<Sparkles className="h-4 w-4" />}
                  className="min-w-[140px] xl:min-w-[180px]"
                  onChange={(nextValue) => {
                    clearSelection();
                    setAiScoreFilter(nextValue as WorkspaceAiScoreFilter);
                  }}
                />
                <WorkspaceScopeSelect
                  value={contentFilter}
                  options={[
                    { id: 'all', label: 'Tất cả dòng', icon: <CheckCircle2 className="h-4 w-4" /> },
                    { id: 'empty', label: 'Dòng trống', icon: <X className="h-4 w-4" /> },
                    { id: 'has_content', label: 'Dòng đã dịch', icon: <FileText className="h-4 w-4" /> },
                    // Filtered on the server with the same rules as the row badges (components/workspace/review-signals.ts).
                    { id: 'long_target', label: 'Dài bất thường so với EN', icon: <MoveHorizontal className="h-4 w-4" /> },
                    { id: 'same_as_source', label: 'VI trùng EN', icon: <Languages className="h-4 w-4" /> },
                  ]}
                  placeholder="Bộ lọc nội dung"
                  leadingIcon={<FileText className="h-4 w-4" />}
                  className="min-w-[140px] xl:min-w-[180px]"
                  onChange={(nextValue) => {
                    clearSelection();
                    setContentFilter(nextValue as WorkspaceContentFilter);
                  }}
                />
                <WorkspaceScopeSelect
                  value={sortOrder}
                  options={[
                    { id: 'default', label: 'Thứ tự gốc', icon: <FileText className="h-4 w-4" /> },
                    // Server-side score (services/workspace-visibility.ts): strings players meet most come first.
                    { id: 'visibility', label: 'Người chơi thấy nhiều nhất trước', icon: <Eye className="h-4 w-4" /> },
                  ]}
                  placeholder="Sắp xếp"
                  leadingIcon={<Eye className="h-4 w-4" />}
                  className="min-w-[140px] xl:min-w-[180px]"
                  onChange={(nextValue) => {
                    clearSelection();
                    setSortOrder(nextValue as WorkspaceSort);
                  }}
                />
              </div>

            </div>

            <div className="flex flex-wrap items-center justify-end gap-3">
              <Link
                href="/workspace/source-changes"
                lang="vi"
                className="inline-flex h-9 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 text-xs font-bold text-foreground transition hover:-translate-y-0.5 hover:border-blue-400/30 hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                title="Dòng có bản tiếng Anh đổi sau khi đã lưu bản dịch"
              >
                <FileDiff className="h-4 w-4" aria-hidden="true" />
                EN đã đổi
              </Link>
              <button
                type="button"
                onClick={openFindReplaceModal}
                disabled={initialListLoading || items.length === 0}
                className="inline-flex h-9 items-center justify-center gap-2 rounded-xl border border-border bg-card px-3 text-xs font-bold text-foreground transition-all hover:-translate-y-0.5 hover:border-blue-400/30 hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
                title="Tìm và thay thế (Ctrl+H hoặc Ctrl+F)"
              >
                <Search className="h-4 w-4" />
                Tìm và thay thế
              </button>

              {showReplaceHistoryControls ? (
                <div
                  className="flex items-center gap-1 rounded-xl border border-border bg-card/30 p-1"
                  aria-label="Điều khiển lịch sử Tìm và thay thế"
                >
                  <button
                    type="button"
                    onClick={handleUndo}
                    disabled={!canUndo}
                    className="flex h-8 w-10 items-center justify-center rounded-lg text-foreground transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-30"
                    title="Hoàn tác thay đổi Tìm và thay thế gần nhất"
                    aria-label="Hoàn tác thay đổi Tìm và thay thế"
                  >
                    <Undo2 className="h-4 w-4" />
                  </button>
                  <div className="h-4 w-px bg-border/50" />
                  <button
                    type="button"
                    onClick={handleRedo}
                    disabled={!canRedo}
                    className="flex h-8 w-10 items-center justify-center rounded-lg text-foreground transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-30"
                    title="Làm lại thay đổi Tìm và thay thế gần nhất"
                    aria-label="Làm lại thay đổi Tìm và thay thế"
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
          error={errorMessage}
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
          confirmLabel={confirmDialog?.confirmLabel ?? 'Xác nhận'}
          confirming={Boolean(
            (confirmDialog?.action === 'delete-suggestion' && deletingSuggestionId !== null) ||
            (confirmDialog?.action === 'delete-translation' && deleting) ||
            (confirmDialog?.action === 'cancel-remaining' && cancellingQueue) ||
            (confirmDialog?.action === 'bulk-delete' && bulkDeleting) ||
            (confirmDialog?.action === 'bulk-ai' && (bulkEvaluating || bulkEvaluateApproving || bulkBatchTranslating))
          )}
          error={errorMessage}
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
          title="Vẫn duyệt dù có cảnh báo?"
          description="Bản dịch này có cảnh báo kiểm tra. Hãy ghi ngắn gọn lý do vẫn duyệt; lý do sẽ được lưu cùng lần duyệt."
          confirmLabel="Vẫn duyệt"
          confirming={approvingSuggestionId !== null}
          confirmDisabled={!warningReason.trim()}
          error={errorMessage}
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
            Lý do <span className="font-normal text-muted-foreground">(bắt buộc)</span>
            <textarea
              value={warningReason}
              onChange={(event) => setWarningReason(event.target.value)}
              maxLength={500}
              rows={3}
              placeholder="Vì sao cảnh báo này chấp nhận được"
              className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm font-normal text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </label>
        </WorkspaceConfirmDialog>

        <AnimatePresence>
          {errorMessage ?? optionsError ? (
            <motion.div
              key="error-message"
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              role="alert"
              className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700"
            >
              {errorMessage ?? optionsError}
            </motion.div>
          ) : null}
        </AnimatePresence>

        {/* On its own, so that an older error of another action cannot hide that the rows are out of date. */}
        <AnimatePresence>
          {listErrorForDisplay ? (
            <motion.div
              key="list-error"
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700"
            >
              {listErrorForDisplay}
              <button type="button" onClick={refreshList} className={cn(compactActionButtonBase, actionButtonVariants.outline, 'normal-case tracking-normal')}>
                Tải lại danh sách
              </button>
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
          title="Lỗi khi tải Không gian dịch"
          description="Phần này của Không gian dịch gặp lỗi hiển thị. Thanh điều hướng bên và phần còn lại của ứng dụng vẫn dùng được."
          resetKey={`${scopeKey ?? 'no-scope'}:${selectedId ?? 'none'}:${workspaceQueueBoundaryResetKey}`}
          retryLabel="Tải lại Không gian dịch"
          onRetry={() => {
            refreshList();
            retryDetail();
            refreshSuggestions();
          }}
        >
        {workspaceScreenState === 'empty_mod_scope' ? (
          <WorkspaceEmptyState
            title="Chưa có dự án mod tùy chỉnh"
            description="Không gian dịch đã sẵn sàng dịch mod, nhưng chưa có dự án mod tùy chỉnh nào để mở. Hãy tạo một dự án ở trang Dự án, rồi quay lại đây để dịch các chuỗi của nó."
            icon={<BookOpen className="h-10 w-10 text-muted-foreground" />}
            actions={[
              {
                label: 'Đến trang Dự án',
                href: '/projects',
                icon: <CheckSquare className="h-4 w-4" />,
              },
            ]}
          />
        ) : null}

        {(workspaceScreenState === 'loading' || workspaceScreenState === 'scope_unresolved') && !hasLoadedList ? (
          <WorkspaceProgressOverlay
            title="Đang chuẩn bị Không gian dịch"
            description="Đang xác định phạm vi đã chọn và tải các dòng dịch hiện tại của tệp dự án này."
          />
        ) : null}

        {workspaceScreenState === 'syncing' ? (
          <WorkspaceProgressOverlay
            title="Đang đồng bộ Không gian dịch"
            description="Đang đưa chuỗi bản tiếng Anh vào phạm vi đã chọn; danh sách sẽ làm mới khi đồng bộ xong."
          />
        ) : null}

        {workspaceScreenState === 'error' ? (
          <WorkspaceEmptyState
            title="Không tải được Không gian dịch"
            description={activeErrorMessage || 'Không tải được Không gian dịch cho phạm vi đã chọn.'}
            icon={<AlertCircle className="h-10 w-10 text-rose-700" />}
            actions={[
              {
                label: 'Tải lại Không gian dịch',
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
                ? 'Chưa chọn pack nào'
                : workspaceScreenState === 'empty_filtered'
                ? 'Không có dòng nào khớp bộ lọc hiện tại'
                : workspaceScreenState === 'empty_unsynced'
                  ? 'Cần dòng bản tiếng Anh từ Từ điển'
                  : 'Không tìm thấy dòng bản tiếng Anh nào trong Từ điển'
            }
            description={
              isVanillaWithNoSelectedPacks
                ? 'Không gian dịch đang lấy dòng bản tiếng Anh từ Từ điển, nhưng hiện không có pack nào được chọn. Hãy chọn tất cả pack hoặc chọn một vài pack để tiếp tục.'
                : workspaceScreenState === 'empty_filtered'
                ? 'Phạm vi Không gian dịch này có dòng, nhưng bộ lọc pack, trạng thái hoặc tìm kiếm hiện tại đang ẩn chúng. Xóa bộ lọc để hiện lại các dòng.'
                : workspaceScreenState === 'empty_unsynced'
                  ? 'Phạm vi game gốc này chưa có dòng bản tiếng Anh nào từ Từ điển. Hãy tải lên CSV của Desktop Extractor, rồi quay lại đây để dịch.'
                  : 'Phạm vi Không gian dịch này chưa có dòng bản tiếng Anh nào từ Từ điển. Hãy nhập các dòng bản tiếng Anh trước khi tạo bản dịch tiếng Việt.'
            }
            detailCard={
              workspaceScopeDebug ? (
                <div className="w-full max-w-xl rounded-xl border border-border bg-card/80 p-4 text-left">
                  {workspaceScopeDebug.headline ? (
                    <p className="mb-3 text-sm font-semibold text-amber-800">{workspaceScopeDebug.headline}</p>
                  ) : null}
                  <div className="grid gap-2 text-xs text-muted-foreground sm:grid-cols-2">
                    <div>
                      <span className="text-muted-foreground">Dự án:</span> {workspaceScopeDebug.projectName}
                    </div>
                    <div>
                      <span className="text-muted-foreground">Tệp:</span> {workspaceScopeDebug.fileTitle}
                    </div>
                    <div>
                      <span className="text-muted-foreground">Dòng trong phạm vi:</span> {workspaceScopeDebug.projectedRows}
                    </div>
                    <div>
                      <span className="text-muted-foreground">Dòng đang hiện:</span> {workspaceScopeDebug.filteredRows}
                    </div>
                    {workspaceKind === 'vanilla' ? (
                      <div>
                        <span className="text-muted-foreground">Dòng bản tiếng Anh:</span> {workspaceScopeDebug.sourceRows}
                      </div>
                    ) : null}
                    <div>
                      <span className="text-muted-foreground">Khóa phạm vi:</span> {workspaceScopeDebug.resolvedScope?.sourceScopeKey ?? 'Không rõ'}
                    </div>
                  </div>
                </div>
              ) : null
            }
            actions={
              workspaceScreenState === 'empty_filtered' || isVanillaWithNoSelectedPacks
                ? [
                    {
                      label: isVanillaWithNoSelectedPacks ? 'Chọn tất cả pack' : 'Xóa bộ lọc',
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
                      label: workspaceKind === 'vanilla' ? 'Đến Từ điển' : 'Đến trang Dự án',
                      href: workspaceKind === 'vanilla' ? '/dictionary' : '/projects',
                      icon: <CheckSquare className="h-4 w-4" />,
                      tone: 'secondary',
                    },
                  ]
                : workspaceKind === 'vanilla'
                  ? [
                      {
                        label: 'Tải lên CSV Từ điển',
                        href: '/upload',
                        icon: <Download className="h-4 w-4" />,
                      },
                      {
                        label: 'Đến Từ điển',
                        href: '/dictionary',
                        icon: <CheckSquare className="h-4 w-4" />,
                        tone: 'secondary',
                      },
                    ]
                : [
                    {
                      label: 'Đến trang Tải lên',
                      href: '/upload',
                      icon: <RefreshCcw className="h-4 w-4" />,
                    },
                    {
                      label: 'Đến trang Dự án',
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
            <div className="border-b border-border px-3 py-2">
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <label className="flex h-9 shrink-0 items-center gap-2 text-xs font-semibold text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAllVisible}
                      className="h-4 w-4 rounded border-border bg-card text-blue-700 focus:ring-blue-400"
                    />
                    Chọn trang
                  </label>
                  <label className="min-w-0 flex-1">
                    <span className="sr-only">Trạng thái</span>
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
                  <label className="min-w-0 flex-1">
                    <span className="sr-only">Nguồn</span>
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
                    placeholder="Tìm theo key, bản tiếng Anh, bản tiếng Việt hoặc phương án AI trong các pack đã chọn…"
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-blue-500/50 focus:outline-none"
                  />
                </div>
                {statusFilter === 'approved' ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/80 px-2.5 py-2 text-[11px] font-semibold text-amber-950 shadow-sm">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded-full border border-amber-300 bg-white px-2 py-0.5 font-black">
                        Kiểm tra dòng đã duyệt: {approvedAudit ? `${approvedAudit.auditedCount} đã kiểm tra` : 'chưa quét'}
                      </span>
                      <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2 py-0.5 font-black text-emerald-800">
                        {approvedAudit ? `${approvedAudit.severeCount} nghiêm trọng` : '0 nghiêm trọng'}
                      </span>
                      <span className="rounded-full border border-amber-300 bg-white px-2 py-0.5 font-black">
                        {approvedAudit ? `${approvedAudit.warningCount} cảnh báo` : 'chưa rõ số cảnh báo'}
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
                        Thao tác chất lượng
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
                            Quét
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleEvaluateApprovedWarnings()}
                            disabled={!approvedAudit || approvedAudit.warningCount === 0 || approvedAuditEvaluating}
                            className="inline-flex items-center gap-1 rounded-md border border-amber-600 bg-amber-600 px-2.5 py-1 font-bold text-white transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            {approvedAuditEvaluating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                            Chấm điểm dòng có cảnh báo
                          </button>
                        </div>
                        {approvedAudit ? (
                          <ApprovedAuditFindings
                            topReasons={approvedAudit.topReasons}
                            findings={approvedAudit.findings}
                            openReason={approvedAuditReason}
                            onOpenReason={setApprovedAuditReason}
                            openRowId={detail?.translationId ?? null}
                            onOpenRow={handleOpenAuditRow}
                          />
                        ) : (
                          <div className="mt-2 text-amber-900/80">
                            Quét các dòng đã duyệt để tìm cảnh báo theo quy tắc trước khi chấm điểm lại.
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
                    Đã chọn tất cả {selectableVisibleItemIds.length} dòng trên trang này.
                    <button
                      type="button"
                      onClick={selectAllAcrossWorkspace}
                      className="ml-2 inline-flex items-center rounded-md border border-blue-600 bg-blue-600 px-2.5 py-1 font-bold text-white transition hover:bg-blue-700"
                    >
                      Chọn tất cả {formatNumber(totalItems)} dòng khớp bộ lọc hiện tại
                    </button>
                  </div>
                ) : null}
                {!countsExact && allVisibleSelected ? (
                  <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs font-semibold text-blue-900">
                    Đã chọn tất cả {selectableVisibleItemIds.length} dòng trên trang này.{' '}
                    {countsPending
                      ? 'Đang đếm tổng số dòng khớp bộ lọc…'
                      : 'Chưa có tổng chính xác; tạm thời chỉ chọn được các dòng đang hiện.'}
                  </div>
                ) : null}
                {allWorkspaceSelected ? (
                  <div className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-950">
                    Đã chọn tất cả {formatNumber(totalItems)} dòng khớp bộ lọc hiện tại của Không gian dịch.
                  </div>
                ) : null}
              </div>
            </div>

            <div
              ref={workspaceListRef}
              tabIndex={-1}
              role="region"
              aria-label="Danh sách chuỗi"
              className="workspace-list-scrollbar order-3 min-h-0 flex-1 overflow-y-auto py-2 pr-3 pl-3 select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              {initialListLoading ? (
                <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Đang tải chuỗi…
                </div>
              ) : visibleItems.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-sm text-muted-foreground">
                  <FileText className="h-8 w-8 text-muted-foreground" />
                  Không có chuỗi nào khớp bộ lọc tệp/trạng thái hiện tại.
                </div>
              ) : (
                <Virtuoso
                  ref={virtuosoRef}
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
                  className="order-2 shrink-0 border-b border-border bg-secondary px-3 py-2"
                >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <div role="status" className="mr-auto text-sm font-semibold text-foreground">
                          {allWorkspaceSelected ? `Đã chọn tất cả ${formatNumber(selectedCount)} dòng khớp bộ lọc` : `Đã chọn ${formatNumber(selectedCount)}`}
                        </div>
	                          <button
	                            type="button"
	                            onClick={clearSelection}
	                            className={cn(compactActionButtonBase, actionButtonVariants.outline, 'min-h-8 shrink-0 gap-1.5 whitespace-nowrap px-2.5 py-1 normal-case tracking-normal')}
	                            title="Bỏ chọn hiện tại"
	                          >
                            <X className="h-4 w-4" />
                            Bỏ chọn
                          </button>
                          <motion.button
                            layout
	                            type="button"
	                            onClick={() => void handleBulkApproveBest()}
	                            disabled={allWorkspaceSelected || bulkApprovingBest || selectedApprovableIds.length === 0}
	                            className={cn(compactActionButtonBase, actionButtonVariants.primary, 'min-h-8 shrink-0 gap-1.5 whitespace-nowrap px-2.5 py-1 normal-case tracking-normal')}
	                            title="Duyệt phương án tốt nhất đã chấm điểm/đề xuất cho các dòng đã chọn. Máy chủ sẽ bỏ qua phương án không an toàn hoặc có điểm cũ."
	                          >
                            {bulkApprovingBest ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                            <span>{bulkApprovingBest ? 'Đang duyệt…' : 'Duyệt phương án tốt nhất'}</span>
                          </motion.button>
                          <motion.button
                            layout
	                            type="button"
	                            onClick={() => void handleBulkApprove()}
	                            disabled={allWorkspaceSelected || bulkApproving || selectedApprovableIds.length === 0}
	                            className={cn(compactActionButtonBase, actionButtonVariants.primary, 'min-h-8 shrink-0 gap-1.5 whitespace-nowrap px-2.5 py-1 normal-case tracking-normal')}
	                            title="Tự động duyệt"
	                          >
                            {bulkApproving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                            <span>{bulkApproving ? 'Đang duyệt…' : 'Tự động duyệt'}</span>
                          </motion.button>
                          {selectedUnapprovableIds.length > 0 ? (
                            <motion.button
                              layout
	                              type="button"
	                              onClick={() => void handleBulkUnapprove()}
	                              disabled={allWorkspaceSelected || bulkUnapproving}
	                              className={cn(compactActionButtonBase, actionButtonVariants.warning, 'min-h-8 shrink-0 gap-1.5 whitespace-nowrap px-2.5 py-1 normal-case tracking-normal')}
	                              title="Bỏ duyệt các chuỗi đã chọn"
	                            >
                              {bulkUnapproving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />}
                              <span>{bulkUnapproving ? 'Đang hoàn lại…' : 'Bỏ duyệt'}</span>
                            </motion.button>
                          ) : null}
                          <motion.button
                            layout
		                            type="button"
		                            onClick={() => void handleRunAiEvaluation()}
		                            disabled={bulkEvaluating || (!allWorkspaceSelected && selectedEvaluableIds.length === 0)}
		                            className={cn(compactActionButtonBase, actionButtonVariants.secondary, 'min-h-8 shrink-0 gap-1.5 whitespace-nowrap px-2.5 py-1 normal-case tracking-normal')}
		                            title="Chạy chấm điểm AI"
		                          >
                            {bulkEvaluating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                            <span>{bulkEvaluating ? 'Đang xếp hàng…' : 'Chạy chấm điểm AI'}</span>
                          </motion.button>
                          <motion.button
                            layout
		                            type="button"
		                            onClick={() => void handleRunAiEvaluationAndApprove()}
		                            disabled={bulkEvaluateApproving || (!allWorkspaceSelected && selectedReevaluationApprovalIds.length === 0)}
		                            className={cn(compactActionButtonBase, actionButtonVariants.primary, 'min-h-8 shrink-0 gap-1.5 whitespace-nowrap px-2.5 py-1 normal-case tracking-normal')}
		                            title="Chấm điểm lại các dòng đã chọn và duyệt phương án an toàn tốt nhất, kể cả các dòng đã duyệt"
		                          >
                            {bulkEvaluateApproving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                            <span>{bulkEvaluateApproving ? 'Đang xếp hàng…' : 'Chấm điểm + duyệt'}</span>
                          </motion.button>
                          <motion.button
                            layout
		                            type="button"
		                            onClick={() => void handleBatchAiTranslate()}
		                            disabled={bulkBatchTranslating || (!allWorkspaceSelected && selectedBatchTranslatableIds.length === 0)}
		                            className={cn(compactActionButtonBase, actionButtonVariants.ai, 'min-h-8 shrink-0 gap-1.5 whitespace-nowrap px-2.5 py-1 normal-case tracking-normal')}
		                            title="Dịch AI hàng loạt"
		                          >
                            {bulkBatchTranslating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                            <span>{bulkBatchTranslating ? 'Đang xếp hàng…' : 'Dịch AI hàng loạt'}</span>
                          </motion.button>
                          <motion.button
                            layout
	                            type="button"
	                            onClick={() => void handleBulkDelete()}
	                            disabled={bulkDeleting}
	                            className={cn(compactActionButtonBase, actionButtonVariants.destructive, 'min-h-8 shrink-0 gap-1.5 whitespace-nowrap px-2.5 py-1 normal-case tracking-normal')}
	                            title="Xóa các chuỗi đã chọn"
	                          >
                            {bulkDeleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                            <span>Xóa</span>
                          </motion.button>
                      </div>
                </motion.div>
              ) : null}
            </AnimatePresence>

            <div className="order-4 shrink-0 border-t border-border bg-card px-3 py-2 text-sm text-muted-foreground">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex w-full items-center gap-1 text-xs text-muted-foreground">
                  <span>
                  Hiển thị <span className="font-semibold text-foreground">{formatNumber(visibleStart)}</span> đến{' '}
                  <span className="font-semibold text-foreground">{formatNumber(visibleEnd)}</span>{' '}
                  {countsExact ? (
                    <>
                      trên tổng <span className="font-semibold text-foreground">{formatNumber(totalItems)}</span> kết quả
                    </>
                  ) : countsPending ? (
                    <>
                      đang đếm tổng<span className="ml-1 text-blue-600">...</span>
                    </>
                  ) : (
                    <span
                      title={
                        countsUnavailable
                          ? 'Tạm thời chưa có tổng số chính xác; trang hiện tại vẫn dùng được.'
                          : 'Trang này chưa có tổng số chính xác; trang hiện tại vẫn dùng được.'
                      }
                    >
                      chưa có tổng
                    </span>
                  )}
                  </span>
                  <label className="ml-auto flex shrink-0 items-center gap-2 text-xs font-semibold text-muted-foreground">
                    Số dòng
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
                      className="h-8 w-16 rounded-lg border border-border bg-background px-2 text-center font-bold tabular-nums text-foreground outline-none focus:border-blue-400"
                    />
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => goToWorkspacePage(1)}
                    disabled={workspacePage <= 1 || workspaceRefreshing}
                    className="inline-flex size-8 items-center justify-center rounded-lg border border-border bg-background text-xs font-bold text-foreground transition hover:border-blue-300 disabled:cursor-not-allowed disabled:opacity-45"
                    aria-label="Đến trang đầu"
                    title="Trang đầu"
                  >
                    <ChevronsLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => goToWorkspacePage(workspacePage - 1)}
                    disabled={workspacePage <= 1 || workspaceRefreshing}
                    className="inline-flex size-8 items-center justify-center rounded-lg border border-border bg-background text-xs font-bold text-foreground transition hover:border-blue-300 disabled:cursor-not-allowed disabled:opacity-45"
                    aria-label="Đến trang trước"
                    title="Trang trước"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <label className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
                    Trang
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
                      className="h-8 w-16 rounded-lg border border-border bg-background px-2 text-center font-bold tabular-nums text-foreground outline-none focus:border-blue-400"
                    />
                  </label>
                  <span className="mr-1 text-xs tabular-nums text-muted-foreground">/ {formatNumber(workspaceTotalPages)}</span>
                  <button
                    type="button"
                    onClick={() => goToWorkspacePage(workspacePage + 1)}
                    disabled={workspacePage >= workspaceTotalPages || workspaceRefreshing}
                    className="inline-flex size-8 items-center justify-center rounded-lg border border-border bg-background text-xs font-bold text-foreground transition hover:border-blue-300 disabled:cursor-not-allowed disabled:opacity-45"
                    aria-label="Đến trang tiếp"
                    title="Trang tiếp"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => goToWorkspacePage(workspaceTotalPages)}
                    disabled={workspacePage >= workspaceTotalPages || workspaceRefreshing}
                    className="inline-flex size-8 items-center justify-center rounded-lg border border-border bg-background text-xs font-bold text-foreground transition hover:border-blue-300 disabled:cursor-not-allowed disabled:opacity-45"
                    aria-label="Đến trang cuối"
                    title="Trang cuối"
                  >
                    <ChevronsRight className="h-4 w-4" />
                  </button>
                  {workspaceRefreshing ? (
                    <span role="status" title="Đang làm mới" className="ml-1 text-blue-700">
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span className="sr-only">Đang làm mới</span>
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
          </section>

          <section className="hidden">
            <div className="border-b border-border px-5 py-4">
              <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Ngữ cảnh</div>
              <div className="mt-1 text-sm font-semibold text-foreground">
                {detail ? `${detail.projectName || 'Không gian dịch'} / ${detail.fileTitle || detail.fileSlug || 'Tệp'}` : 'Chọn một chuỗi'}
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
                    <h3 className="mt-4 text-lg font-bold text-foreground">Không tải được chuỗi này</h3>
                    <p className="mt-2 text-sm leading-relaxed text-rose-700/90">{detailErrorMessage}</p>
                    <button
                      type="button"
                      onClick={handleRetryDetail}
                      className="mt-4 inline-flex items-center gap-2 rounded-xl border border-rose-400/30 bg-card/90 px-4 py-2.5 text-sm font-semibold text-foreground transition hover:border-rose-300/50 hover:bg-card"
                    >
                      <RefreshCcw className="h-4 w-4" />
                      Thử lại
                    </button>
                  </div>
                </div>
              ) : !detail ? (
                <div className="flex h-full flex-col items-center justify-center gap-5 text-center text-sm text-muted-foreground">
                  <div className="flex h-20 w-20 items-center justify-center rounded-3xl border border-border bg-card shadow-inner shadow-black/30">
                    <ArrowLeft className="h-10 w-10 text-muted-foreground" />
                  </div>
                  <div className="space-y-2">
                    <h3 className="text-xl font-bold text-foreground">Chưa chọn chuỗi</h3>
                    <p className="max-w-sm leading-relaxed">
                      Chọn một chuỗi trong danh sách để bắt đầu dịch.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-5">
                  <div className="rounded-2xl border border-border bg-card p-4">
                    <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Bản tiếng Anh</div>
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
                          aria-label={`Sao chép Instance ID ${detail.instanceId}`}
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
                      Ngữ cảnh vector
                    </div>
                    <div className="mt-4 space-y-3">
                      {semanticContextLoading ? (
                        <div className="rounded-xl border border-blue-500/20 bg-blue-500/10 px-4 py-5 text-sm text-blue-700">
                          <div className="inline-flex items-center gap-2">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Đang tải phân tích AI…
                          </div>
                        </div>
                      ) : vectorContext.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
                          Không tìm thấy kết quả ngữ nghĩa có độ tin cậy cao cho bản tiếng Anh này.
                        </div>
                      ) : (
                        vectorContext.map((context, index) => (
                          <div
                            key={`${context.memoryId}-${context.englishText}-${index}`}
                            className="rounded-xl border border-border bg-card p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-border hover:shadow-lg hover:shadow-black/20"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                                Độ tương đồng {(1 - context.distance).toFixed(2)}
                              </div>
                              <button
                                type="button"
                                onClick={() => void handleDeleteSemanticMemory(context.memoryId)}
                                disabled={deletingMemoryId === context.memoryId}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-500/25 bg-rose-500/10 text-rose-700 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                                title="Xóa bộ nhớ vector"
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
                      Thuật ngữ khớp
                    </div>
                    <div className="mt-4 space-y-3">
                      {activeGlossaryMatches.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
                          Không có thuật ngữ nào khớp với chuỗi này.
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
                                {entry.isLocked === false ? 'Tham khảo' : 'Khóa'}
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
                        Token đại từ được viết lại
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
            <div className="border-b border-border px-5 py-2.5">
              <div className="flex flex-wrap items-center justify-end gap-2">
                <div className="mr-auto">
                  <h2 className="sr-only">Trình soạn thảo</h2>
                  {detail ? (
                    <div className="flex flex-wrap items-center gap-2">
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
                          {detailQueueLabel ?? 'Đang chờ'}
                        </span>
                      ) : detailQueueItem?.state === 'generating' ? (
                        <span className="inline-flex items-center gap-2 rounded-full border border-blue-400/30 bg-blue-500/10 px-3 py-1.5 text-xs font-bold text-blue-700">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          {detailQueueLabel ?? 'Đang tạo gợi ý'}
                        </span>
                      ) : detailQueueItem?.state === 'failed' ? (
                        <span
                          className="inline-flex items-center gap-2 rounded-full border border-rose-400/30 bg-rose-500/10 px-3 py-1.5 text-xs font-bold text-rose-700"
                          title={detailQueueItem.errorMessage ?? 'AI tạo gợi ý thất bại'}
                        >
                          <AlertCircle className="h-3.5 w-3.5" />
                          Thất bại
                        </span>
                      ) : null}
                    </div>
                  ) : (
                    <div className="mt-1 text-sm font-semibold text-foreground">Chưa chọn chuỗi</div>
                  )}
                </div>

                <div className="contents text-sm text-muted-foreground">
                  {isDetailProcessing ? (
                    <motion.span
                      className="inline-flex items-center gap-2 rounded-full border border-blue-400/30 bg-blue-500/10 px-2.5 py-1 text-blue-700"
                      animate={{ scale: [1, 1.06, 1] }}
                      transition={{ duration: 1.2, repeat: Infinity, ease: 'easeInOut' }}
                    >
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      AI đang xử lý
                    </motion.span>
                  ) : null}
                  {saveState === 'saving' ? (
                    <span className="inline-flex items-center gap-2 text-blue-700">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Đang lưu…
                    </span>
                  ) : null}
                  {saveState === 'saved' ? (
                    <span className="inline-flex items-center gap-2 text-emerald-700">
                      <CheckCircle2 className="h-4 w-4" />
                      Đã lưu
                    </span>
                  ) : null}
                  {saveState === 'error' ? (
                    <span className="inline-flex items-center gap-2 text-rose-700">
                      <AlertCircle className="h-4 w-4" />
                      Lưu thất bại
                    </span>
                  ) : null}
                  <div className="contents">
                  <button
	                    type="button"
	                    onClick={() => void handleEvaluateActiveOptions()}
	                    disabled={!detail || evaluatingSuggestionId !== null || detailMutationLocked || (!detail.translationId && !draftText.trim())}
	                    className={cn(actionButtonBase, actionButtonVariants.secondary)}
	                    title="Chấm điểm tất cả phương án tiếng Việt của dòng này"
	                  >
                    {evaluatingSuggestionId === -1 || detailEvaluationBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                    {evaluatingSuggestionId === -1 ? 'Đang xếp hàng…' : evaluateOptionsLabel}
                  </button>
                  <button
	                    type="button"
	                    onClick={() => void handleEvaluateActiveOptions({ evaluationMode: 'deep', rowTimeoutMs: 600_000 })}
	                    disabled={!detail || evaluatingSuggestionId !== null || detailMutationLocked || (!detail.translationId && !draftText.trim())}
	                    className={cn(actionButtonBase, actionButtonVariants.secondary)}
	                    title="Chấm điểm thủ công (chỉ chấm, không duyệt) có bật suy luận và thời gian chờ dài hơn cho các dòng khó"
	                  >
                    {evaluatingSuggestionId === -1 || detailEvaluationBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <BookOpen className="h-4 w-4" />}
                    Chấm điểm sâu
                  </button>
                  <button
	                    type="button"
	                    onClick={() => void handleEvaluateActiveOptions({ autoApprove: true, forceApprove: true })}
	                    disabled={!detail || evaluatingSuggestionId !== null || detailMutationLocked || (!detail.translationId && !draftText.trim())}
	                    className={cn(actionButtonBase, actionButtonVariants.primary)}
	                    title="Chấm điểm lại các phương án và duyệt kết quả an toàn tốt nhất, thay bản đã duyệt hiện tại nếu cần"
	                  >
                    {evaluatingSuggestionId === -1 || detailEvaluationBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                    {evaluatingSuggestionId === -1 ? 'Đang xếp hàng…' : 'Chấm điểm + duyệt'}
                  </button>
                  <button
	                    type="button"
	                    onClick={() => void handleRunSingleAiEvaluation()}
	                    disabled={!detail || singleEvaluating || detailMutationLocked}
	                    className={cn(actionButtonBase, actionButtonVariants.ai)}
	                    title="Tạo gợi ý AI cho chuỗi này"
	                  >
                    {singleEvaluating || detailGenerationBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                    {generateAiLabel}
                  </button>
                  </div>
                  <div className="contents">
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
                      title={editingOptionIsApproved ? 'Bỏ duyệt phương án đang chọn' : 'Duyệt phương án đang mở trong trình soạn thảo'}
                    >
                      {approvingSuggestionId === editingSuggestionId || (editingOptionIsApproved && unapproving) ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : editingOptionIsApproved ? (
                        <Undo2 className="h-4 w-4" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4" />
                      )}
                      {editingOptionIsApproved ? 'Bỏ duyệt phương án đang chọn' : 'Duyệt phương án đang chọn'}
                    </button>
                  ) : null}
                  </div>
                  <div className="contents">
                  <button
	                    type="button"
	                    onClick={() => void handleDelete()}
	                    disabled={!detail || deleting || detailMutationLocked}
	                    className={cn(actionButtonBase, actionButtonVariants.destructive)}
	                    title="Xóa chuỗi này"
	                  >
                    {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                    Xóa
                  </button>
                  {detail && normalizeDisplayStatus(detail.displayStatus) === 'approved' ? (
                    <button
	                      type="button"
	                      onClick={() => void handleUnapprove()}
	                      disabled={!detail || unapproving || detailMutationLocked}
	                      className={cn(actionButtonBase, actionButtonVariants.warning)}
	                      title="Bỏ duyệt chuỗi này"
	                    >
                      {unapproving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />}
                      Bỏ duyệt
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
                      <h3 className="text-2xl font-black tracking-tight text-foreground">Sẵn sàng dịch</h3>
                      <p className="mx-auto max-w-xs text-sm leading-relaxed text-muted-foreground">
                        Chọn một chuỗi ở khung bên trái để bắt đầu dịch với sự hỗ trợ của AI.
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  {detailErrorMessage ? (
                    <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800">
                      Không làm mới được chi tiết mới nhất. Đang hiện nội dung tải gần nhất.
                      <span className="ml-2 text-amber-800/90">{detailErrorMessage}</span>
                    </div>
                  ) : null}

                  <div className="sticky top-0 z-20 rounded-xl border border-border bg-card/95 p-4 shadow-lg shadow-black/10 backdrop-blur-xl">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Bản tiếng Anh</div>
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
                        aria-label="Sao chép bản tiếng Anh"
                        title="Sao chép bản tiếng Anh"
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
                              <div className="font-bold">Bản tiếng Anh đã đổi từ lần soát trước</div>
                              <div className="mt-1 text-amber-900/90">
                                So sánh bản tiếng Anh cũ với bản vừa tải lên trước khi duyệt hoặc xuất.
                              </div>
                            </div>
                          </div>
                        </div>

                        <div className="grid gap-3 xl:grid-cols-2">
                          <div className="rounded-xl border border-rose-400/20 bg-rose-500/10 p-4">
                            <div className="mb-2 text-[0.68rem] font-black uppercase tracking-[0.22em] text-rose-700">
                              Bản tiếng Anh trước
                            </div>
                            <div className="whitespace-pre-wrap text-base font-semibold leading-7 text-slate-900">
                              {renderDiffText(sourceDiff.previous, activeGlossaryMatches, insertIntoDraft)}
                            </div>
                          </div>
                          <div className="rounded-xl border border-emerald-400/20 bg-emerald-500/10 p-4">
                            <div className="mb-2 text-[0.68rem] font-black uppercase tracking-[0.22em] text-emerald-700">
                              Bản tiếng Anh hiện tại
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
                        <div className="font-bold text-rose-800">Bản tiếng Anh không có trong lần tải lên mới nhất</div>
                        <div className="mt-1">
                          Dòng này được giữ lại để tra lịch sử và soát, nhưng bị loại khỏi bản xuất mặc định cho đến khi bản tiếng Anh xuất hiện lại.
                        </div>
                      </div>
                    ) : null}
                  </div>

                  <GameUsage stringKey={detail.instanceId} />

                  <div className="rounded-2xl border border-border bg-card/90 p-4">
                    <div className="flex items-center justify-between gap-3">
                      <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Bản dịch chính thức</div>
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
                        <div className="text-muted-foreground">Chưa có bản dịch đã duyệt.</div>
                      )}
                    </div>
                    {renderReviewAuditPanel(approvedReviewAudit, 'Kiểm tra bản đã duyệt', undefined, lintDismissFor(detail.vietnameseText ?? ''))}

                    <div className="mt-4 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5">
                        <Clock3 className="h-3.5 w-3.5" />
                        Sửa lần cuối bởi {detail.lastEditedBy}
                      </span>
                      <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5">
                        Cập nhật {formatUpdatedAt(detail.updatedAt)}
                      </span>
                      <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5">
                        Lưu gợi ý trước, rồi duyệt phương án tốt nhất bên dưới
                      </span>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-border bg-card/90 p-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Khung soạn thảo</div>
                      <div className="flex flex-wrap items-center justify-end gap-2">
                        {saveState === 'saving' ? (
                          <span className="inline-flex items-center gap-2 text-xs text-blue-700">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Đang lưu gợi ý…
                          </span>
                        ) : null}
                        <button
                          type="button"
                          onClick={handleDraftUndo}
                          disabled={detailMutationLocked || draftUndoStack.length === 0}
                          className="inline-flex size-9 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground transition hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                          title="Hoàn tác thay đổi bản nháp (Ctrl+Z)"
                          aria-label="Hoàn tác thay đổi bản nháp"
                        >
                          <Undo2 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={handleDraftRedo}
                          disabled={detailMutationLocked || draftRedoStack.length === 0}
                          className="inline-flex size-9 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground transition hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                          title="Làm lại thay đổi bản nháp (Ctrl+Y hoặc Ctrl+Shift+Z)"
                          aria-label="Làm lại thay đổi bản nháp"
                        >
                          <Redo2 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={handleResetDraftToInitial}
                          disabled={!canResetDraftToInitial}
                          className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-border bg-card px-3 text-xs font-bold text-foreground transition hover:border-blue-300 disabled:cursor-not-allowed disabled:opacity-45"
                          title="Đưa bản nháp về nội dung tải lần đầu của dòng này hoặc của phương án đang sửa"
                        >
                          <RefreshCcw className="h-4 w-4" />
                          Đặt lại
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
                          Xóa
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSaveSuggestion()}
                          disabled={savingSuggestion || detailMutationLocked || draftText.trim().length === 0}
                          className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-emerald-400/40 bg-emerald-500/90 px-3 text-xs font-bold text-white shadow-sm shadow-emerald-950/30 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {savingSuggestion ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                          {savingSuggestion ? 'Đang lưu…' : 'Lưu'}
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
                        disabled={savingSuggestion || detailAiBusy}
                        // Read-only, not disabled: the focus stays here for the row that opens next.
                        readOnly={pageJumping}
                        placeholder="Soạn gợi ý bản dịch mới tại đây…"
                        className="min-h-[180px] w-full rounded-2xl border border-border bg-card/50 px-4 py-4 text-sm leading-relaxed text-foreground outline-none transition-all duration-200 placeholder:text-muted-foreground focus:border-blue-500/40 focus:ring-2 focus:ring-blue-500/15 disabled:cursor-not-allowed disabled:opacity-80"
                      />
                    </div>
                    {nextMissingTag ? (
                      <button
                        type="button"
                        onClick={() => insertIntoDraft(nextMissingTag)}
                        disabled={savingSuggestion || detailMutationLocked}
                        aria-keyshortcuts="Alt+M"
                        className="mt-3 inline-flex max-w-full items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-bold text-foreground transition hover:border-blue-400/50 hover:text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Plus className="h-3.5 w-3.5 shrink-0" />
                        Chèn thẻ còn thiếu
                        <span className="truncate font-mono font-normal">{nextMissingTag}</span>
                        <kbd className="font-mono font-normal text-muted-foreground">Alt+M</kbd>
                      </button>
                    ) : null}
                    <GenderPreview text={draftText} />
                    {renderReviewAuditPanel(draftReviewAudit, 'Kiểm tra bản nháp', detail
                      ? {
                          sourceText: detail.sourceText ?? detail.englishText ?? '',
                          targetText: draftText,
                          disabled: savingSuggestion || detailMutationLocked,
                          apply: (text) => setDraftTextWithHistory(text, { start: text.length, end: text.length }, 'replace'),
                        }
                      : undefined, lintDismissFor(draftText))}
                  </div>

                  <div className="rounded-2xl border border-border bg-card/90 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Khung tham khảo</div>
                      {semanticContextLoading ? (
                        <span className="inline-flex items-center gap-2 text-xs text-blue-700">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Đang tải phân tích AI…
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
                        Thuật ngữ / Ngữ cảnh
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
                        Bộ nhớ dịch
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
                            <div className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">Thuật ngữ</div>
                            {semanticContextLoading ? (
                              <div className="rounded-xl border border-blue-500/20 bg-blue-500/10 px-4 py-4 text-sm text-blue-700">
                                <div className="inline-flex items-center gap-2">
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                  Đang tải phân tích AI…
                                </div>
                              </div>
                            ) : (glossarySuggestions ?? []).length === 0 ? (
                              <div className="rounded-xl border border-dashed border-border px-4 py-4 text-sm text-muted-foreground">
                                Không phát hiện thuật ngữ nào khớp với bản tiếng Anh này.
                              </div>
                            ) : (
                              (glossarySuggestions ?? []).map((entry) => (
                                <div key={`editor-glossary-${entry.id}`} className="rounded-xl border border-border bg-card p-3 transition-all duration-200 hover:border-border">
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="font-semibold text-foreground">{entry.englishTerm ?? ''}</div>
                                    <div className="flex shrink-0 items-center gap-2">
                                      {entry.isLocked ? (
                                        <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-700">
                                          Khóa
                                        </span>
                                      ) : null}
                                      <button
                                        type="button"
                                        onClick={() => insertIntoDraft(entry.vietnameseTerm ?? '')}
                                        disabled={detailMutationLocked}
                                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-2 text-xs font-bold text-emerald-800 transition hover:bg-emerald-500/15 disabled:cursor-not-allowed disabled:opacity-40"
                                        aria-label={`Chèn thuật ngữ ${entry.englishTerm ?? ''}`}
                                        title={`Chèn ${entry.vietnameseTerm ?? ''} vào khung soạn thảo`}
                                      >
                                        <Plus className="h-3.5 w-3.5" />
                                        Chèn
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
                            <div className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">Ngữ cảnh vector</div>
                            {semanticContextLoading ? (
                              <div className="rounded-xl border border-blue-500/20 bg-blue-500/10 px-4 py-4 text-sm text-blue-700">
                                <div className="inline-flex items-center gap-2">
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                  Đang tải phân tích AI…
                                </div>
                              </div>
                            ) : vectorContext.length === 0 ? (
                              <div className="rounded-xl border border-dashed border-border px-4 py-4 text-sm text-muted-foreground">
                                Không tìm thấy kết quả ngữ nghĩa có độ tin cậy cao cho chuỗi này.
                              </div>
                            ) : (
                              vectorContext.slice(0, 4).map((context, index) => (
                                <div
                                  key={`editor-context-${context.memoryId}-${context.englishText || index}`}
                                  className="rounded-xl border border-border bg-card p-3 transition-all duration-200 hover:border-border"
                                >
                                  <div className="flex items-start justify-between gap-3">
                                    <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                                      Độ tương đồng {(1 - (context.distance ?? 1)).toFixed(2)}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteSemanticMemory(context.memoryId)}
                                      disabled={deletingMemoryId === context.memoryId}
                                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-500/25 bg-rose-500/10 text-rose-700 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                                      title="Xóa bộ nhớ vector"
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
                                Đang tải phân tích AI…
                              </div>
                            </div>
                          ) : translationMemory.length === 0 ? (
                            <div className="rounded-xl border border-dashed border-border px-4 py-4 text-sm text-muted-foreground">
                              Không tìm thấy kết quả ngữ nghĩa đã duyệt nào cho chuỗi này.
                            </div>
                        ) : (
                          translationMemory.map((match, index) => (
                            <div
                              key={`translation-memory-${match.translationId}-${index}`}
                              className="rounded-xl border border-border bg-card p-4 transition-all duration-200 hover:border-border"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                                  {formatPackLabel(match.dlcTag)} | Độ tương đồng {(1 - (match.distance ?? 1)).toFixed(2)}
                                </div>
                                <div className="flex items-center gap-2">
                                  {/* Exact source text only: the % pill ignores case and spacing, which is too loose to approve on. */}
                                  {match.vietnameseText?.trim() && match.englishText?.trim() === currentSourceText.trim() ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleApproveExactMemoryMatch(
                                          match.vietnameseText ?? '',
                                          `bản tham khảo ${formatPackLabel(match.dlcTag)}`,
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
                                      title="Cùng bản tiếng Anh: thêm bản dịch này làm gợi ý và duyệt luôn"
                                    >
                                      {approvingExactMatchKey === `${match.translationId}-${index}` ? (
                                        <Loader2 className="h-4 w-4 animate-spin" />
                                      ) : (
                                        <CheckCircle2 className="h-4 w-4" />
                                      )}
                                      Duyệt kết quả khớp chính xác
                                    </button>
                                  ) : null}
                                  <button
                                    type="button"
	                                    onClick={() =>
	                                      void handleApplyTranslationMemory(
	                                        match.vietnameseText ?? '',
	                                        `bản tham khảo ${formatPackLabel(match.dlcTag)}`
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
	                                    Dùng làm gợi ý
	                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteSemanticMemory(match.memoryId)}
                                    disabled={deletingMemoryId === match.memoryId}
                                    className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-rose-500/25 bg-rose-500/10 text-rose-700 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                                    title="Xóa bộ nhớ vector"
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
                              Bản dịch cộng đồng — chưa soát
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
                                    Dùng làm gợi ý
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
	                      <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Phương án tiếng Việt</div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs text-muted-foreground">
                          Ctrl+1–9 áp dụng phương án · Ctrl+Shift+S sao chép bản tiếng Anh · Alt+M chèn thẻ còn thiếu · Alt+↑/↓ dòng chưa duyệt kế tiếp
                        </span>
                        {(suggestions ?? []).some((suggestion) => getSuggestionScorePercent(suggestion) !== null) ? (
                          <button
                            type="button"
                            onClick={() => void handleClearEvaluationScores()}
                            disabled={clearingEvaluationKey !== null || evaluatingSuggestionId !== null || detailMutationLocked}
                            className={cn(compactActionButtonBase, actionButtonVariants.outline)}
                            title="Xóa điểm AI đã lưu của dòng này"
                          >
                            {clearingEvaluationKey === 'all' ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <RefreshCcw className="h-3.5 w-3.5" />
                            )}
                            Đặt lại điểm
                          </button>
                        ) : null}
                        {suggestionsLoading ? (
                          <span className="inline-flex items-center gap-2 text-xs text-blue-700">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            Đang tải gợi ý…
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
                          label: 'Thuật ngữ',
                          value: `${activeGlossaryMatches.length} khóa`,
                          description: 'Ràng buộc cứng trong prompt',
                          className: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700',
                        },
                        {
                          label: 'Bộ nhớ đã duyệt',
                          value: `${translationMemory.length} kết quả khớp`,
                          description: 'Dùng lại bản tiếng Việt tin cậy',
                          className: 'border-fuchsia-500/25 bg-fuchsia-500/10 text-fuchsia-700',
                        },
                        {
                          label: 'Vector Từ điển',
                          value: semanticContextLoading ? 'Đang tải…' : `${vectorContext.length} kết quả khớp`,
                          description: 'Tham khảo bản tiếng Anh theo ngữ nghĩa',
                          className: 'border-blue-500/25 bg-blue-500/10 text-blue-700',
                        },
                        {
                          label: 'Tham khảo chính xác',
                          value: 'Gói ngữ cảnh',
                          description: 'Giọng điệu tham khảo cùng instance',
                          className: 'border-cyan-500/25 bg-cyan-500/10 text-cyan-800',
                        },
                        {
                          label: 'Phương án',
                          value: `${displaySuggestions.length} phương án`,
                          description: 'Chấm điểm trước khi duyệt',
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
                      Đề xuất và tự động duyệt chỉ tin điểm chấm hiện hành. Điểm cũ nghĩa là phương án cần được chấm lại trước khi duyệt hoặc dùng để quyết định tự động duyệt.
                      Tham khảo từ Từ điển và từ ngôn ngữ khác chỉ để tham khảo; cần có bộ nhớ đã duyệt hoặc bằng chứng từ phương án đã chấm điểm thì tự động duyệt mới đáng tin.
                    </div>

                    <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-black uppercase tracking-wide">
                      <span className={cn(
                        'rounded-full border px-2.5 py-1',
                        reviewIssueSummary.formatIssues > 0
                          ? 'border-rose-400/35 bg-rose-500/12 text-rose-700'
                          : 'border-emerald-400/30 bg-emerald-500/10 text-emerald-700'
                      )}>
                        Lỗi định dạng {reviewIssueSummary.formatIssues}
                      </span>
                      <span className={cn(
                        'rounded-full border px-2.5 py-1',
                        reviewIssueSummary.glossaryIssues > 0
                          ? 'border-amber-400/35 bg-amber-500/12 text-amber-800'
                          : 'border-emerald-400/30 bg-emerald-500/10 text-emerald-700'
                      )}>
                        Lỗi thuật ngữ {reviewIssueSummary.glossaryIssues}
                      </span>
                      <span className="rounded-full border border-blue-400/30 bg-blue-500/10 px-2.5 py-1 text-blue-700">
                        Cảnh báo RAG {reviewIssueSummary.ragWarnings}
                      </span>
                      <span className="rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-700">
                        Đề xuất an toàn {reviewIssueSummary.safeRecommended}
                      </span>
                    </div>

                    <div className="mt-4 space-y-3">
	                      {displaySuggestions.length === 0 ? (
	                        <div className="rounded-xl border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
	                          Chưa có phương án tiếng Việt. Hãy lưu bản nháp, chạy AI hoặc dùng bộ nhớ dịch để bắt đầu tạo phương án.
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
                                      Chưa chấm điểm
                                    </span>
                                  ) : scorePercent !== null ? (
	                                    <span
	                                      className={cn(
	                                        'rounded-full border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide',
	                                        getSuggestionScoreBadgeClass(scorePercent)
	                                      )}
	                                      title={getSuggestionScoreTitle(suggestion)}
	                                    >
	                                      Điểm AI {Math.round(scorePercent)}/100
	                                    </span>
	                                  ) : null}
                                  {suggestion.isScoreStale ? (
                                    <span
                                      className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/35 bg-amber-500/12 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-amber-800"
                                      title="Điểm này do prompt/mô hình/phiên bản chấm điểm cũ tạo ra. Hãy chạy Chấm điểm lại trước khi tin dùng."
                                    >
                                      <RefreshCcw className="h-3 w-3" />
                                      Điểm cũ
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
                                      title={suggestion.ragEvidenceSummary ?? 'Độ tin cậy của bằng chứng RAG cho lần chấm điểm này.'}
                                    >
                                      <BookOpen className="h-3 w-3" />
                                      RAG {suggestion.ragTrustLevel}
                                    </span>
                                  ) : null}
                                  {suggestion.rerankUsed ? (
                                    <span
                                      className="inline-flex items-center gap-1.5 rounded-full border border-purple-400/35 bg-purple-500/12 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-purple-700"
                                      title="Đã dùng LLM cục bộ để rerank, ưu tiên các bằng chứng RAG được chọn."
                                    >
                                      Đã rerank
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
                                        reviewStateLabel === 'Sửa phương án trước'
                                          ? 'Chấm điểm sâu không sửa được lỗi cố định của phương án như chép nguyên bản tiếng Anh, phần lớn là tiếng Anh hoặc sai cú pháp được bảo vệ.'
                                          : reviewStateLabel === 'Có thể chấm điểm sâu'
                                            ? 'Dòng này còn điểm chưa chắc chắn về soát hoặc vận hành; hãy chạy Chấm điểm sâu để có điểm chậm hơn, có bật suy luận.'
                                            : undefined
                                      }
                                    >
                                      {reviewStateLabel === 'Có thể chấm điểm sâu' ? <BookOpen className="h-3 w-3" /> : null}
                                      {reviewStateLabel}
                                    </span>
                                  ) : null}
                                  {suggestion.version ? (
                                    <span className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                                      Phiên bản {suggestion.version}
                                    </span>
                                  ) : null}
	                                  {isRecommendedSuggestion ? (
	                                    <span className="rounded-full border border-amber-300/45 bg-amber-400/15 px-2.5 py-1 text-[11px] font-black uppercase tracking-wide text-amber-800 shadow-sm shadow-amber-950/30">
	                                      Đề xuất
	                                    </span>
	                                  ) : null}
	                                  {isApprovedSuggestion ? (
	                                    <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-emerald-700">
	                                      Đã duyệt
                                    </span>
                                  ) : null}
	                                  {isProcessingOption ? (
	                                    <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-400/35 bg-blue-500/12 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-blue-700">
	                                      <Loader2 className="h-3 w-3 animate-spin" />
	                                      AI đang xử lý
	                                    </span>
	                                  ) : null}
	                                  {isFailedOption ? (
	                                    <span
	                                      className="inline-flex items-center gap-1.5 rounded-full border border-rose-400/35 bg-rose-500/12 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-rose-700"
	                                      title={suggestion.errorMessage ?? 'Tạo gợi ý AI thất bại.'}
	                                    >
	                                      <AlertCircle className="h-3 w-3" />
	                                      Thất bại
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
	                                    {editingSuggestionId === suggestion.id ? 'Đang sửa' : 'Sửa'}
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
                                    {evaluatingSuggestionId === suggestion.id ? 'Đang chấm điểm…' : 'Chấm điểm'}
                                  </button>
                                  {offerDeepEvaluate ? (
                                    <button
		                                    type="button"
		                                    onClick={() => void handleEvaluateActiveOptions({ evaluationMode: 'deep', rowTimeoutMs: 600_000 })}
		                                    disabled={optionMutationLocked || detailEvaluationBusy || evaluatingSuggestionId !== null || clearingEvaluationKey !== null}
		                                    className={cn(compactActionButtonBase, actionButtonVariants.secondary)}
                                      title="Xếp hàng một lượt chấm điểm có bật suy luận (chỉ chấm) cho dòng này. Lượt này không thể tự động duyệt."
		                                  >
                                      <BookOpen className="h-4 w-4" />
                                      Chấm sâu
                                    </button>
                                  ) : null}
                                  {scorePercent !== null ? (
                                    <button
                                      type="button"
                                      onClick={() => void handleClearEvaluationScores(suggestion)}
                                      disabled={optionMutationLocked || evaluatingSuggestionId !== null || clearingEvaluationKey !== null}
                                      className={cn(compactActionButtonBase, actionButtonVariants.outline)}
                                      title="Xóa điểm AI đã lưu này"
                                    >
                                      {clearingEvaluationKey === workspaceOptionKey ? (
                                        <Loader2 className="h-4 w-4 animate-spin" />
                                      ) : (
                                        <RefreshCcw className="h-4 w-4" />
                                      )}
                                      {clearingEvaluationKey === workspaceOptionKey ? 'Đang xóa…' : 'Xóa điểm'}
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
                                          ? suggestion.autoApproveBlockedReason ?? 'Hãy xử lý các rủi ro chặn khi chấm điểm trước khi duyệt.'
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
	                                      ? 'Bỏ duyệt'
	                                      : isRecommendedSuggestion
	                                        ? 'Duyệt phương án đề xuất'
	                                        : 'Duyệt'}
	                                  </button>
	                                  <button
	                                    type="button"
	                                    onClick={() => void handleDeleteSuggestion(suggestion.id)}
	                                    disabled={isHistoryOption || optionMutationLocked || clearingEvaluationKey !== null || approvingSuggestionId !== null || deletingSuggestionId !== null}
	                                    className={cn(compactActionButtonBase, actionButtonVariants.destructive)}
                                      title={isHistoryOption ? 'Phương án lấy từ lịch sử được giữ để đối chiếu, không xóa ở đây được.' : 'Xóa phương án này'}
	                                  >
                                    {deletingSuggestionId === suggestion.id ? (
                                      <Loader2 className="h-4 w-4 animate-spin" />
                                    ) : (
                                      <Trash2 className="h-4 w-4" />
                                    )}
                                    Xóa
                                  </button>
                                </div>
                              </div>
                              {scoreCardBlockers.length > 0 ? (
                                <div className="mt-3 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs font-semibold leading-5 text-amber-900">
                                  <span className="font-black">Lý do chặn / cần soát:</span>{' '}
                                  {scoreCardBlockers.slice(0, 3).join('; ')}
                                  {scoreCardBlockers.length > 3 ? ` +${scoreCardBlockers.length - 3} lý do khác` : ''}
                                </div>
                              ) : null}
	                              <div className="mt-3 whitespace-pre-wrap break-words text-sm leading-7 text-foreground">
	                                {isProcessingOption
	                                  ? 'Gợi ý AI đang chờ hoặc đang được tạo. Bạn có thể tiếp tục sửa các dòng khác trong lúc chờ.'
	                                  : renderSourceText(suggestion.suggestedText ?? '', activeGlossaryMatches, insertIntoDraft, {
                                      glossarySide: 'target',
                                      keyPrefix: `vietnamese-option-${workspaceOptionKey}`,
                                    })}
	                              </div>
                                {suggestion.warningOverrideReason ? (
                                  <div className="mt-3 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs leading-5 text-amber-900">
                                    <span className="font-black">Đã duyệt dù có cảnh báo:</span>{' '}
                                    <span className="whitespace-pre-wrap break-words">{suggestion.warningOverrideReason}</span>
                                  </div>
                                ) : null}
                                {renderReviewAuditPanel(suggestionReviewAudit, 'Kiểm tra định dạng / thuật ngữ')}
	                              {scorePercent !== null || isSuggestionNotScored(suggestion) ? renderWhyThisScore(suggestion, splitWarnings) : null}
                                {suggestion.ragEvidenceSummary ||
                                contextCompletenessLabel ||
                                splitWarnings.qualityWarnings.length > 0 ||
                                splitWarnings.operationalWarnings.length > 0 ? (
                                  <div className="mt-3 rounded-lg border border-blue-500/20 bg-blue-500/10 px-3 py-2 text-xs leading-relaxed text-blue-700">
                                    {suggestion.ragEvidenceSummary ? (
                                      <div>
                                        <span className="font-bold">Bằng chứng RAG:</span> {suggestion.ragEvidenceSummary}
                                      </div>
                                    ) : null}
                                    {contextCompletenessLabel ? (
                                      <div className="mt-1">
                                        <span className="font-bold">Ngữ cảnh:</span> {contextCompletenessLabel}
                                      </div>
                                    ) : null}
                                    {splitWarnings.qualityWarnings.length > 0 ? (
                                      <div
                                        className="mt-1 text-amber-800"
                                        title="Cảnh báo chất lượng ảnh hưởng tới độ tin cậy và có thể chặn tự động duyệt. Tham khảo chính xác và lịch sử phương án giúp chấm điểm, nhưng cần bộ nhớ đã duyệt thì tự động duyệt mới đáng tin."
                                      >
                                        <span className="font-bold">Cảnh báo chất lượng:</span>{' '}
                                        {splitWarnings.qualityWarnings.map(formatEvidenceWarning).join(' ')}
                                      </div>
                                    ) : null}
                                    {splitWarnings.operationalWarnings.length > 0 ? (
                                      <div
                                        className="mt-1 text-slate-600"
                                        title="Cảnh báo vận hành cho biết nguồn RAG tùy chọn bị chậm hoặc không dùng được. Đây chỉ là thông tin chẩn đoán, tự chúng không làm giảm độ tin cậy."
                                      >
                                        <span className="font-bold">Cảnh báo vận hành:</span>{' '}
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
          title="Khung tác vụ AI bị lỗi"
          description="Trình quản lý tác vụ AI gặp lỗi hiển thị, nhưng trình soạn thảo của Không gian dịch vẫn dùng được."
          resetKey={`${queueSnapshot.processingCount}:${queueSnapshot.queuedCount}:${queueSnapshot.failedCount}:${queueSnapshot.completedCount}:${queueSnapshot.longRunningCount ?? 0}`}
          retryLabel="Tải lại Tác vụ AI"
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
            cancelButtonRef={bulkApproveUndoButtonRef}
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
      title="Trang Không gian dịch bị lỗi"
      description="Một thành phần của trang Không gian dịch gặp lỗi hiển thị. Thanh điều hướng bên và phần còn lại của ứng dụng vẫn dùng được."
      resetKey={resetKey}
      retryLabel="Tải lại Không gian dịch"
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
              title="Đang chuẩn bị Không gian dịch"
              description="Đang xác định phạm vi Không gian dịch và tải giao diện dịch ban đầu."
            />
          </div>
        </div>
      }
    >
      <WorkspacePageBoundary />
    </Suspense>
  );
}
