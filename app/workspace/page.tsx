'use client';

import React, { Suspense, startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Virtuoso } from 'react-virtuoso';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  CheckSquare,
  Clipboard,
  Clock3,
  Download,
  FileText,
  FolderOpen,
  Gamepad2,
  Languages,
  Loader2,
  Play,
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
import type {
  CandidateScore,
  ProjectKind,
  ResolvedWorkspaceScope,
  TranslationStatus,
  TranslationSuggestionSource,
} from '@/types';
import { normalizePronounTokens } from '@/lib/pronoun-patterns';
import { getPackDisplayName } from '@/lib/sims-reference';
import { AppErrorBoundary } from '@/components/AppErrorBoundary';
import { FindReplaceModal } from '@/components/workspace/FindReplaceModal';
import { WorkspaceEmptyState } from '@/components/workspace/WorkspaceEmptyState';
import { WorkspaceListRow } from '@/components/workspace/WorkspaceListRow';
import { WorkspaceConfirmDialog } from '@/components/workspace/WorkspaceConfirmDialog';
import { WorkspaceProgressOverlay } from '@/components/workspace/WorkspaceProgressOverlay';
import { WorkspaceScopeSelect, type WorkspaceScopeOption } from '@/components/workspace/WorkspaceScopeSelect';
import { WorkspacePackMultiSelect, type WorkspacePackMultiSelectOption } from '@/components/workspace/WorkspacePackMultiSelect';
import { useWorkspaceScope } from '@/hooks/workspace/useWorkspaceScope';
import { useWorkspaceList } from '@/hooks/workspace/useWorkspaceList';
import { useWorkspaceScreenState } from '@/hooks/workspace/useWorkspaceScreenState';
import { useWorkspaceSelection } from '@/hooks/workspace/useWorkspaceSelection';
import { useWorkspaceDetail } from '@/hooks/workspace/useWorkspaceDetail';
import { useWorkspaceSuggestions } from '@/hooks/workspace/useWorkspaceSuggestions';
import { useWorkspaceInsights } from '@/hooks/workspace/useWorkspaceInsights';
import { useWorkspaceQueueState } from '@/hooks/workspace/useWorkspaceQueueState';

type WorkspaceFilter = 'all' | TranslationStatus;

