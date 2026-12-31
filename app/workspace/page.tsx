'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import type { VirtuosoHandle } from 'react-virtuoso';
import { getNextMissingTag } from '@/lib/missing-tag';
import { AppErrorBoundary } from '@/components/AppErrorBoundary';
import { FindReplaceModal } from '@/components/workspace/FindReplaceModal';
import { WorkspaceEditorPane } from '@/components/workspace/WorkspaceEditorPane';
import { WorkspaceListPane } from '@/components/workspace/WorkspaceListPane';
import { WorkspaceListRow } from '@/components/workspace/WorkspaceListRow';
import { WorkspaceMessages } from '@/components/workspace/WorkspaceMessages';
import { WorkspacePageDialogs } from '@/components/workspace/WorkspacePageDialogs';
import { WorkspaceProgressOverlay } from '@/components/workspace/WorkspaceProgressOverlay';
import { WorkspaceScreenStates } from '@/components/workspace/WorkspaceScreenStates';
import { WorkspaceToolbar } from '@/components/workspace/WorkspaceToolbar';
import { WorkspaceQueueTracker } from '@/components/workspace/WorkspaceQueueTracker';
import { useWorkspaceScope } from '@/hooks/workspace/useWorkspaceScope';
import { handOffFocus } from '@/hooks/workspace/focus-handoff';
import { useApprovedAudit } from '@/hooks/workspace/useApprovedAudit';
import { useConfirmDialog } from '@/hooks/workspace/useConfirmDialog';
import { useDraftEditor } from '@/hooks/workspace/useDraftEditor';
import { useFindReplace } from '@/hooks/workspace/useFindReplace';
import { useGlossaryMatches } from '@/hooks/workspace/useGlossaryMatches';
import { useOpenRowActions } from '@/hooks/workspace/useOpenRowActions';
import { usePackSelection } from '@/hooks/workspace/usePackSelection';
import { usePageJump } from '@/hooks/workspace/usePageJump';
import { useQueueFollowUp } from '@/hooks/workspace/useQueueFollowUp';
import { useReviewAudits } from '@/hooks/workspace/useReviewAudits';
import { useRowMutations } from '@/hooks/workspace/useRowMutations';
import { useRowNavigation } from '@/hooks/workspace/useRowNavigation';
import { useRowSelectionActions } from '@/hooks/workspace/useRowSelectionActions';
import { useScopeOptions } from '@/hooks/workspace/useScopeOptions';
import { useSuggestionActions } from '@/hooks/workspace/useSuggestionActions';
import { useVanillaWorkspaceSync } from '@/hooks/workspace/useVanillaWorkspaceSync';
import { useWorkspaceBulkActions } from '@/hooks/workspace/useWorkspaceBulkActions';
import { useWorkspaceEditHistory } from '@/hooks/workspace/useWorkspaceEditHistory';
import { useWorkspaceExport } from '@/hooks/workspace/useWorkspaceExport';
import { hasWorkspaceFocusTarget, useWorkspaceFocusRequest } from '@/hooks/workspace/useWorkspaceFocusRequest';
import { useWorkspaceList } from '@/hooks/workspace/useWorkspaceList';
import { useWorkspaceScreen } from '@/hooks/workspace/useWorkspaceScreen';
import { useWorkspaceSelection } from '@/hooks/workspace/useWorkspaceSelection';
import { useWorkspaceDetail } from '@/hooks/workspace/useWorkspaceDetail';
import { useWorkspaceShortcuts } from '@/hooks/workspace/useWorkspaceShortcuts';
import { useWorkspaceSuggestions } from '@/hooks/workspace/useWorkspaceSuggestions';
import { useWorkspaceSemanticContext } from '@/hooks/workspace/useWorkspaceSemanticContext';
import { useWorkspaceQueueState } from '@/hooks/workspace/useWorkspaceQueueState';
import type { WorkspaceListItem } from '@/contracts/workspace';
import type { WorkspaceSuggestion } from '@/contracts/workspace-options';
import type {
  InsightTab,
  WorkspaceConfirmDialogState,
} from '@/app/workspace/_lib/types';
import { WORKSPACE_DEFAULT_PAGE_SIZE } from '@/app/workspace/_lib/paging';
import {
  withWorkspaceOptionOriginLabels,
  isWorkspaceOptionApproved,
} from '@/app/workspace/_lib/suggestion-options';
import {
  isQueueItemBusy,
  isEvaluationQueueItemBusy,
  isGenerationQueueItemBusy,
  getQueueStatusLabel,
  getWorkspaceRowQueueState,
} from '@/app/workspace/_lib/queue-status';
import { buildTextDiff } from '@/app/workspace/_lib/text-diff';

