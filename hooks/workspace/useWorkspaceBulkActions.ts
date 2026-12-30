import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type {
  ProgressToastState,
  WorkspaceBulkDeleteScope,
  WorkspaceConfirmDialogState,
} from '@/app/workspace/_lib/types';
import * as workspaceApi from '@/app/workspace/_lib/workspace-api';
import type { WorkspaceListItem } from '@/contracts/workspace';
import type {
  WorkspaceAiScoreFilter,
  WorkspaceContentFilter,
  WorkspaceFilter,
  WorkspaceSourceFilter,
} from '@/hooks/workspace/useWorkspaceScope';
import { toBulkApprovalUndoEntries, type BulkApprovalUndoEntry } from '@/lib/bulk-approval-undo';
import { formatNumber } from '@/lib/format-number';
import type { CandidateScore } from '@/types';

/** The actions on the ticked rows, or on every row of the filter: AI jobs, approve, unapprove, undo and delete. */
export function useWorkspaceBulkActions({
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
}: {
  totalItems: number;
  selectedIds: string[];
  selectedRows: WorkspaceListItem[];
  selectedCount: number;
  allWorkspaceSelected: boolean;
  allWorkspaceSelectedRef: RefObject<boolean>;
  processingIdSet: Set<string>;
  selectedProjectId: string | null;
  selectedFileId: string | null;
  exportFileId: string | null;
  workspacePackFilter: string[] | undefined;
  statusFilter: WorkspaceFilter;
  sourceFilter: WorkspaceSourceFilter;
  aiScoreFilter: WorkspaceAiScoreFilter;
  contentFilter: WorkspaceContentFilter;
  searchQuery: string;
  deferredSearchQuery: string;
  scopeKey: string | null;
  setConfirmDialog: Dispatch<SetStateAction<WorkspaceConfirmDialogState>>;
  setProgressToast: Dispatch<SetStateAction<ProgressToastState | null>>;
  setErrorMessage: Dispatch<SetStateAction<string | null>>;
  setSuccessMessage: Dispatch<SetStateAction<string | null>>;
  markProcessing: (ids: string[]) => void;
  clearProcessing: (ids: string[]) => void;
  trackTranslationIds: (ids: number[]) => void;
  resumeQueuePolling: () => void;
  clearSelection: () => void;
  refreshSuggestions: () => void;
  refreshWorkspaceData: (options?: { list?: boolean; detail?: boolean; suggestions?: boolean }) => void;
}) {
  const [bulkApproving, setBulkApproving] = useState(false);
  const [bulkApprovingBest, setBulkApprovingBest] = useState(false);
  const [bulkEvaluating, setBulkEvaluating] = useState(false);
  const [bulkEvaluateApproving, setBulkEvaluateApproving] = useState(false);
  const [bulkBatchTranslating, setBulkBatchTranslating] = useState(false);
  const [bulkUnapproving, setBulkUnapproving] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  // Undo for the last bulk approve, shown only while its own success message is on screen.
  const [bulkApproveUndo, setBulkApproveUndo] = useState<{ entries: BulkApprovalUndoEntry[]; message: string } | null>(null);
  const [undoingBulkApprove, setUndoingBulkApprove] = useState(false);
  const bulkApproveUndoRef = useRef(bulkApproveUndo);
  useEffect(() => {
    bulkApproveUndoRef.current = bulkApproveUndo;
  }, [bulkApproveUndo]);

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
      const data = await workspaceApi.queueEvaluation({
        translationIds: queueableIds,
        autoApprove: options.autoApprove === true,
        forceApprove: options.forceApprove === true,
        rowTimeoutMs: options.rowTimeoutMs,
        evaluationMode: options.evaluationMode,
        chunkSize: options.chunkSize,
        runCircuitKey: options.runCircuitKey,
      });

      if (data.queuedCount > 0) {
        trackTranslationIds(queueableIds);
        setProgressToast({
          visible: true,
          total: data.queuedCount,
          completed: 0,
          active: 0,
          pending: data.queuedCount,
          failed: 0,
          trackedIds: queueableIds.map((id) => `target:${id}`),
          hasSeenQueue: false,
        });
        resumeQueuePolling();
      } else {
        clearProcessing(trackedRowIds);
      }

      return data;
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
      throw new Error('Các dòng đã chọn đang được xử lý, chưa thể xếp hàng lại.');
    }

    markProcessing(queueableIds.map((id) => `target:${id}`));

    try {
      const batchData = await workspaceApi.queueBatchTranslate({ translationIds: queueableIds });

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
    return workspaceApi.queueEvaluation({
      selection: buildWorkspaceBulkSelection(),
      autoApprove: options.autoApprove === true,
      forceApprove: options.forceApprove === true,
    });
  };

  const queueBatchTranslateFilterScope = async () =>
    workspaceApi.queueBatchTranslate({ selection: buildWorkspaceBulkSelection() });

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
      const data = await workspaceApi.bulkApprove(selectedApprovableIds);

      clearSelection();
      refreshWorkspaceData({ list: true, detail: true, suggestions: true });
      const message =
        data.skippedCount > 0
          ? `Đã duyệt ${formatNumber(data.approvedCount)} dòng; bỏ qua ${formatNumber(data.skippedCount)} dòng.`
          : `Đã duyệt ${formatNumber(data.approvedCount)} dòng.`;
      setSuccessMessage(message);
      const undoEntries = toBulkApprovalUndoEntries(data);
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
      const data = await workspaceApi.bulkApproveBest(selectedApprovableIds);

      clearSelection();
      refreshWorkspaceData({ list: true, detail: true, suggestions: true });
      setSuccessMessage(
        data.skippedCount > 0
          ? `Đã duyệt ${formatNumber(data.approvedCount)} phương án tốt nhất. Bỏ qua ${formatNumber(data.skippedCount)}.`
          : `Đã duyệt thành công ${formatNumber(data.approvedCount)} phương án tốt nhất.`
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
      const data = await workspaceApi.revertBulkApprove(entries);

      refreshWorkspaceData({ list: true, detail: true, suggestions: true });
      // A newer bulk approve may have finished meanwhile; keep its undo button and message.
      if (bulkApproveUndoRef.current?.entries !== entries) return;
      setBulkApproveUndo(null);
      setSuccessMessage(
        data.skippedCount > 0
          ? `Đã hoàn tác ${formatNumber(data.revertedCount)} dòng về trạng thái trước khi duyệt; ${formatNumber(data.skippedCount)} dòng đã bị sửa sau đó nên giữ nguyên.`
          : `Đã hoàn tác ${formatNumber(data.revertedCount)} dòng về trạng thái trước khi duyệt.`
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
      const data = await workspaceApi.bulkUnapprove(selectedUnapprovableIds);

      clearSelection();
      refreshWorkspaceData({ list: true, detail: true, suggestions: true });
      setSuccessMessage(
        data.skippedCount > 0
          ? `Đã chuyển ${formatNumber(data.unapprovedCount)} chuỗi về Cần soát. Bỏ qua ${formatNumber(data.skippedCount)}.`
          : `Đã chuyển ${formatNumber(data.unapprovedCount)} chuỗi về Cần soát.`
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không bỏ duyệt hàng loạt được các bản dịch');
    } finally {
      setBulkUnapproving(false);
    }
  };

  const bulkDeleteScopeKey = `${scopeKey}:${searchQuery}`;
  const bulkDeleteScopeKeyRef = useRef(bulkDeleteScopeKey);
  useEffect(() => {
    bulkDeleteScopeKeyRef.current = bulkDeleteScopeKey;
  }, [bulkDeleteScopeKey]);
  // A ref, not `bulkDeleting`: that would disable the button that was pressed, and the dialog could not give it the focus back.
  const countingBulkDeleteRef = useRef(false);
  const handleBulkDelete = async () => {
    if (selectedCount === 0 || bulkDeleting || countingBulkDeleteRef.current) return;

    if (allWorkspaceSelected) {
      // The server deletes by file, status and search only: any other narrowing would delete rows the list hides.
      if (sourceFilter !== 'all' || aiScoreFilter !== 'all' || contentFilter !== 'all') {
        setErrorMessage('Không xóa được cả phạm vi khi đang lọc theo nguồn, điểm AI hoặc nội dung. Hãy bỏ các bộ lọc đó, hoặc chọn từng chuỗi cần xóa.');
        return;
      }
      if (!exportFileId) {
        setErrorMessage('Chỉ xóa được cả phạm vi khi chọn đúng một pack. Hãy chọn một pack, hoặc chọn từng chuỗi cần xóa.');
        return;
      }
      const scope: WorkspaceBulkDeleteScope = {
        scope: 'all',
        filters: {
          fileId: exportFileId,
          status: statusFilter !== 'all' ? statusFilter : undefined,
          search: searchQuery.trim() || undefined,
        },
      };
      countingBulkDeleteRef.current = true;
      setErrorMessage(null);
      setSuccessMessage(null);

      try {
        const { confirmationToken, deletableCount, skippedProtected } = await workspaceApi.confirmBulkDelete(scope);
        // The selection was dropped, or made again for another scope, while the server counted.
        if (!allWorkspaceSelectedRef.current || bulkDeleteScopeKeyRef.current !== bulkDeleteScopeKey) return;

        if (deletableCount === 0) {
          setErrorMessage('Không có chuỗi nào để xóa trong phạm vi này. Chuỗi đã duyệt hoặc đã sửa tay luôn được giữ lại.');
          return;
        }
        const dialog: WorkspaceConfirmDialogState = {
          action: 'bulk-delete',
          request: { ...scope, confirmationToken },
          title: 'Xóa tất cả chuỗi trong phạm vi?',
          description:
            `${formatNumber(deletableCount)} chuỗi trong phạm vi Không gian dịch hiện tại và lịch sử phiên bản của chúng sẽ bị xóa vĩnh viễn.` +
            (skippedProtected > 0 ? ` ${formatNumber(skippedProtected)} chuỗi đã duyệt hoặc đã sửa tay được giữ lại.` : ''),
          confirmLabel: 'Xóa tất cả trong phạm vi',
          tone: 'danger',
        };
        // A dialog opened while the server counted stays: its button must not turn into this delete.
        setConfirmDialog((current) => current ?? dialog);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Không đếm được số chuỗi sẽ xóa');
      } finally {
        countingBulkDeleteRef.current = false;
      }
      return;
    }

    const deletableIds = selectedRows
      .filter((row) => row.translationId !== null && !processingIdSet.has(row.id))
      .map((row) => row.translationId as number);
    if (deletableIds.length === 0) {
      setErrorMessage('Các dòng đã chọn đang được xử lý, hiện chưa thể xóa.');
      return;
    }

    setConfirmDialog({
      action: 'bulk-delete',
      request: { ids: deletableIds },
      title: 'Xóa các chuỗi đã chọn?',
      description: `${deletableIds.length} chuỗi đã chọn và lịch sử phiên bản của chúng sẽ bị xóa vĩnh viễn. Nếu trong số đó có chuỗi đã duyệt hoặc đã sửa tay, lệnh xóa bị từ chối và không chuỗi nào bị xóa; hãy bỏ chọn chuỗi đó, hoặc bỏ duyệt hay đổi trạng thái của nó trước.`,
      confirmLabel: 'Xóa các chuỗi đã chọn',
      tone: 'danger',
    });
  };

  return {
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
  };
}