type WorkspaceListItem = {
  id: string;
  translationId: number | null;
  sourceId: string | null;
  entryKey: string;
  entryPack: string;
  sourceText: string;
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
  glossaryMatches: Array<{
    id: number;
    englishTerm: string;
    vietnameseTerm: string;
    rulesContext: string | null;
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
    cancelledCount: number;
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
  translationId: number;
  suggestedText: string;
  source: TranslationSuggestionSource;
  createdAt: string;
};

type WorkspaceSuggestionCreateResponse = {
  success: boolean;
  data?: {
    suggestion: WorkspaceSuggestion;
    created: boolean;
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
  };
  error?: { message?: string };
};

type WorkspaceSuggestionDeleteResponse = {
  success: boolean;
  data?: {
    deletedId: number;
    translationId: number;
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

const EDITOR_ID = 'admin@sims4.local';
const quickFilterOptions: WorkspaceFilter[] = ['all', 'pending', 'ai_translated', 'needs_review', 'approved'];
const EDIT_HISTORY_LIMIT = 500;

const statusMeta: Record<
  TranslationStatus,
  {
    label: string;
    badgeClassName: string;
  }
> = {
  pending: {
    label: 'Pending',
    badgeClassName: 'border-slate-600/70 bg-slate-500/10 text-slate-200',
  },
  ai_translated: {
    label: 'AI Suggested',
    badgeClassName: 'border-blue-500/30 bg-blue-500/12 text-blue-200',
  },
  human_edited: {
    label: 'Human Edited',
    badgeClassName: 'border-amber-500/30 bg-amber-500/12 text-amber-200',
  },
  approved: {
    label: 'Approved',
    badgeClassName: 'border-emerald-500/35 bg-emerald-500/12 text-emerald-200',
  },
  rejected: {
    label: 'Rejected',
    badgeClassName: 'border-rose-500/30 bg-rose-500/12 text-rose-200',
  },
  needs_review: {
    label: 'Needs Review',
    badgeClassName: 'border-orange-500/30 bg-orange-500/12 text-orange-200',
  },
};

function formatUpdatedAt(value: string): string {
  return new Date(value).toLocaleString();
}

function getErrorMessageFromPayload(payload: { error?: { message?: string } } | undefined, fallback: string): string {
  return payload?.error?.message || fallback;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function formatPackLabel(value: string | null | undefined): string {
  return getPackDisplayName(value) || value || 'BASE_GAME';
}

function renderSourceText(text: string) {
  const parts = text.split(/(\{[^}]+\}|<\/?[^>]+>)/g);

  return parts
    .filter((part) => part.length > 0)
    .map((part, index) => {
      const isTag = /^(\{[^}]+\}|<\/?[^>]+>)$/.test(part);
      return isTag ? (
        <span
          key={`source-tag-${index}`}
          className="rounded-md border border-blue-400/20 bg-blue-500/10 px-1.5 py-0.5 font-mono text-[0.95em] text-blue-100"
        >
          {part}
        </span>
      ) : (
        <span key={`source-text-${index}`}>{part}</span>
      );
    });
}

function getFilenameFromContentDisposition(headerValue: string | null, fallback: string): string {
  if (!headerValue) {
    return fallback;
  }

  const utf8Match = headerValue.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    return decodeURIComponent(utf8Match[1]);
  }

  const quotedMatch = headerValue.match(/filename="([^"]+)"/i);
  if (quotedMatch?.[1]) {
    return quotedMatch[1];
  }

  const bareMatch = headerValue.match(/filename=([^;]+)/i);
  if (bareMatch?.[1]) {
    return bareMatch[1].trim();
  }

  return fallback;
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
  const [listRefreshToken, setListRefreshToken] = useState(0);
  const [detailRefreshToken, setDetailRefreshToken] = useState(0);
  const [suggestionsRefreshToken, setSuggestionsRefreshToken] = useState(0);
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
    clearFilters,
    searchQuery,
    setSearchQuery,
    deferredSearchQuery,
    isEmptyModScope,
    scopeKey,
  } = useWorkspaceScope();
  const {
    items,
    setItems,
    totalItems,
    scopeTotal,
    emptyReason,
    resolvedScope,
    hasMore,
    listLoading,
    listState,
    listError,
    loadMore,
    removeItem,
    removeItems,
    markProcessing,
    clearProcessing,
    replaceItem,
    processingIds: optimisticProcessingIds,
  } = useWorkspaceList({
    projectId: selectedProjectId,
    fileId: selectedFileId,
    packs: workspaceKind === 'vanilla' ? selectedPackKeys : undefined,
    status: statusFilter,
    search: deferredSearchQuery,
    refreshToken: listRefreshToken,
    limit: 100,
  });
  const {
    processingIds: queuedProcessingIds,
    queueSnapshot,
    resumePolling: resumeQueuePolling,
  } = useWorkspaceQueueState();
  const queuedProcessingRowIds = useMemo(
    () => queuedProcessingIds.map((id) => `target:${id}`),
    [queuedProcessingIds]
  );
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
  } = useWorkspaceSelection<WorkspaceListItem>({
    items,
    processingIds,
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
  const [pendingTextOverrides, setPendingTextOverrides] = useState<Record<string, string>>({});
  const [historyStack, setHistoryStack] = useState<WorkspaceEditOperation[]>([]);
  const [futureStack, setFutureStack] = useState<WorkspaceEditOperation[]>([]);
  const [replaceModalOpen, setReplaceModalOpen] = useState(false);
  const [replaceFindWhat, setReplaceFindWhat] = useState('');
  const [replaceWithValue, setReplaceWithValue] = useState('');
  const [replaceMatchCase, setReplaceMatchCase] = useState(false);
  const [replacingAll, setReplacingAll] = useState(false);
  const {
    suggestions,
    suggestionsLoading,
    suggestionsError,
  } = useWorkspaceSuggestions({
    selectedId,
    refreshToken: suggestionsRefreshToken,
  });
  const {
    glossarySuggestions,
    glossarySuggestionsLoading,
    glossarySuggestionsError,
  } = useWorkspaceInsights({
    detail: useMemo(
      () =>
        detail
          ? {
              englishText: detail.sourceText,
              projectId: detail.projectId,
              glossaryMatches: detail.glossaryMatches,
            }
          : null,
      [detail]
    ),
    refreshToken: detailRefreshToken,
  });
  const [activeInsightTab, setActiveInsightTab] = useState<InsightTab>('glossary');
  const [unapproving, setUnapproving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [exportingStbl, setExportingStbl] = useState(false);
  const [singleEvaluating, setSingleEvaluating] = useState(false);
  const [bulkApproving, setBulkApproving] = useState(false);
  const [bulkEvaluating, setBulkEvaluating] = useState(false);
  const [bulkBatchTranslating, setBulkBatchTranslating] = useState(false);
  const [bulkUnapproving, setBulkUnapproving] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [savingSuggestion, setSavingSuggestion] = useState(false);
  const [approvingSuggestionId, setApprovingSuggestionId] = useState<number | null>(null);
  const [deletingSuggestionId, setDeletingSuggestionId] = useState<number | null>(null);
  const [deletingMemoryId, setDeletingMemoryId] = useState<number | null>(null);
  const [cancellingQueue, setCancellingQueue] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState<WorkspaceConfirmDialogState>(null);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [allWorkspaceSelected, setAllWorkspaceSelected] = useState(false);
  const [progressToast, setProgressToast] = useState<ProgressToastState | null>(null);
  const [syncingWorkspaceFromDictionary, setSyncingWorkspaceFromDictionary] = useState(false);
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
  const itemsRef = useRef<WorkspaceListItem[]>([]);
  const selectedIdRef = useRef<string | null>(null);
  const detailRef = useRef<WorkspaceDetail | null>(null);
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
  const activeFile = useMemo(
    () => fileOptions.find((option) => option.id === selectedFileId) ?? null,
    [fileOptions, selectedFileId]
  );
  const activeScopeLabel = useMemo(() => {
    if (workspaceKind !== 'vanilla') {
      return activeFile?.title ?? 'No active file';
    }
    if (selectedPackKeys.length === 0) {
      return 'No packs selected';
    }
    if (selectedPackKeys.length === fileOptions.length) {
      return 'All Dictionary Packs';
    }
    if (selectedPackKeys.length === 1) {
      return formatPackLabel(selectedPackKeys[0]);
    }
    return `${selectedPackKeys.length} Dictionary Packs`;
  }, [activeFile?.title, fileOptions.length, selectedPackKeys, workspaceKind]);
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
  const vanillaPackOptions = useMemo<WorkspacePackMultiSelectOption[]>(
    () =>
      fileOptions.map((option) => ({
        id: option.sourceScopeKey,
        label: formatPackLabel(option.sourceScopeKey),
        description: option.sourceScopeKey === 'BASE_GAME' ? 'Core source strings' : option.sourceScopeKey,
        icon: <Gamepad2 className="h-4 w-4" />,
      })),
    [fileOptions]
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

  const visibleItems = items;
  const processingIdSet = useMemo(() => new Set(processingIds), [processingIds]);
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
  const selectedEvaluableIds = useMemo(
    () =>
      selectedRows
        .filter((item) => item.translationId !== null && !processingIdSet.has(item.id) && item.status !== 'approved')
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
  const canSelectAcrossWorkspace =
    allVisibleSelected && !allWorkspaceSelected && totalItems > selectableVisibleItemIds.length;
  const visibleStart = totalItems === 0 ? 0 : 1;
  const visibleEnd = items.length;
  const canUndo = historyStack.length > 0;
  const canRedo = futureStack.length > 0;
  const replacePreviewMatches = useMemo(() => {
    const needle = replaceFindWhat.trim();
    if (!needle) {
      return 0;
    }

    const expression = new RegExp(escapeRegExp(needle), replaceMatchCase ? 'g' : 'gi');
    return items.reduce((totalMatches, item) => {
      const matches = item.vietnameseText.match(expression);
      return totalMatches + (matches?.length ?? 0);
    }, 0);
  }, [items, replaceFindWhat, replaceMatchCase]);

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
    pendingTextOverridesRef.current = pendingTextOverrides;
  }, [pendingTextOverrides]);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  useEffect(() => {
    detailRef.current = detail as WorkspaceDetail | null;
  }, [detail]);

  useEffect(() => {
    listLoadingRef.current = listLoading;
  }, [listLoading]);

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

    const inFlight = queueSnapshot.totalActive + queueSnapshot.totalWaiting;
    const remainingTracked = currentToast.trackedIds.filter((id) => processingIdSet.has(id)).length;
    const completed = Math.max(0, currentToast.total - remainingTracked);
    const hasSeenQueue = currentToast.hasSeenQueue || inFlight > 0;

    if (hasSeenQueue && inFlight === 0) {
      setProgressToast(null);
      setSelectedIds([]);
      setAllWorkspaceSelected(false);
      setSuccessMessage(`AI processing finished: ${currentToast.total}/${currentToast.total} completed.`);
      refreshWorkspaceData({ list: true, detail: true, suggestions: true });
      return;
    }

    setProgressToast({
      ...currentToast,
      completed,
      active: queueSnapshot.totalActive,
      pending: queueSnapshot.totalWaiting,
      failed: 0,
      hasSeenQueue,
    });
  }, [processingIdSet, queueSnapshot, refreshWorkspaceData, setSelectedIds]);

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
      setDraftText(nextSelectedText);
      setSaveState('idle');
    }
  }, [setDetail, setItems]);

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
    setDraftText('');
    setSaveState('idle');
    setDetailRefreshToken((current) => current + 1);
  };

  const clearSelection = useCallback(() => {
    setAllWorkspaceSelected(false);
    clearSelectionState();
  }, [clearSelectionState]);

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

  const queueEvaluationJobs = async (translationIds: number[]) => {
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
        },
        body: JSON.stringify({ translationIds: queueableIds }),
      });

      const payload = await readJsonResponse<WorkspaceEvaluateResponse>(response, '/api/workspace/evaluate');
      if (!response.ok || !payload.success || !payload.data) {
        clearProcessing(trackedRowIds);
        throw new Error(getErrorMessageFromPayload(payload, 'Failed to queue AI evaluation jobs'));
      }

      if (payload.data.queuedCount > 0) {
      setProgressToast({
        visible: true,
        total: payload.data.queuedCount,
        completed: 0,
        active: payload.data.queuedCount,
          pending: queueSnapshot.totalWaiting,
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
      setProgressToast({
        visible: true,
        total: batchData.acceptedCount,
        completed: 0,
        active: batchData.acceptedCount,
          pending: queueSnapshot.totalWaiting,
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

  const handleSaveSuggestion = async () => {
    if (!detail || !selectedId || savingSuggestion) return;

    const suggestedText = draftText.trim();
    if (!suggestedText) {
      setErrorMessage('Type a draft suggestion before saving.');
      return;
    }

    setSavingSuggestion(true);
    setSaveState('saving');
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const result = await createSuggestion('human', suggestedText);
      if (detail.translationId === null) {
        promoteSourceRowToTarget(selectedId, result.suggestion.translationId);
      }
      setDraftText('');
      if (detail.translationId !== null) {
        refreshSuggestions();
      }
      setSaveState('saved');
      setSuccessMessage(result.created ? 'Suggestion saved.' : 'This suggestion already exists.');
      window.setTimeout(() => {
        setSaveState((current) => (current === 'saved' ? 'idle' : current));
      }, 1000);
    } catch (error) {
      setSaveState('error');
      setErrorMessage(error instanceof Error ? error.message : 'Failed to save suggestion');
    } finally {
      setSavingSuggestion(false);
    }
  };

  const handleApproveSuggestion = async (suggestionId: number) => {
    if (!detail || !selectedId || approvingSuggestionId !== null) return;

    setApprovingSuggestionId(suggestionId);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const response = await fetch(`/api/workspace/suggestions/${suggestionId}/approve`, {
        method: 'POST',
        headers: {
          'x-editor-id': EDITOR_ID,
        },
      });
      const payload = await readJsonResponse<WorkspaceSuggestionApproveResponse>(
        response,
        `/api/workspace/suggestions/${suggestionId}/approve`
      );

      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(getErrorMessageFromPayload(payload, 'Failed to approve suggestion'));
      }

      refreshWorkspaceData({ list: true, detail: true, suggestions: true });
      setSuccessMessage('Suggestion approved and indexed for semantic memory.');
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to approve suggestion');
    } finally {
      setApprovingSuggestionId(null);
    }
  };

  const handleDeleteSuggestion = async (suggestionId: number) => {
    if (!detail || deletingSuggestionId !== null) return;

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
    if (!detail || !selectedId || unapproving || detail.status !== 'approved') return;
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
      applySingleStatusChange(selectedId, 'needs_review', updatedData.version, updatedData.updatedAt, 'unapprove');
      setSuccessMessage(`Moved ${detail.stringKey || detail.instanceId} back to Needs Review.`);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to unapprove translation');
    } finally {
      setUnapproving(false);
    }
  };

  const handleDelete = async () => {
    if (!detail || !selectedId || deleting || processingIdSet.has(selectedId)) return;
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

  const handleExportStbl = async () => {
    if (!selectedFileId || exportingStbl) {
      return;
    }

    setExportingStbl(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const response = await fetch(`/api/workspace/export?file_id=${encodeURIComponent(selectedFileId)}`, {
        method: 'GET',
      });

      if (!response.ok) {
        const contentType = response.headers.get('content-type') ?? '';
        if (contentType.toLowerCase().includes('application/json')) {
          const payload = await readJsonResponse<{ error?: { message?: string } }>(
            response,
            '/api/workspace/export'
          );
          throw new Error(getErrorMessageFromPayload(payload, 'Failed to export STBL.'));
        }

        throw new Error('Failed to export STBL.');
      }

      const blob = await response.blob();
      const downloadUrl = window.URL.createObjectURL(blob);
      const filename = getFilenameFromContentDisposition(
        response.headers.get('content-disposition'),
        `${activeFile?.slug ?? 'translated_strings'}.stbl`
      );

      const anchor = document.createElement('a');
      anchor.href = downloadUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.URL.revokeObjectURL(downloadUrl);

      setSuccessMessage(`Exported STBL for ${activeFile?.title ?? 'current workspace file'}.`);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to export STBL.');
    } finally {
      setExportingStbl(false);
    }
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

  const handleReplaceAll = () => {
    const needle = replaceFindWhat.trim();
    if (!needle) {
      setErrorMessage('Enter text in "Find what" before running Replace All.');
      return;
    }

    const expression = new RegExp(escapeRegExp(needle), replaceMatchCase ? 'g' : 'gi');
    const changes: WorkspaceTextChange[] = [];

    for (const item of itemsRef.current) {
      const currentText = item.vietnameseText;
      const nextText = currentText.replace(expression, replaceWithValue);
      if (nextText !== currentText) {
        changes.push({
          id: item.id,
          previous: currentText,
          next: nextText,
        });
      }
    }

    if (changes.length === 0) {
      setErrorMessage('No matches found in the currently loaded rows.');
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
      setSuccessMessage(`Replaced ${changes.length} row${changes.length === 1 ? '' : 's'} in the loaded workspace.`);
      setReplaceModalOpen(false);
    } finally {
      setReplacingAll(false);
    }
  };

  const handleRunAiEvaluation = async () => {
    if (allWorkspaceSelected) {
      setErrorMessage('Select-all across workspace currently supports bulk delete only.');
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
      setSuccessMessage(
        result.queuedCount > 0
          ? `Queued ${result.queuedCount} AI evaluation jobs out of ${result.eligibleCount} eligible selections.`
          : 'No new AI evaluation jobs were queued for the selected rows.'
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to queue AI evaluation jobs');
    } finally {
      setBulkEvaluating(false);
    }
  };

  const handleBatchAiTranslate = async () => {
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
    if (!detail || !selectedId || singleEvaluating || isDetailProcessing) return;

    markProcessing([selectedId]);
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
          'x-editor-id': EDITOR_ID,
        },
        }
      );
      const payload = await readJsonResponse<WorkspaceSuggestionCreateResponse>(
        response,
        `/api/workspace/strings/${selectedId}/generate-ai-suggestion`
      );

      if (!response.ok || !payload.success || !payload.data) {
        throw new Error(getErrorMessageFromPayload(payload, 'Failed to generate AI suggestion'));
      }

      if (detail.translationId === null) {
        setSelectedId(`target:${payload.data.suggestion.translationId}`);
        refreshWorkspaceData({ list: true, detail: true, suggestions: true });
      }
      refreshSuggestions();
      setSuccessMessage(
        payload.data.created
          ? `Generated an AI suggestion for ${detail.stringKey || detail.instanceId}.`
          : 'This AI suggestion already exists for the current string.'
      );
    } catch (error) {
      clearProcessing([selectedId]);
      setErrorMessage(error instanceof Error ? error.message : 'Failed to generate AI suggestion');
    } finally {
      clearProcessing([selectedId]);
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
      setSuccessMessage(
        payload.data.skippedCount > 0
          ? `Approved ${payload.data.approvedCount} strings. ${payload.data.skippedCount} skipped.`
          : `Approved ${payload.data.approvedCount} strings successfully.`
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Failed to bulk approve translations');
    } finally {
      setBulkApproving(false);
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
    if (cancellingQueue || queueSnapshot.totalWaiting <= 0) return;

    setConfirmDialog({
      action: 'cancel-remaining',
      title: 'Cancel remaining queued jobs?',
      description: 'This will remove the pending AI jobs that have not started yet.',
      confirmLabel: 'Cancel Jobs',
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
    if (!detail || processingIdSet.has(detail.id)) return;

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

        refreshSuggestions();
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
        removeItemAndAdvance(deletedRowId);
        setSelectedIds((current) => current.filter((id) => id !== deletedRowId));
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

        setSuccessMessage(`Cancelled ${payload.data.cancelledCount} pending jobs.`);
        setConfirmDialog(null);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Failed to cancel pending jobs');
      } finally {
        setCancellingQueue(false);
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
      const isMod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      const target = event.target as HTMLElement | null;
      const isEditableTarget =
        !!target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      const inFindReplaceModal = Boolean(target?.closest('[data-find-replace-modal="true"]'));

      if (event.key === 'Escape' && replaceModalOpen && !replacingAll) {
        event.preventDefault();
        closeFindReplaceModal();
        return;
      }

      if (!isMod) {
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
  }, [replaceModalOpen, replacingAll, closeFindReplaceModal, handleRedo, handleUndo, openFindReplaceModal]);

  const progressPercentage = progressToast?.total
    ? ((progressToast.completed + progressToast.failed) / progressToast.total) * 100
    : 0;
  const activeErrorMessage = errorMessage ?? optionsError ?? listError;
  const showBulkBar = selectedCount > 0;
  const workspaceScreenState = useWorkspaceScreenState({
    optionsLoading,
    optionsError,
    listError,
    isEmptyModScope,
    selectedProjectId,
    selectedFileId,
    syncingWorkspace: syncingWorkspaceFromDictionary,
    listState,
    emptyReason,
  });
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

  return (
    <div className="min-h-screen bg-zinc-950 px-4 py-4 text-zinc-100 md:px-6">
      <div className="mx-auto flex max-w-[1800px] flex-col gap-4">
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/80 px-5 py-4 shadow-2xl shadow-black/20">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
            <div>
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.24em] text-zinc-500">
                <CheckSquare className="h-4 w-4 text-blue-400" />
                Translator Workspace
              </div>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-white">Sims 4 Localization Workspace</h1>
              <p className="mt-2 max-w-3xl text-sm text-zinc-400">
                Review AI drafts, apply terminology rules, and approve strings for export-ready STBL generation.
              </p>
            </div>

            <div className="flex flex-col gap-3 md:flex-row">
              <WorkspaceScopeSelect
                value={workspaceKind}
                options={workspaceKindOptions}
                placeholder="Select workspace kind"
                leadingIcon={<BookOpen className="h-4 w-4" />}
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
                  onChange={(nextValues) => {
                    clearSelection();
                    setHistoryStack([]);
                    setFutureStack([]);
                    setPendingTextOverrides({});
                    setReplaceModalOpen(false);
                    setSelectedPackKeys(nextValues);
                  }}
                />
              ) : (
                <>
                  <WorkspaceScopeSelect
                    value={selectedProjectId}
                    options={modProjectOptions}
                    placeholder={optionsLoading ? 'Loading projects...' : 'Select project'}
                    leadingIcon={<Puzzle className="h-4 w-4" />}
                    disabled={optionsLoading || modProjectOptions.length === 0}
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
                    onChange={(nextValue) => {
                      clearSelection();
                      setHistoryStack([]);
                      setFutureStack([]);
                      setPendingTextOverrides({});
                      setReplaceModalOpen(false);
                      setSelectedFileId(nextValue);
                    }}
                  />
                </>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={!canUndo}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-3 text-sm font-bold text-zinc-100 transition hover:-translate-y-0.5 hover:border-zinc-600 hover:bg-zinc-900 disabled:cursor-not-allowed disabled:opacity-50"
                  title="Undo (Ctrl+Z)"
                >
                  <Undo2 className="h-4 w-4" />
                  Undo
                </button>

                <button
                  type="button"
                  onClick={handleRedo}
                  disabled={!canRedo}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-3 text-sm font-bold text-zinc-100 transition hover:-translate-y-0.5 hover:border-zinc-600 hover:bg-zinc-900 disabled:cursor-not-allowed disabled:opacity-50"
                  title="Redo (Ctrl+Y / Ctrl+Shift+Z)"
                >
                  <Redo2 className="h-4 w-4" />
                  Redo
                </button>

                <button
                  type="button"
                  onClick={openFindReplaceModal}
                  disabled={listLoading || items.length === 0}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-blue-500/30 bg-blue-500/12 px-3 py-3 text-sm font-bold text-blue-100 transition hover:-translate-y-0.5 hover:bg-blue-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                  title="Find & Replace (Ctrl+H or Ctrl+F)"
                >
                  <Search className="h-4 w-4" />
                  Find & Replace
                </button>

                <button
                  type="button"
                  onClick={() => void handleExportStbl()}
                  disabled={!selectedFileId || exportingStbl || listLoading}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/12 px-4 py-3 text-sm font-bold text-emerald-100 transition hover:-translate-y-0.5 hover:bg-emerald-500/18 disabled:cursor-not-allowed disabled:opacity-50"
                  title="Download approved translations as an STBL file"
                >
                  {exportingStbl ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                  {exportingStbl ? 'Exporting STBL...' : 'Export STBL'}
                </button>
              </div>
            </div>
          </div>
        </div>

        <FindReplaceModal
          isOpen={replaceModalOpen}
          findWhat={replaceFindWhat}
          replaceWith={replaceWithValue}
          matchCase={replaceMatchCase}
          replacing={replacingAll}
          previewMatches={replacePreviewMatches}
          onFindWhatChange={setReplaceFindWhat}
          onReplaceWithChange={setReplaceWithValue}
          onMatchCaseChange={setReplaceMatchCase}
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
            (confirmDialog?.action === 'bulk-delete' && bulkDeleting)
          )}
          tone={confirmDialog?.tone}
          onCancel={() => {
            if (!deletingSuggestionId && !deleting && !cancellingQueue && !bulkDeleting) {
              setConfirmDialog(null);
            }
          }}
          onConfirm={() => void handleConfirmDialog()}
        />

        <AnimatePresence>
          {activeErrorMessage ? (
            <motion.div
              key="error-message"
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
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
              className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200"
            >
              {successMessage}
            </motion.div>
          ) : null}
        </AnimatePresence>

        <AnimatePresence>
          {progressToast?.visible ? (
            <motion.div
              key="progress-toast"
              initial={{ opacity: 0, y: 100 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 80 }}
              className="pointer-events-none fixed bottom-6 right-6 z-50 w-[360px]"
            >
              <div className="pointer-events-auto rounded-2xl border border-blue-400/25 bg-zinc-950/80 p-4 text-zinc-100 shadow-2xl shadow-blue-950/30 backdrop-blur-xl">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-bold uppercase tracking-[0.22em] text-blue-300">AI Processing</div>
                  <div className="mt-1 text-sm font-semibold text-zinc-100">
                    {progressToast.completed}/{progressToast.total} completed
                  </div>
                </div>
                <div className="flex items-center gap-2 text-xs text-zinc-400">
                  <Loader2 className="h-4 w-4 animate-spin text-blue-300" />
                  {progressToast.active + progressToast.pending} in queue
                </div>
              </div>
              <div className="mt-4 h-2 overflow-hidden rounded-full bg-zinc-800">
                <motion.div
                  className="h-full rounded-full bg-gradient-to-r from-blue-400 to-emerald-400"
                  animate={{ width: `${progressPercentage}%` }}
                  transition={{ duration: 0.35, ease: 'easeOut' }}
                />
              </div>
              <div className="mt-3 text-xs text-zinc-400">
                {progressToast.failed > 0
                  ? `${progressToast.failed} failed. Completed rows will refresh automatically.`
                  : 'Jobs are running in the background. You can keep translating while they finish.'}
              </div>
              <div className="mt-3 flex items-center justify-end">
                <button
                  type="button"
                  onClick={() => void handleCancelRemaining()}
                  disabled={cancellingQueue || queueSnapshot.totalWaiting <= 0}
                  className="inline-flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/12 px-3 py-1.5 text-xs font-bold uppercase tracking-wide text-rose-200 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {cancellingQueue ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <AlertCircle className="h-3.5 w-3.5" />}
                  {cancellingQueue ? 'Stopping...' : 'Stop Remaining'}
                </button>
              </div>
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>

        <AppErrorBoundary
          title="Error loading workspace"
          description="This workspace section hit a rendering error. Sidebar navigation and the rest of the app should remain usable."
        >
        {workspaceScreenState === 'empty_mod_scope' ? (
          <WorkspaceEmptyState
            title="No Custom Mod Projects Yet"
            description="The Workspace is ready for mod translations, but there are no custom mod projects to open yet. Create one in the Projects page, then come back here to translate its strings."
            icon={<BookOpen className="h-10 w-10 text-zinc-600" />}
            actions={[
              {
                label: 'Go to Projects',
                href: '/projects',
                icon: <CheckSquare className="h-4 w-4" />,
              },
            ]}
          />
        ) : null}

        {workspaceScreenState === 'loading' || workspaceScreenState === 'scope_unresolved' ? (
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
            icon={<AlertCircle className="h-10 w-10 text-rose-400" />}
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
                <div className="w-full max-w-xl rounded-xl border border-zinc-800 bg-zinc-950/60 p-4 text-left">
                  {workspaceScopeDebug.headline ? (
                    <p className="mb-3 text-sm font-semibold text-amber-300">{workspaceScopeDebug.headline}</p>
                  ) : null}
                  <div className="grid gap-2 text-xs text-zinc-300 sm:grid-cols-2">
                    <div>
                      <span className="text-zinc-500">Project:</span> {workspaceScopeDebug.projectName}
                    </div>
                    <div>
                      <span className="text-zinc-500">File:</span> {workspaceScopeDebug.fileTitle}
                    </div>
                    <div>
                      <span className="text-zinc-500">Scope rows:</span> {workspaceScopeDebug.projectedRows}
                    </div>
                    <div>
                      <span className="text-zinc-500">Visible rows:</span> {workspaceScopeDebug.filteredRows}
                    </div>
                    {workspaceKind === 'vanilla' ? (
                      <div>
                        <span className="text-zinc-500">Source rows:</span> {workspaceScopeDebug.sourceRows}
                      </div>
                    ) : null}
                    <div>
                      <span className="text-zinc-500">Scope key:</span> {workspaceScopeDebug.resolvedScope?.sourceScopeKey ?? 'Unknown'}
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
                        clearSelection();
                        clearFilters();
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
        <div className="flex flex-col gap-4 xl:flex-row">
          <section className="flex h-[calc(100vh-10rem)] min-h-[560px] flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/80 shadow-2xl shadow-black/20 xl:w-[420px] xl:min-w-[420px]">
            <div className="border-b border-zinc-800 px-4 py-4">
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold uppercase tracking-[0.22em] text-zinc-500">String List</div>
                    <div className="mt-1 text-sm font-semibold text-zinc-200">{activeScopeLabel}</div>
                  </div>
                  <div className="flex items-center gap-4">
                    <label className="flex items-center gap-2 rounded-full border border-zinc-800 bg-zinc-950 px-3 py-1 text-xs font-semibold text-zinc-400">
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={toggleSelectAllVisible}
                        className="h-3.5 w-3.5 rounded border-zinc-700 bg-zinc-900 text-blue-400 focus:ring-blue-400"
                      />
                      Select All
                    </label>
                    <div className="rounded-full border border-zinc-800 bg-zinc-950 px-3 py-1 text-xs font-semibold text-zinc-400">
                      {items.length} visible / {totalItems} total
                    </div>
                  </div>
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    {quickFilterOptions.map((status) => {
                      const active = statusFilter === status;
                      return (
                        <button
                          key={status}
                          type="button"
                          onClick={() => {
                            clearSelection();
                            setStatusFilter(status);
                          }}
                          className={cn(
                            'rounded-full border px-3 py-1.5 text-xs font-bold uppercase tracking-wide transition',
                            active
                              ? 'border-blue-500/40 bg-blue-500/15 text-blue-100 shadow-[0_0_0_1px_rgba(59,130,246,0.12)]'
                              : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                          )}
                        >
                          {status === 'all' ? 'All' : statusMeta[status].label}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(event) => {
                      clearSelection();
                      setSearchQuery(event.target.value);
                    }}
                    placeholder="Search key, Source Text, or Vietnamese target across selected packs..."
                    className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-blue-500/50 focus:outline-none"
                  />
                </div>
                {canSelectAcrossWorkspace ? (
                  <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 px-3 py-2 text-xs text-blue-100">
                    All {selectableVisibleItemIds.length} items on this page are selected.
                    <button
                      type="button"
                      onClick={selectAllAcrossWorkspace}
                      className="ml-2 inline-flex items-center rounded-md border border-blue-300/40 bg-blue-400/20 px-2 py-1 font-semibold text-blue-50 transition hover:bg-blue-400/30"
                    >
                      Select all {totalItems} items in Workspace
                    </button>
                  </div>
                ) : null}
                {allWorkspaceSelected ? (
                  <div className="rounded-xl border border-rose-500/25 bg-rose-500/10 px-3 py-2 text-xs text-rose-100">
                    All {totalItems} items in this workspace scope are selected.
                  </div>
                ) : null}
              </div>
            </div>

            <motion.div layoutScroll className="flex-1 overflow-y-auto px-3 py-3 pb-28 select-none">
              {listLoading ? (
                <div className="flex h-full items-center justify-center text-sm text-zinc-400">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Loading strings...
                </div>
              ) : items.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-sm text-zinc-500">
                  <FileText className="h-8 w-8 text-zinc-700" />
                  No strings match the current file/status filter.
                </div>
              ) : (
                <Virtuoso
                  className="h-full"
                  data={visibleItems}
                  endReached={() => {
                    if (hasMore) {
                      void loadMore();
                    }
                  }}
                  increaseViewportBy={{ top: 600, bottom: 1200 }}
                  overscan={{ main: 600, reverse: 200 }}
                  itemContent={(index, item) => {
                    const rowIsProcessing = processingIdSet.has(item.id);
                    const rowIsUnsaved = pendingTextOverrides[item.id] !== undefined;

                    return (
                      <div className="pb-2">
                        <WorkspaceListRow
                          item={item}
                          index={index}
                          isActive={selectedId === item.id}
                          isSelected={selectedIdSet.has(item.id)}
                          isProcessing={rowIsProcessing}
                          hasSuggestions={Boolean(item.aiSuggestion?.trim() || item.vietnameseText?.trim())}
                          isUnsaved={rowIsUnsaved}
                          onRowSelect={handleInteraction}
                          onRowToggleSelect={handleCheckboxInteraction}
                          onCopyInstanceId={handleCopyInstanceId}
                        />
                      </div>
                    );
                  }}
                />
              )}
            </motion.div>

            <AnimatePresence>
              {showBulkBar ? (
                <motion.div
                  key="bulk-bar"
                  initial={{ opacity: 0, y: 24, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 24, scale: 0.98 }}
                  transition={{ type: 'spring', stiffness: 260, damping: 24 }}
                  className="pointer-events-none fixed bottom-8 left-1/2 z-[60] w-max max-w-[95vw] -translate-x-1/2 px-2 md:max-w-4xl"
                >
                  <motion.div
                    className="pointer-events-auto rounded-2xl border border-zinc-700/80 bg-zinc-900/85 px-5 py-4 shadow-2xl shadow-black/40 backdrop-blur-xl"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 8 }}
                    transition={{ duration: 0.18 }}
                  >
                    <motion.div className="w-full">
                      <div className="flex flex-wrap items-center justify-between gap-4">
                        <motion.div
                          key={`selected-count-${selectedCount}-${allWorkspaceSelected ? 'workspace' : 'page'}`}
                          initial={{ opacity: 0.6, scale: 0.92 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0.6, scale: 0.92 }}
                          transition={{ duration: 0.22, ease: 'easeOut' }}
                          className="shrink-0 rounded-full border border-zinc-700/80 bg-zinc-900/80 px-3 py-1.5 text-sm font-semibold text-zinc-100 whitespace-nowrap"
                        >
                          {allWorkspaceSelected ? `All ${selectedCount} selected` : `${selectedCount} selected`}
                        </motion.div>
                        <motion.div
                          className="flex flex-wrap items-center justify-end gap-4"
                          initial={{ opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: 8 }}
                          transition={{ duration: 0.18, delay: 0.04 }}
                        >
                          <button
                            type="button"
                            onClick={clearSelection}
                            className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-zinc-700 bg-zinc-950/70 px-3 py-2 text-sm font-semibold text-zinc-300 transition hover:border-zinc-600 hover:text-zinc-100"
                            title="Clear current selection"
                          >
                            <X className="h-4 w-4" />
                            Clear Selection
                          </button>
                          <motion.button
                            layout
                            type="button"
                            onClick={() => void handleBulkApprove()}
                            disabled={allWorkspaceSelected || bulkApproving || selectedApprovableIds.length === 0}
                            className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-emerald-400/30 bg-emerald-500/85 px-3 py-2 text-sm font-bold text-zinc-950 transition hover:-translate-y-0.5 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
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
                              className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-amber-400/35 bg-amber-500/12 px-3 py-2 text-sm font-bold text-amber-200 transition hover:-translate-y-0.5 hover:bg-amber-500/18 disabled:cursor-not-allowed disabled:opacity-50"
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
                            disabled={allWorkspaceSelected || bulkEvaluating || selectedEvaluableIds.length === 0}
                            className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-indigo-400/30 bg-indigo-500/85 px-3 py-2 text-sm font-bold text-white transition hover:-translate-y-0.5 hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-50"
                            title="Run AI Evaluation"
                          >
                            {bulkEvaluating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                            <span>{bulkEvaluating ? 'Queueing...' : 'Run AI Evaluation'}</span>
                          </motion.button>
                          <motion.button
                            layout
                            type="button"
                            onClick={() => void handleBatchAiTranslate()}
                            disabled={bulkBatchTranslating || selectedBatchTranslatableIds.length === 0}
                            className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-fuchsia-400/30 bg-fuchsia-500/85 px-3 py-2 text-sm font-bold text-white transition hover:-translate-y-0.5 hover:bg-fuchsia-400 disabled:cursor-not-allowed disabled:opacity-50"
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
                            className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-rose-500/30 bg-rose-500/12 px-3 py-2 text-sm font-bold text-rose-200 transition hover:-translate-y-0.5 hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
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

            <div className="sticky bottom-0 z-20 flex w-full flex-col gap-3 border-t border-zinc-800 bg-zinc-900/90 px-4 py-3 text-sm text-zinc-400 backdrop-blur-xl md:flex-row md:items-center md:justify-between">
              <div className="flex flex-wrap items-center gap-4">
                <div className="text-sm text-zinc-400">
                  Showing <span className="font-semibold text-zinc-200">{visibleStart}</span> to{' '}
                  <span className="font-semibold text-zinc-200">{visibleEnd}</span> of{' '}
                  <span className="font-semibold text-zinc-200">{totalItems}</span> results
                </div>
              </div>

              <div className="flex items-center justify-end gap-3">
                <div className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm font-semibold text-zinc-200">
                  {hasMore ? 'Scroll to load more' : 'All matching rows loaded'}
                </div>
              </div>
            </div>
          </section>

          <section className="hidden">
            <div className="border-b border-zinc-800 px-5 py-4">
              <div className="text-xs font-bold uppercase tracking-[0.22em] text-zinc-500">Context</div>
              <div className="mt-1 text-sm font-semibold text-zinc-200">
                {detail ? `${detail.projectName || 'Workspace'} / ${detail.fileTitle || detail.fileSlug || 'File'}` : 'Select a string'}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-5">
              {detailLoading ? (
                <div className="space-y-4" aria-live="polite" aria-busy="true">
                  <div className="rounded-2xl border border-zinc-800 bg-zinc-950/80 p-4">
                    <div className="h-3 w-28 animate-pulse rounded-full bg-zinc-800" />
                    <div className="mt-4 space-y-3">
                      <div className="h-6 w-full animate-pulse rounded-lg bg-zinc-800" />
                      <div className="h-6 w-11/12 animate-pulse rounded-lg bg-zinc-800" />
                      <div className="h-6 w-3/4 animate-pulse rounded-lg bg-zinc-800" />
                    </div>
                  </div>
                  <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4">
                    <div className="h-3 w-24 animate-pulse rounded-full bg-zinc-800" />
                    <div className="mt-4 space-y-3">
                      <div className="h-16 w-full animate-pulse rounded-xl bg-zinc-800" />
                      <div className="h-16 w-full animate-pulse rounded-xl bg-zinc-800" />
                    </div>
                  </div>
                </div>
              ) : detailErrorMessage ? (
                <div className="flex h-full items-center justify-center">
                  <div className="w-full max-w-md rounded-2xl border border-rose-500/25 bg-rose-500/10 p-5 text-center">
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-rose-500/30 bg-rose-500/10">
                      <AlertCircle className="h-6 w-6 text-rose-200" />
                    </div>
                    <h3 className="mt-4 text-lg font-bold text-zinc-100">Couldn&apos;t load this string</h3>
                    <p className="mt-2 text-sm leading-relaxed text-rose-100/90">{detailErrorMessage}</p>
                    <button
                      type="button"
                      onClick={handleRetryDetail}
                      className="mt-4 inline-flex items-center gap-2 rounded-xl border border-rose-400/30 bg-zinc-950/70 px-4 py-2.5 text-sm font-semibold text-zinc-100 transition hover:border-rose-300/50 hover:bg-zinc-900"
                    >
                      <RefreshCcw className="h-4 w-4" />
                      Retry
                    </button>
                  </div>
                </div>
              ) : !detail ? (
                <div className="flex h-full flex-col items-center justify-center gap-5 text-center text-sm text-zinc-500">
                  <div className="flex h-20 w-20 items-center justify-center rounded-3xl border border-zinc-800 bg-zinc-950/80 shadow-inner shadow-black/30">
                    <ArrowLeft className="h-10 w-10 text-zinc-600" />
                  </div>
                  <div className="space-y-2">
                    <h3 className="text-xl font-bold text-zinc-100">No String Selected</h3>
                    <p className="max-w-sm leading-relaxed">
                      👈 Select a string from the list to start translating.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-5">
                  <div className="rounded-2xl border border-zinc-800 bg-zinc-950/80 p-4">
                    <div className="text-xs font-bold uppercase tracking-[0.22em] text-zinc-500">English Source</div>
                    <div className="mt-3 whitespace-pre-wrap text-xl font-semibold leading-relaxed text-white">
                      {detail.sourceText}
                    </div>
                    <div className="mt-4 flex items-center gap-3 text-xs text-zinc-500">
                      <span className="group/detail-instance inline-flex items-center gap-2 rounded-full border border-zinc-800 bg-zinc-900 px-2.5 py-1 font-mono">
                        {detail.instanceId}
                        <button
                          type="button"
                          onClick={() => void handleCopyInstanceId(detail.instanceId)}
                          className="opacity-0 transition-opacity group-hover/detail-instance:opacity-100 text-zinc-400 hover:text-zinc-100"
                          aria-label={`Copy instance id ${detail.instanceId}`}
                        >
                          <Clipboard className="h-3.5 w-3.5" />
                        </button>
                      </span>
                      <span className="inline-flex items-center gap-2 rounded-full border border-zinc-800 bg-zinc-900 px-2.5 py-1 font-mono">
                        {formatPackLabel(detail.dlcTag)}
                      </span>
                      <span>Version {detail.version}</span>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4">
                    <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.22em] text-zinc-500">
                      <Sparkles className="h-4 w-4 text-blue-400" />
                      Vector Context
                    </div>
                    <div className="mt-4 space-y-3">
                      {detail.vectorContext.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-zinc-800 px-4 py-5 text-sm text-zinc-500">
                          No high-confidence semantic matches were found for this source text.
                        </div>
                      ) : (
                        detail.vectorContext.map((context, index) => (
                          <div
                            key={`${context.memoryId}-${context.englishText}-${index}`}
                            className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-zinc-700 hover:shadow-lg hover:shadow-black/20"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                                Similarity {(1 - context.distance).toFixed(2)}
                              </div>
                              <button
                                type="button"
                                onClick={() => void handleDeleteSemanticMemory(context.memoryId)}
                                disabled={isDetailProcessing || deletingMemoryId === context.memoryId}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-500/25 bg-rose-500/10 text-rose-200 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                                title="Delete vector memory"
                              >
                                {deletingMemoryId === context.memoryId ? (
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                ) : (
                                  <Trash2 className="h-4 w-4" />
                                )}
                              </button>
                            </div>
                            <div className="mt-2 text-sm font-medium text-zinc-100">{context.englishText}</div>
                            {context.vietnameseText ? (
                              <div className="mt-3 rounded-lg border border-blue-500/20 bg-blue-500/10 px-3 py-2 text-sm text-blue-100">
                                {context.vietnameseText}
                              </div>
                            ) : null}
                            <div className="mt-2 text-xs text-zinc-500">
                              {context.instanceId ? `Instance ${context.instanceId}` : null}
                              {context.instanceId && (context.sourceLabel || context.dlcTag) ? ' · ' : null}
                              {context.sourceLabel ?? formatPackLabel(context.dlcTag)}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4">
                    <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.22em] text-zinc-500">
                      <BookOpen className="h-4 w-4 text-emerald-400" />
                      Matched Glossary
                    </div>
                    <div className="mt-4 space-y-3">
                      {detail.glossaryMatches.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-zinc-800 px-4 py-5 text-sm text-zinc-500">
                          No locked glossary terms matched this string.
                        </div>
                      ) : (
                        detail.glossaryMatches.map((entry) => (
                          <div
                            key={entry.id}
                            className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-zinc-700 hover:shadow-lg hover:shadow-black/20"
                          >
                            <div className="flex items-center justify-between gap-3">
                              <div className="font-semibold text-zinc-100">{entry.englishTerm}</div>
                              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-emerald-300">
                                Locked
                              </span>
                            </div>
                            <div className="mt-2 text-sm text-emerald-200">{entry.vietnameseTerm}</div>
                            {entry.rulesContext ? (
                              <div className="mt-3 text-xs leading-relaxed text-zinc-400">
                                {entry.rulesContext}
                              </div>
                            ) : null}
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  {pronounPreview.changes.length > 0 ? (
                    <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4">
                      <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.22em] text-zinc-500">
                        <Languages className="h-4 w-4 text-amber-400" />
                        Detected Pronoun Token Rewrites
                      </div>
                      <div className="mt-4 space-y-3">
                        {pronounPreview.changes.slice(0, 5).map((change, index) => (
                          <div
                            key={`${change.token}-${index}-${change.to}`}
                            className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-4"
                          >
                            <div className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                              {change.token}
                            </div>
                            <div className="mt-2 font-mono text-sm text-rose-200">{change.from}</div>
                            <div className="mt-2 font-mono text-sm text-emerald-300">{change.to}</div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              )}
            </div>
          </section>

          <section className="flex h-[calc(100vh-10rem)] min-h-[560px] flex-1 flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/80 shadow-2xl shadow-black/20">
            <div className="border-b border-zinc-800 px-5 py-4">
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div>
                  <div className="text-xs font-bold uppercase tracking-[0.22em] text-zinc-500">Editor</div>
                  <div className="mt-1 text-sm font-semibold text-zinc-200">
                    {detail ? statusMeta[detail.status].label : 'No string selected'}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-4 text-sm text-zinc-400">
                  {isDetailProcessing ? (
                    <motion.span
                      className="inline-flex items-center gap-2 rounded-full border border-blue-400/30 bg-blue-500/10 px-2.5 py-1 text-blue-200"
                      animate={{ scale: [1, 1.06, 1] }}
                      transition={{ duration: 1.2, repeat: Infinity, ease: 'easeInOut' }}
                    >
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      AI Processing
                    </motion.span>
                  ) : null}
                  {saveState === 'saving' ? (
                    <span className="inline-flex items-center gap-2 text-blue-300">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Saving...
                    </span>
                  ) : null}
                  {saveState === 'saved' ? (
                    <span className="inline-flex items-center gap-2 text-emerald-300">
                      <CheckCircle2 className="h-4 w-4" />
                      Saved
                    </span>
                  ) : null}
                  {saveState === 'error' ? (
                    <span className="inline-flex items-center gap-2 text-rose-300">
                      <AlertCircle className="h-4 w-4" />
                      Save failed
                    </span>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => void handleRunSingleAiEvaluation()}
                    disabled={!detail || singleEvaluating || isDetailProcessing}
                    className={cn(
                      'inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-bold transition disabled:cursor-not-allowed disabled:opacity-50',
                      'border-indigo-400/30 bg-indigo-500/85 text-white hover:bg-indigo-400'
                    )}
                    title="Generate an AI suggestion for this string"
                  >
                    {singleEvaluating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                    Generate AI Suggestion
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete()}
                    disabled={!detail || deleting || isDetailProcessing}
                    className="inline-flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm font-bold text-rose-200 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                    title="Delete this string"
                  >
                    {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                    Delete
                  </button>
                  {detail?.status === 'approved' ? (
                    <button
                      type="button"
                      onClick={() => void handleUnapprove()}
                      disabled={!detail || unapproving || isDetailProcessing}
                      className="inline-flex items-center gap-2 rounded-xl border border-amber-400/35 bg-amber-500/12 px-4 py-2.5 text-sm font-bold text-amber-200 transition disabled:cursor-not-allowed disabled:opacity-50 hover:bg-amber-500/18"
                      title="Unapprove this string"
                    >
                      {unapproving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />}
                      Unapprove
                    </button>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-5">
              {!detail ? (
                <div className="flex h-full flex-col items-center justify-center gap-5 text-center text-sm text-zinc-500">
                  <div className="flex h-20 w-20 items-center justify-center rounded-3xl border border-zinc-800 bg-zinc-950/80 shadow-inner shadow-black/30">
                    <ArrowLeft className="h-10 w-10 text-zinc-600" />
                  </div>
                  <div className="space-y-2">
                    <h3 className="text-xl font-bold text-zinc-100">No String Selected</h3>
                    <p className="max-w-sm leading-relaxed">
                      👈 Select a string from the list to start translating.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  {detailErrorMessage ? (
                    <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-100">
                      Couldn&apos;t refresh the latest detail snapshot. Showing the last loaded content instead.
                      <span className="ml-2 text-amber-200/90">{detailErrorMessage}</span>
                    </div>
                  ) : null}

                  <div className="rounded-2xl border border-blue-500/20 bg-gradient-to-br from-slate-900 via-blue-950/50 to-zinc-950 p-5 shadow-xl shadow-blue-950/20">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <div className="text-xs font-bold uppercase tracking-[0.22em] text-blue-300">Source Text</div>
                        <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-zinc-400">
                          <span className="inline-flex items-center gap-2 rounded-full border border-zinc-800 bg-zinc-900/80 px-2.5 py-1 font-mono">
                            {detail.instanceId}
                          </span>
                          <span className="inline-flex items-center gap-2 rounded-full border border-zinc-800 bg-zinc-900/80 px-2.5 py-1 font-mono">
                            {formatPackLabel(detail.dlcTag)}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                    onClick={() => void handleCopySourceText(detail.sourceText ?? '')}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-zinc-700 bg-zinc-900/80 text-zinc-200 transition-all duration-200 hover:border-blue-400/50 hover:text-white"
                        aria-label="Copy source text"
                        title="Copy Source Text"
                      >
                        <Clipboard className="h-4 w-4" />
                      </button>
                    </div>

                    <div className="mt-4 whitespace-pre-wrap text-[1.15rem] font-semibold leading-8 text-zinc-50">
                      {renderSourceText(detail.sourceText ?? '')}
                    </div>
                  </div>

                  <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4">
                    <div className="flex items-center justify-between gap-3">
                      <div className="text-xs font-bold uppercase tracking-[0.22em] text-zinc-500">Official Translation</div>
                      <motion.span
                        layout
                        className={cn(
                          'rounded-full border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide',
                          statusMeta[detail.status].badgeClassName
                        )}
                      >
                        {statusMeta[detail.status].label}
                      </motion.span>
                    </div>

                    <div className="mt-4 rounded-2xl border border-zinc-800 bg-zinc-900/70 px-4 py-4 text-sm leading-relaxed text-zinc-100">
                      {detail.status === 'approved' && (detail.vietnameseText ?? '').trim().length > 0 ? (
                        <div className="whitespace-pre-wrap">{detail.vietnameseText}</div>
                      ) : (
                        <div className="text-zinc-500">No approved translation yet.</div>
                      )}
                    </div>

                    <div className="mt-4 flex flex-wrap items-center gap-3 text-xs text-zinc-500">
                      <span className="inline-flex items-center gap-2 rounded-full border border-zinc-800 bg-zinc-900 px-3 py-1.5">
                        <Clock3 className="h-3.5 w-3.5" />
                        Last edited by {detail.lastEditedBy}
                      </span>
                      <span className="inline-flex items-center gap-2 rounded-full border border-zinc-800 bg-zinc-900 px-3 py-1.5">
                        Updated {formatUpdatedAt(detail.updatedAt)}
                      </span>
                      <span className="inline-flex items-center gap-2 rounded-full border border-zinc-800 bg-zinc-900 px-3 py-1.5">
                        Save suggestions first, then approve the best one below
                      </span>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4">
                    <div className="flex items-center justify-between gap-3">
                      <div className="text-xs font-bold uppercase tracking-[0.22em] text-zinc-500">Drafting Area</div>
                      {saveState === 'saving' ? (
                        <span className="inline-flex items-center gap-2 text-xs text-blue-300">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Saving suggestion...
                        </span>
                      ) : null}
                    </div>

                    <div className="mt-4">
                      <textarea
                        value={draftText}
                        onChange={(event) => {
                          setDraftText(event.target.value);
                          setSaveState('idle');
                        }}
                        spellCheck={false}
                        disabled={isDetailProcessing || savingSuggestion}
                        placeholder="Draft a new translation suggestion here..."
                        className="min-h-[220px] w-full rounded-2xl border border-zinc-800 bg-zinc-900 px-4 py-4 text-sm leading-relaxed text-zinc-100 outline-none transition-all duration-200 placeholder:text-zinc-500 focus:border-blue-500/40 focus:ring-2 focus:ring-blue-500/15 disabled:cursor-not-allowed disabled:opacity-60"
                      />
                    </div>

                    <div className="mt-4 flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setDraftText('')}
                        disabled={savingSuggestion || draftText.trim().length === 0}
                        className="rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2.5 text-sm font-semibold text-zinc-300 transition-all duration-200 hover:border-zinc-600 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Clear Draft
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSaveSuggestion()}
                        disabled={savingSuggestion || isDetailProcessing || draftText.trim().length === 0}
                        className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/12 px-4 py-2.5 text-sm font-bold text-emerald-100 transition-all duration-200 hover:-translate-y-0.5 hover:bg-emerald-500/18 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {savingSuggestion ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                        {savingSuggestion ? 'Saving...' : 'Save Suggestion'}
                      </button>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-bold uppercase tracking-[0.22em] text-zinc-500">Reference Panel</div>
                      {activeInsightTab === 'glossary' && glossarySuggestionsLoading ? (
                        <span className="inline-flex items-center gap-2 text-xs text-blue-300">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Updating suggestions...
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
                            ? 'border-blue-500/40 bg-blue-500/15 text-blue-100'
                            : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-700 hover:text-zinc-100'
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
                            ? 'border-fuchsia-500/40 bg-fuchsia-500/15 text-fuchsia-100'
                            : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:border-zinc-700 hover:text-zinc-100'
                        )}
                      >
                        Translation Memory
                      </button>
                    </div>

                    {activeInsightTab === 'glossary' ? (
                      <>
                        {glossarySuggestionsError ? (
                          <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                            {glossarySuggestionsError}
                          </div>
                        ) : null}

                        <div className="mt-4 grid gap-4 xl:grid-cols-2">
                          <div className="space-y-3">
                            <div className="text-xs font-semibold uppercase tracking-[0.12em] text-zinc-500">Glossary Terms</div>
                            {(glossarySuggestions ?? []).length === 0 ? (
                              <div className="rounded-xl border border-dashed border-zinc-800 px-4 py-4 text-sm text-zinc-500">
                                No glossary matches were detected for this English source.
                              </div>
                            ) : (
                              (glossarySuggestions ?? []).map((entry) => (
                                <div key={`editor-glossary-${entry.id}`} className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-3 transition-all duration-200 hover:border-zinc-700">
                                  <div className="flex items-center justify-between gap-2">
                                    <div className="font-semibold text-zinc-100">{entry.englishTerm ?? ''}</div>
                                    {entry.isLocked ? (
                                      <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-300">
                                        Locked
                                      </span>
                                    ) : null}
                                  </div>
                                  <div className="mt-1 text-sm text-emerald-200">{entry.vietnameseTerm ?? ''}</div>
                                  {entry.rulesContext ? (
                                    <div className="mt-2 text-xs leading-relaxed text-zinc-400">{entry.rulesContext}</div>
                                  ) : null}
                                </div>
                              ))
                            )}
                          </div>

                          <div className="space-y-3">
                            <div className="text-xs font-semibold uppercase tracking-[0.12em] text-zinc-500">Vector Context</div>
                            {(detail.vectorContext ?? []).length === 0 ? (
                              <div className="rounded-xl border border-dashed border-zinc-800 px-4 py-4 text-sm text-zinc-500">
                                No high-confidence semantic matches were found for this string.
                              </div>
                            ) : (
                              (detail.vectorContext ?? []).slice(0, 4).map((context, index) => (
                                <div
                                  key={`editor-context-${context.memoryId}-${context.englishText || index}`}
                                  className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-3 transition-all duration-200 hover:border-zinc-700"
                                >
                                  <div className="flex items-start justify-between gap-3">
                                    <div className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                                      Similarity {(1 - (context.distance ?? 1)).toFixed(2)}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteSemanticMemory(context.memoryId)}
                                      disabled={isDetailProcessing || deletingMemoryId === context.memoryId}
                                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-500/25 bg-rose-500/10 text-rose-200 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                                      title="Delete vector memory"
                                    >
                                      {deletingMemoryId === context.memoryId ? (
                                        <Loader2 className="h-4 w-4 animate-spin" />
                                      ) : (
                                        <Trash2 className="h-4 w-4" />
                                      )}
                                    </button>
                                  </div>
                                  <div className="mt-1 text-sm font-medium text-zinc-100">{context.englishText ?? ''}</div>
                                  {context.vietnameseText ? (
                                    <div className="mt-2 rounded-lg border border-blue-500/20 bg-blue-500/10 px-2.5 py-2 text-sm text-blue-100">
                                      {context.vietnameseText}
                                    </div>
                                  ) : null}
                                  {context.instanceId || context.sourceLabel || context.dlcTag ? (
                                    <div className="mt-2 text-xs text-zinc-500">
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
                          {(detail.translationMemory ?? []).length === 0 ? (
                            <div className="rounded-xl border border-dashed border-zinc-800 px-4 py-4 text-sm text-zinc-500">
                              No approved semantic matches were found for this string.
                            </div>
                        ) : (
                          (detail.translationMemory ?? []).map((match, index) => (
                            <div
                              key={`translation-memory-${match.translationId}-${index}`}
                              className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-4 transition-all duration-200 hover:border-zinc-700"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                                  {formatPackLabel(match.dlcTag)} | Similarity {(1 - (match.distance ?? 1)).toFixed(2)}
                                </div>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleApplyTranslationMemory(
                                        match.vietnameseText ?? '',
                                        `${formatPackLabel(match.dlcTag)} reference`
                                      )
                                    }
                                    disabled={isDetailProcessing}
                                    className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-bold uppercase tracking-wide text-emerald-200 transition-all duration-200 hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                                  >
                                    Apply as Suggestion
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleDeleteSemanticMemory(match.memoryId)}
                                    disabled={isDetailProcessing || deletingMemoryId === match.memoryId}
                                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-rose-500/25 bg-rose-500/10 text-rose-200 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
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
                              <div className="mt-3 text-sm font-medium text-zinc-100">{match.englishText ?? ''}</div>
                              <div className="mt-2 rounded-lg border border-blue-500/20 bg-blue-500/10 px-3 py-2 text-sm text-blue-100">
                                {match.vietnameseText ?? ''}
                              </div>
                              {match.sourceLabel ? (
                                <div className="mt-2 text-xs text-zinc-500">{match.sourceLabel}</div>
                              ) : null}
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </div>

                  <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-bold uppercase tracking-[0.22em] text-zinc-500">Suggestions</div>
                      {suggestionsLoading ? (
                        <span className="inline-flex items-center gap-2 text-xs text-blue-300">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Loading suggestions...
                        </span>
                      ) : null}
                    </div>

                    {suggestionsError ? (
                      <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                        {suggestionsError}
                      </div>
                    ) : null}

                    <div className="mt-4 space-y-3">
                      {(suggestions ?? []).length === 0 ? (
                        <div className="rounded-xl border border-dashed border-zinc-800 px-4 py-5 text-sm text-zinc-500">
                          No suggestions yet. Save a draft, run AI, or apply Translation Memory to start building options.
                        </div>
                      ) : (
                        (suggestions ?? []).map((suggestion) => {
                          const isApprovedSuggestion =
                            detail.status === 'approved' &&
                            (detail.vietnameseText ?? '').trim() === (suggestion.suggestedText ?? '').trim();

                          return (
                            <div
                              key={suggestion.id}
                              className={cn(
                                'rounded-xl border bg-zinc-900/80 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-zinc-700 hover:shadow-lg hover:shadow-black/20',
                                isApprovedSuggestion
                                  ? 'border-emerald-500/35 shadow-[0_0_0_1px_rgba(16,185,129,0.12)]'
                                  : 'border-zinc-800'
                              )}
                            >
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span
                                    className={cn(
                                      'rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide',
                                      suggestion.source === 'human'
                                        ? 'border border-amber-500/30 bg-amber-500/10 text-amber-200'
                                        : suggestion.source === 'ai'
                                          ? 'border border-blue-500/30 bg-blue-500/10 text-blue-200'
                                          : 'border border-fuchsia-500/30 bg-fuchsia-500/10 text-fuchsia-200'
                                    )}
                                  >
                                    {suggestion.source}
                                  </span>
                                  {isApprovedSuggestion ? (
                                    <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-emerald-300">
                                      Approved
                                    </span>
                                  ) : null}
                                  <span className="text-xs text-zinc-500">
                                    {formatUpdatedAt(suggestion.createdAt)}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => void handleApproveSuggestion(suggestion.id)}
                                  disabled={approvingSuggestionId !== null || deletingSuggestionId !== null || isDetailProcessing}
                                  className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-bold uppercase tracking-wide text-emerald-200 transition-all duration-200 hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  {approvingSuggestionId === suggestion.id ? (
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                  ) : (
                                    <CheckCircle2 className="h-4 w-4" />
                                  )}
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteSuggestion(suggestion.id)}
                                  disabled={approvingSuggestionId !== null || deletingSuggestionId !== null || isDetailProcessing}
                                  className="inline-flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-bold uppercase tracking-wide text-rose-200 transition-all duration-200 hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  {deletingSuggestionId === suggestion.id ? (
                                    <Loader2 className="h-4 w-4 animate-spin" />
                                  ) : (
                                    <Trash2 className="h-4 w-4" />
                                  )}
                                  Delete
                                </button>
                              </div>
                              <div className="mt-3 whitespace-pre-wrap text-sm text-zinc-100">
                                {suggestion.suggestedText ?? ''}
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>

                  <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4">
                    <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.22em] text-zinc-500">
                      <Sparkles className="h-4 w-4 text-zinc-400" />
                      Version History
                    </div>
                    <div className="mt-4 space-y-3">
                      {detail.history.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-zinc-800 px-4 py-5 text-sm text-zinc-500">
                          No edit history recorded for this string yet.
                        </div>
                      ) : (
                        detail.history.map((entry) => (
                          <div
                            key={`${entry.id}-${entry.version}`}
                            className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-zinc-700 hover:shadow-lg hover:shadow-black/20"
                          >
                            <div className="flex items-center justify-between gap-3">
                              <div className="font-semibold text-zinc-100">Version {entry.version}</div>
                              <div className="text-xs uppercase tracking-wide text-zinc-500">{entry.editSource}</div>
                            </div>
                            <div className="mt-2 whitespace-pre-wrap text-sm text-zinc-300">
                              {entry.vietnameseText}
                            </div>
                            <div className="mt-3 text-xs text-zinc-500">
                              {entry.editedBy} • {formatUpdatedAt(entry.createdAt)}
                            </div>
                          </div>
                        ))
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
      </div>
    </div>
  );
}

export default function WorkspacePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-zinc-950 px-4 py-4 text-zinc-100 md:px-6">
          <div className="mx-auto flex max-w-[1800px] flex-col gap-4">
            <WorkspaceProgressOverlay
              title="Preparing Workspace"
              description="Resolving the workspace scope and loading the initial translation surface."
            />
          </div>
        </div>
      }
    >
      <WorkspacePageContent />
    </Suspense>
  );
}