function WorkspacePageContent() {
  const searchParams = useSearchParams();
  const searchParamsKey = searchParams.toString();
  const openingWorkspaceFocus = useMemo(() => hasWorkspaceFocusTarget(searchParamsKey), [searchParamsKey]);
  const [listRefreshToken, setListRefreshToken] = useState(0);
  const [detailRefreshToken, setDetailRefreshToken] = useState(0);
  const [suggestionsRefreshToken, setSuggestionsRefreshToken] = useState(0);
  const [focusedExternalItem, setFocusedExternalItem] = useState<WorkspaceListItem | null>(null);
  const {
    optionsLoading,
    optionsError,
    reloadOptions,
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
    isEmptyModProject,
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
  // Vanilla rows span many pack files, so only a single selected pack maps to one file to export or to bulk delete.
  const exportFileId =
    workspaceKind === 'vanilla'
      ? selectedPackKeys.length === 1
        ? (fileOptions.find((option) => option.sourceScopeKey === selectedPackKeys[0])?.id ?? null)
        : null
      : selectedFileId;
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
  } = useWorkspaceSelection<WorkspaceListItem>({
    items,
    processingIds,
    preserveMissingSelectedId: true,
  });
  const {
    detail,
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
  const {
    activeGlossaryMatches,
    glossarySuggestions,
    reviewGlossaryEntries,
  } = useGlossaryMatches({
    selectedProjectId,
    detail,
    selectedPreview,
    semanticContext,
  });
  const glossarySuggestionsError = semanticContextError;
  const vectorContext = semanticContext.vectorContext;
  const translationMemory = semanticContext.translationMemory;
  const communityReference = semanticContext.communityReference;
  const currentSourceText = detail?.sourceText ?? detail?.englishText ?? '';
  const [activeInsightTab, setActiveInsightTab] = useState<InsightTab>('glossary');
  const [savingSuggestion, setSavingSuggestion] = useState(false);
  const [editingSuggestionId, setEditingSuggestionId] = useState<number | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<WorkspaceConfirmDialogState>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [pageJumping, setPageJumping] = useState(false);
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
  const allWorkspaceSelectedRef = useRef(false);
  const itemsRef = useRef<WorkspaceListItem[]>([]);
  const suggestionsRef = useRef(suggestions);
  const selectedIdRef = useRef<string | null>(null);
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

  const { highlightedExternalRowId, setHighlightedExternalRowId } = useWorkspaceFocusRequest({
    searchParamsKey,
    selectedProjectId,
    selectedFileId,
    scopeKey,
    workspacePage,
    workspacePageSize,
    statusFilter,
    sourceFilter,
    aiScoreFilter,
    contentFilter,
    deferredSearchQuery,
    setFocusedExternalItem,
    setSelectedId,
    setSelectedIds,
    setAllWorkspaceSelected,
    setErrorMessage,
    setSuccessMessage,
  });

  const pinnedFocusedItem = useMemo(
    () => (focusedExternalItem && !items.some((item) => item.id === focusedExternalItem.id) ? focusedExternalItem : null),
    [focusedExternalItem, items]
  );
  const visibleItems = useMemo(
    () => (pinnedFocusedItem ? [pinnedFocusedItem, ...items] : items),
    [items, pinnedFocusedItem]
  );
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
  const detailQueueItem =
    detail?.translationId !== null && detail?.translationId !== undefined
      ? queueItemsByTranslationId.get(detail.translationId) ?? null
      : null;
  const detailQueueLabel = getQueueStatusLabel(detailQueueItem);
  const detailAiBusy = isQueueItemBusy(detailQueueItem) || isDetailProcessing;
  const detailEvaluationBusy = isEvaluationQueueItemBusy(detailQueueItem);
  const detailGenerationBusy = isGenerationQueueItemBusy(detailQueueItem);
  const detailMutationLocked = detailAiBusy || pageJumping;
  const selectedCount = allWorkspaceSelected ? totalItems : selectedIds.length;
  const canSelectAcrossWorkspace =
    countsExact &&
    sourceFilter === 'all' &&
    allVisibleSelected &&
    !allWorkspaceSelected &&
    totalItems > selectableVisibleItemIds.length;
  const visibleStart = totalItems === 0 ? 0 : (workspacePage - 1) * workspacePageSize + 1;
  const visibleEnd = totalItems === 0 ? 0 : Math.min(totalItems, visibleStart + items.length - 1);
  useEffect(() => {
    allWorkspaceSelectedRef.current = allWorkspaceSelected;
  }, [allWorkspaceSelected]);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    suggestionsRef.current = suggestions;
  }, [suggestions]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  const {
    draftText,
    setDraftText,
    draftUndoStack,
    draftRedoStack,
    saveState,
    setSaveState,
    draftTextareaRef,
    initialDraftTextRef,
    draftSyncStateRef,
    rememberDraftSelection,
    resetDraftHistory,
    setDraftTextWithHistory,
    handleDraftUndo,
    handleDraftRedo,
    handleResetDraftToInitial,
    insertIntoDraft,
    handleEditSuggestion,
    handleCopySourceToDraft,
    canResetDraftToInitial,
  } = useDraftEditor({
    detail,
    selectedId,
    detailMutationLocked,
    savingSuggestion,
    setEditingSuggestionId,
  });
  const {
    pendingTextOverrides,
    setPendingTextOverrides,
    setHistoryStack,
    setFutureStack,
    canUndo,
    canRedo,
    hasUnsavedReplacements,
    showReplaceHistoryControls,
    applyTextChanges,
    pushEditOperation,
    handleUndo,
    handleRedo,
    handleClearUnsavedReplacements,
  } = useWorkspaceEditHistory({
    setItems,
    setDetail,
    selectedIdRef,
    initialDraftTextRef,
    draftSyncStateRef,
    setDraftText,
    setSaveState,
    resetDraftHistory,
    refreshWorkspaceData,
    setErrorMessage,
    setSuccessMessage,
  });
  const {
    approvedReviewAudit,
    suggestionReviewAudits,
    reviewIssueSummary,
    draftReviewAudit,
  } = useReviewAudits({
    detail,
    draftText,
    displaySuggestions,
    reviewGlossaryEntries,
  });
  const nextMissingTag = useMemo(
    () => (detail ? getNextMissingTag(detail.sourceText ?? detail.englishText ?? '', draftText) : null),
    [detail, draftText]
  );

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
  }, [draftSyncStateRef, setPendingTextOverrides, setSelectedId, setSelectedIds]);

  const clearSelection = useCallback(() => {
    setAllWorkspaceSelected(false);
    clearSelectionState();
  }, [clearSelectionState]);

  // After useDraftEditor above: a rename here changes its ref, and its effect must not see that with the old selection.
  const {
    pageJumpRef,
    startPageJumpRef,
    pageJumpValue,
    setPageJumpValue,
    pageSizeValue,
    setPageSizeValue,
    goToWorkspacePage,
    applyPageJumpValue,
    applyPageSizeValue,
  } = usePageJump({
    items,
    itemsRef,
    listState,
    loadedWorkspacePage,
    workspacePage,
    workspacePageSize,
    workspaceTotalPages,
    selectedId,
    selectedIds,
    allWorkspaceSelected,
    focusedExternalItem,
    scopeKey,
    statusFilter,
    sourceFilter,
    aiScoreFilter,
    contentFilter,
    deferredSearchQuery,
    sortOrder,
    hasActiveWorkspaceFilter,
    setPageJumping,
    setSelectedId,
    setWorkspacePage,
    setWorkspacePageSize,
    setErrorMessage,
    setSuccessMessage,
    renameRow,
    clearSelection,
    refreshList,
  });

  const { draftBlocksMoveRef, handleOpenAuditRow, selectNextWorkspaceRow } = useRowNavigation({
    visibleItems,
    selectedId,
    selectedProjectId,
    draftText,
    virtuosoRef,
    itemsRef,
    selectedIdRef,
    pageJumpRef,
    startPageJumpRef,
    initialDraftTextRef,
    draftSyncStateRef,
    setSelectedId,
    setFocusedExternalItem,
    setHighlightedExternalRowId,
    setErrorMessage,
    setSuccessMessage,
  });

  useEffect(() => {
    listLoadingRef.current = initialListLoading;
  }, [initialListLoading]);

  useEffect(() => {
    processingIdSetRef.current = processingIdSet;
  }, [processingIdSet]);

  const {
    syncingWorkspaceFromDictionary,
    lastWorkspaceSyncSummary,
    handleRetryWorkspaceSync,
  } = useVanillaWorkspaceSync({
    workspaceKind,
    selectedProjectId,
    selectedFileId,
    scopeKey,
    listState,
    emptyReason,
    refreshList,
    setErrorMessage,
    setSuccessMessage,
  });

  const {
    cancellingQueue,
    setCancellingQueue,
    setProgressToast,
    handleCancelRemaining,
  } = useQueueFollowUp({
    detail,
    detailQueueItem,
    queueSnapshot,
    processingIdSet,
    allWorkspaceSelectedRef,
    setDetail,
    setSuggestions,
    setSelectedIds,
    setAllWorkspaceSelected,
    setConfirmDialog,
    setSuccessMessage,
    replaceItem,
    clearProcessing,
    refreshDetail,
    refreshSuggestions,
    resumeQueuePolling,
  });

  const {
    updateSelectedItem,
    promoteSourceRowToTarget,
    applyWorkspaceRowSnapshot,
    clearEditorState,
    removeItemAndAdvance,
    applyBulkRemoval,
    applySingleStatusChange,
  } = useRowMutations({
    items,
    visibleItems,
    selectedId,
    selectedIdRef,
    statusFilter,
    draftText,
    initialDraftTextRef,
    draftSyncStateRef,
    setItems,
    setDetail,
    setSuggestions,
    setSelectedId,
    setSelectedIds,
    setFocusedExternalItem,
    setAllWorkspaceSelected,
    setDetailRefreshToken,
    setPendingTextOverrides,
    setDraftText,
    setSaveState,
    resetDraftHistory,
    removeItem,
    removeItems,
    replaceItem,
    renameRow,
  });

  const {
    bulkApproving,
    bulkApprovingBest,
    bulkEvaluating,
    setBulkEvaluating,
    bulkEvaluateApproving,
    setBulkEvaluateApproving,
    bulkBatchTranslating,
    setBulkBatchTranslating,
    bulkUnapproving,
    bulkDeleting,
    setBulkDeleting,
    bulkApproveUndo,
    undoingBulkApprove,
    selectedEvaluableIds,
    selectedReevaluationApprovalIds,
    selectedApprovableIds,
    selectedBatchTranslatableIds,
    selectedUnapprovableIds,
    queueEvaluationJobs,
    queueEvaluationFilterScope,
    queueBatchTranslateFilterScope,
    handleRunAiEvaluation,
    handleRunAiEvaluationAndApprove,
    handleBatchAiTranslate,
    handleBulkApprove,
    handleBulkApproveBest,
    handleUndoBulkApprove,
    handleBulkUnapprove,
    handleBulkDelete,
  } = useWorkspaceBulkActions({
    totalItems,
    selectedIds,
    selectedRows,
    selectedCount,
    allWorkspaceSelected,
    allWorkspaceSelectedRef,
    processingIdSet,
    selectedProjectId,
    selectedFileId,
    exportFileId,
    workspacePackFilter,
    statusFilter,
    sourceFilter,
    aiScoreFilter,
    contentFilter,
    searchQuery,
    deferredSearchQuery,
    scopeKey,
    setConfirmDialog,
    setProgressToast,
    setErrorMessage,
    setSuccessMessage,
    markProcessing,
    clearProcessing,
    trackTranslationIds,
    resumeQueuePolling,
    clearSelection,
    refreshSuggestions,
    refreshWorkspaceData,
  });

  const {
    approvedAudit,
    approvedAuditLoading,
    approvedAuditEvaluating,
    approvedAuditError,
    approvedAuditReason,
    setApprovedAuditReason,
    approvedQualityActionsOpen,
    setApprovedQualityActionsOpen,
    approvedWarningProgressText,
    loadApprovedQualityAudit,
    handleEvaluateApprovedWarnings,
  } = useApprovedAudit({
    statusFilter,
    queueItemsByTranslationId,
    trackTranslationIds,
    queueEvaluationJobs,
    setErrorMessage,
    setSuccessMessage,
  });

  const {
    singleEvaluating,
    approvingSuggestionId,
    approvingExactMatchKey,
    deletingSuggestionId,
    setDeletingSuggestionId,
    evaluatingSuggestionId,
    clearingEvaluationKey,
    warningApproval,
    setWarningApproval,
    warningReason,
    setWarningReason,
    handleSaveSuggestion,
    handleEvaluateSingleSuggestion,
    handleRefineSuggestion,
    refiningSuggestionId,
    handleClearEvaluationScores,
    handleEvaluateActiveOptions,
    handleApproveSuggestion,
    handleDeleteSuggestion,
    handleRunSingleAiEvaluation,
    handleApplyTranslationMemory,
    handleApproveExactMemoryMatch,
  } = useSuggestionActions({
    detail,
    selectedId,
    selectedProjectId,
    selectedFileId,
    detailMutationLocked,
    draftText,
    savingSuggestion,
    suggestionsLoadedFor,
    reviewGlossaryEntries,
    selectedIdRef,
    suggestionsRef,
    initialDraftTextRef,
    draftSyncStateRef,
    setDetail,
    setSuggestions,
    setSavingSuggestion,
    setEditingSuggestionId,
    setSaveState,
    setConfirmDialog,
    setErrorMessage,
    setSuccessMessage,
    updateSelectedItem,
    promoteSourceRowToTarget,
    applyWorkspaceRowSnapshot,
    resetDraftHistory,
    refreshSuggestions,
    markProcessing,
    clearProcessing,
    trackTranslationIds,
    resumeQueuePolling,
    queueEvaluationJobs,
  });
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

  const {
    unapproving,
    deleting,
    setDeleting,
    deletingMemoryId,
    lintDismissFor,
    handleUnapprove,
    handleDelete,
    handleDeleteSemanticMemory,
  } = useOpenRowActions({
    detail,
    selectedId,
    detailMutationLocked,
    processingIdSet,
    setDetail,
    setSemanticContext,
    setConfirmDialog,
    setErrorMessage,
    setSuccessMessage,
    applyWorkspaceRowSnapshot,
    applySingleStatusChange,
  });

  const {
    handleInteraction,
    handleCheckboxInteraction,
    toggleSelectAllVisible,
    selectAllAcrossWorkspace,
  } = useRowSelectionActions({
    pageJumpRef,
    allVisibleSelected,
    selectableVisibleItemIds,
    totalItems,
    selectionHandleInteraction,
    selectionHandleCheckboxInteraction,
    setAllWorkspaceSelected,
    setSelectedIds,
    setSuccessMessage,
  });

  const {
    replaceModalOpen,
    setReplaceModalOpen,
    replaceFindWhat,
    setReplaceFindWhat,
    replaceWithValue,
    setReplaceWithValue,
    replaceMatchCase,
    setReplaceMatchCase,
    replaceIncludeProtectedSyntax,
    setReplaceIncludeProtectedSyntax,
    replacingAll,
    replaceScopeLabel,
    replacePreview,
    openFindReplaceModal,
    closeFindReplaceModal,
    handleReplaceAll,
  } = useFindReplace({
    items,
    selectedIdSet,
    listLoadingRef,
    setErrorMessage,
    setSuccessMessage,
    setSaveState,
    applyTextChanges,
    pushEditOperation,
  });

  const { handleConfirmDialog } = useConfirmDialog({
    confirmDialog,
    setConfirmDialog,
    totalItems,
    setItems,
    setDetail,
    setSuggestions,
    setSelectedId,
    setSelectedIds,
    setFocusedExternalItem,
    setEditingSuggestionId,
    setPendingTextOverrides,
    setHistoryStack,
    setFutureStack,
    setErrorMessage,
    setSuccessMessage,
    setDeletingSuggestionId,
    setDeleting,
    setCancellingQueue,
    setBulkBatchTranslating,
    setBulkEvaluateApproving,
    setBulkEvaluating,
    setBulkDeleting,
    applyWorkspaceRowSnapshot,
    removeItemAndAdvance,
    applyBulkRemoval,
    clearSelection,
    clearEditorState,
    resumeQueuePolling,
    refreshDetail,
    refreshSuggestions,
    refreshWorkspaceData,
    queueBatchTranslateFilterScope,
    queueEvaluationFilterScope,
  });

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

  useWorkspaceShortcuts({
    confirmDialog,
    warningApproval,
    replaceModalOpen,
    selectedId,
    selectedIds,
    draftText,
    nextMissingTag,
    savingSuggestion,
    displaySuggestions,
    suggestionsLoading,
    suggestionsLoadedFor,
    itemsRef,
    suggestionsRef,
    pageJumpRef,
    startPageJumpRef,
    draftBlocksMoveRef,
    draftTextareaRef,
    setSelectedId,
    setSelectedIds,
    setAllWorkspaceSelected,
    setErrorMessage,
    selectNextWorkspaceRow,
    handleApproveSuggestion,
    handleBulkApprove,
    handleEditSuggestion,
    handleCopySourceToDraft,
    insertIntoDraft,
    handleDraftUndo,
    handleDraftRedo,
    handleUndo,
    handleRedo,
    openFindReplaceModal,
  });

  const editingOption = editingSuggestionId === null
    ? null
    : suggestions.find((suggestion) => suggestion.id === editingSuggestionId) ?? null;
  const editingOptionIsApproved = isWorkspaceOptionApproved(detail, editingOption);
  const listErrorForDisplay = focusedExternalItem ? null : listError;
  const activeErrorMessage = optionsError ?? errorMessage ?? listErrorForDisplay;
  const showBulkBar = selectedCount > 0;
  const {
    workspaceScreenState,
    showWorkspaceEmpty,
    isVanillaWithNoSelectedPacks,
    workspaceScopeDebug,
  } = useWorkspaceScreen({
    optionsLoading,
    optionsError,
    listErrorForDisplay,
    isEmptyModScope,
    isEmptyModProject,
    workspaceKind,
    projectOptions,
    fileOptions,
    selectedProjectId,
    selectedFileId,
    selectedPackKeys,
    scopeKey,
    focusedExternalItem,
    syncingWorkspaceFromDictionary,
    lastWorkspaceSyncSummary,
    listState,
    emptyReason,
    hasLoadedList,
    scopeTotal,
    totalItems,
    resolvedScope,
  });
  const computeWorkspaceItemKey = useCallback((_: number, item: WorkspaceListItem) => item.id, []);
  const renderWorkspaceListItem = useCallback(
    (index: number, item: WorkspaceListItem) => {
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

  const {
    approvedCountsByFile,
    selectingApprovedPacks,
    refreshApprovedCounts,
    changePackSelection,
    approvedPackCount,
    selectApprovedPacks,
  } = usePackSelection({
    fileOptions,
    scopeKey,
    setSelectedPackKeys,
    setHistoryStack,
    setFutureStack,
    setPendingTextOverrides,
    setReplaceModalOpen,
    setErrorMessage,
    clearSelection,
  });
  const { workspaceKindOptions, vanillaPackOptions, modProjectOptions, modFileOptions } = useScopeOptions({
    projectOptions,
    fileOptions,
    approvedCountsByFile,
  });
  const {
    exportingFormat,
    bundleFileIds,
    modOverrideExport,
    pickModPackageForExport,
    downloadWorkspaceExport,
  } = useWorkspaceExport({
    workspaceKind,
    selectedPackKeys,
    fileOptions,
    exportFileId,
    setErrorMessage,
    setSuccessMessage,
  });

  return (
    <div className="h-full overflow-hidden bg-background px-4 py-3 text-foreground md:px-6">
      <div className="mx-auto flex h-full min-h-0 max-w-[1800px] flex-col gap-3">
        <WorkspaceToolbar
          workspaceHeadingRef={workspaceHeadingRef}
          workspaceKind={workspaceKind}
          setWorkspaceKind={setWorkspaceKind}
          workspaceKindOptions={workspaceKindOptions}
          clearSelection={clearSelection}
          setSelectedId={setSelectedId}
          setHistoryStack={setHistoryStack}
          setFutureStack={setFutureStack}
          setPendingTextOverrides={setPendingTextOverrides}
          setReplaceModalOpen={setReplaceModalOpen}
          selectedPackKeys={selectedPackKeys}
          vanillaPackOptions={vanillaPackOptions}
          optionsLoading={optionsLoading}
          optionsError={optionsError}
          changePackSelection={changePackSelection}
          refreshApprovedCounts={refreshApprovedCounts}
          selectedProjectId={selectedProjectId}
          setSelectedProjectId={setSelectedProjectId}
          modProjectOptions={modProjectOptions}
          selectedFileId={selectedFileId}
          setSelectedFileId={setSelectedFileId}
          modFileOptions={modFileOptions}
          exportingFormat={exportingFormat}
          exportFileId={exportFileId}
          bundleFileIds={bundleFileIds}
          selectingApprovedPacks={selectingApprovedPacks}
          selectApprovedPacks={selectApprovedPacks}
          approvedPackCount={approvedPackCount}
          modOverrideExport={modOverrideExport}
          pickModPackageForExport={pickModPackageForExport}
          downloadWorkspaceExport={downloadWorkspaceExport}
          aiScoreFilter={aiScoreFilter}
          setAiScoreFilter={setAiScoreFilter}
          contentFilter={contentFilter}
          setContentFilter={setContentFilter}
          sortOrder={sortOrder}
          setSortOrder={setSortOrder}
          openFindReplaceModal={openFindReplaceModal}
          initialListLoading={initialListLoading}
          items={items}
          showReplaceHistoryControls={showReplaceHistoryControls}
          handleUndo={handleUndo}
          canUndo={canUndo}
          handleRedo={handleRedo}
          canRedo={canRedo}
        />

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

        <WorkspacePageDialogs
          confirmDialog={confirmDialog}
          setConfirmDialog={setConfirmDialog}
          handleConfirmDialog={handleConfirmDialog}
          errorMessage={errorMessage}
          deletingSuggestionId={deletingSuggestionId}
          deleting={deleting}
          cancellingQueue={cancellingQueue}
          bulkDeleting={bulkDeleting}
          bulkEvaluating={bulkEvaluating}
          bulkEvaluateApproving={bulkEvaluateApproving}
          bulkBatchTranslating={bulkBatchTranslating}
          warningApproval={warningApproval}
          setWarningApproval={setWarningApproval}
          warningReason={warningReason}
          setWarningReason={setWarningReason}
          approvingSuggestionId={approvingSuggestionId}
          handleApproveSuggestion={handleApproveSuggestion}
          selectNextWorkspaceRow={selectNextWorkspaceRow}
        />

        <WorkspaceMessages
          errorMessage={errorMessage}
          optionsError={workspaceScreenState === 'error' ? null : optionsError}
          reloadOptions={reloadOptions}
          listErrorForDisplay={listErrorForDisplay}
          refreshList={refreshList}
          successMessage={successMessage}
          bulkApproveUndo={bulkApproveUndo}
          bulkApproveUndoButtonRef={bulkApproveUndoButtonRef}
          handleUndoBulkApprove={handleUndoBulkApprove}
          undoingBulkApprove={undoingBulkApprove}
        />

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
        <WorkspaceScreenStates
          workspaceScreenState={workspaceScreenState}
          hasLoadedList={hasLoadedList}
          activeErrorMessage={activeErrorMessage}
          handleRetryWorkspaceSync={optionsError ? reloadOptions : handleRetryWorkspaceSync}
          showWorkspaceEmpty={showWorkspaceEmpty}
          isVanillaWithNoSelectedPacks={isVanillaWithNoSelectedPacks}
          workspaceScopeDebug={workspaceScopeDebug}
          workspaceKind={workspaceKind}
          setAllWorkspaceSelected={setAllWorkspaceSelected}
          setSelectedIds={setSelectedIds}
          setSelectedPackKeys={setSelectedPackKeys}
          fileOptions={fileOptions}
          clearFilters={clearFilters}
        />

        {workspaceScreenState === 'ready' ? (
        <div className="flex min-h-0 flex-1 flex-col gap-3 xl:flex-row">
          <WorkspaceListPane
            allVisibleSelected={allVisibleSelected}
            toggleSelectAllVisible={toggleSelectAllVisible}
            statusFilter={statusFilter}
            setAllWorkspaceSelected={setAllWorkspaceSelected}
            setSelectedIds={setSelectedIds}
            setStatusFilter={setStatusFilter}
            sourceFilter={sourceFilter}
            setSourceFilter={setSourceFilter}
            searchQuery={searchQuery}
            setSearchQuery={setSearchQuery}
            approvedAudit={approvedAudit}
            approvedWarningProgressText={approvedWarningProgressText}
            approvedQualityActionsOpen={approvedQualityActionsOpen}
            setApprovedQualityActionsOpen={setApprovedQualityActionsOpen}
            approvedAuditError={approvedAuditError}
            loadApprovedQualityAudit={loadApprovedQualityAudit}
            approvedAuditLoading={approvedAuditLoading}
            handleEvaluateApprovedWarnings={handleEvaluateApprovedWarnings}
            approvedAuditEvaluating={approvedAuditEvaluating}
            approvedAuditReason={approvedAuditReason}
            setApprovedAuditReason={setApprovedAuditReason}
            detail={detail}
            handleOpenAuditRow={handleOpenAuditRow}
            refreshWorkspaceData={refreshWorkspaceData}
            canSelectAcrossWorkspace={canSelectAcrossWorkspace}
            selectableVisibleItemIds={selectableVisibleItemIds}
            selectAllAcrossWorkspace={selectAllAcrossWorkspace}
            totalItems={totalItems}
            countsExact={countsExact}
            countsPending={countsPending}
            countsUnavailable={countsUnavailable}
            allWorkspaceSelected={allWorkspaceSelected}
            workspaceListRef={workspaceListRef}
            initialListLoading={initialListLoading}
            visibleItems={visibleItems}
            virtuosoRef={virtuosoRef}
            computeWorkspaceItemKey={computeWorkspaceItemKey}
            renderWorkspaceListItem={renderWorkspaceListItem}
            showBulkBar={showBulkBar}
            selectedCount={selectedCount}
            clearSelection={clearSelection}
            handleBulkApproveBest={handleBulkApproveBest}
            bulkApprovingBest={bulkApprovingBest}
            selectedApprovableIds={selectedApprovableIds}
            handleBulkApprove={handleBulkApprove}
            bulkApproving={bulkApproving}
            selectedUnapprovableIds={selectedUnapprovableIds}
            handleBulkUnapprove={handleBulkUnapprove}
            bulkUnapproving={bulkUnapproving}
            handleRunAiEvaluation={handleRunAiEvaluation}
            bulkEvaluating={bulkEvaluating}
            selectedEvaluableIds={selectedEvaluableIds}
            handleRunAiEvaluationAndApprove={handleRunAiEvaluationAndApprove}
            bulkEvaluateApproving={bulkEvaluateApproving}
            selectedReevaluationApprovalIds={selectedReevaluationApprovalIds}
            handleBatchAiTranslate={handleBatchAiTranslate}
            bulkBatchTranslating={bulkBatchTranslating}
            selectedBatchTranslatableIds={selectedBatchTranslatableIds}
            handleBulkDelete={handleBulkDelete}
            bulkDeleting={bulkDeleting}
            visibleStart={visibleStart}
            visibleEnd={visibleEnd}
            pageSizeValue={pageSizeValue}
            setPageSizeValue={setPageSizeValue}
            applyPageSizeValue={applyPageSizeValue}
            goToWorkspacePage={goToWorkspacePage}
            workspacePage={workspacePage}
            workspaceTotalPages={workspaceTotalPages}
            workspaceRefreshing={workspaceRefreshing}
            pageJumpValue={pageJumpValue}
            setPageJumpValue={setPageJumpValue}
            applyPageJumpValue={applyPageJumpValue}
          />

          <WorkspaceEditorPane
            detail={detail}
            detailQueueItem={detailQueueItem}
            detailQueueLabel={detailQueueLabel}
            isDetailProcessing={isDetailProcessing}
            saveState={saveState}
            handleEvaluateActiveOptions={handleEvaluateActiveOptions}
            evaluatingSuggestionId={evaluatingSuggestionId}
            detailMutationLocked={detailMutationLocked}
            draftText={draftText}
            detailEvaluationBusy={detailEvaluationBusy}
            evaluateOptionsLabel={evaluateOptionsLabel}
            handleRunSingleAiEvaluation={handleRunSingleAiEvaluation}
            singleEvaluating={singleEvaluating}
            detailGenerationBusy={detailGenerationBusy}
            generateAiLabel={generateAiLabel}
            editingSuggestionId={editingSuggestionId}
            editingOptionIsApproved={editingOptionIsApproved}
            handleUnapprove={handleUnapprove}
            handleApproveSuggestion={handleApproveSuggestion}
            editingOption={editingOption}
            approvingSuggestionId={approvingSuggestionId}
            deletingSuggestionId={deletingSuggestionId}
            unapproving={unapproving}
            handleDelete={handleDelete}
            deleting={deleting}
            detailErrorMessage={detailErrorMessage}
            handleCopySourceText={handleCopySourceText}
            sourceDiff={sourceDiff}
            activeGlossaryMatches={activeGlossaryMatches}
            insertIntoDraft={insertIntoDraft}
            sourceMissing={sourceMissing}
            approvedReviewAudit={approvedReviewAudit}
            lintDismissFor={lintDismissFor}
            handleDraftUndo={handleDraftUndo}
            draftUndoStack={draftUndoStack}
            handleDraftRedo={handleDraftRedo}
            draftRedoStack={draftRedoStack}
            handleResetDraftToInitial={handleResetDraftToInitial}
            canResetDraftToInitial={canResetDraftToInitial}
            setDraftTextWithHistory={setDraftTextWithHistory}
            setEditingSuggestionId={setEditingSuggestionId}
            savingSuggestion={savingSuggestion}
            handleSaveSuggestion={handleSaveSuggestion}
            draftTextareaRef={draftTextareaRef}
            rememberDraftSelection={rememberDraftSelection}
            detailAiBusy={detailAiBusy}
            pageJumping={pageJumping}
            nextMissingTag={nextMissingTag}
            draftReviewAudit={draftReviewAudit}
            semanticContextLoading={semanticContextLoading}
            setActiveInsightTab={setActiveInsightTab}
            activeInsightTab={activeInsightTab}
            glossarySuggestionsError={glossarySuggestionsError}
            glossarySuggestions={glossarySuggestions}
            vectorContext={vectorContext}
            handleDeleteSemanticMemory={handleDeleteSemanticMemory}
            deletingMemoryId={deletingMemoryId}
            currentSourceText={currentSourceText}
            translationMemory={translationMemory}
            handleApproveExactMemoryMatch={handleApproveExactMemoryMatch}
            approvingExactMatchKey={approvingExactMatchKey}
            suggestionsLoadedFor={suggestionsLoadedFor}
            selectedId={selectedId}
            handleApplyTranslationMemory={handleApplyTranslationMemory}
            communityReference={communityReference}
            suggestions={suggestions}
            handleClearEvaluationScores={handleClearEvaluationScores}
            clearingEvaluationKey={clearingEvaluationKey}
            suggestionsLoading={suggestionsLoading}
            suggestionsError={suggestionsError}
            displaySuggestions={displaySuggestions}
            reviewIssueSummary={reviewIssueSummary}
            suggestionReviewAudits={suggestionReviewAudits}
            handleEditSuggestion={handleEditSuggestion}
            handleEvaluateSingleSuggestion={handleEvaluateSingleSuggestion}
            handleRefineSuggestion={handleRefineSuggestion}
            refiningSuggestionId={refiningSuggestionId}
            handleDeleteSuggestion={handleDeleteSuggestion}
          />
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
