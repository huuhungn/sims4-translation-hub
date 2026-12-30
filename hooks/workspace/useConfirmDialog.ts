import type { Dispatch, SetStateAction } from 'react';
import type { WorkspaceConfirmDialogState, WorkspaceEditOperation } from '@/app/workspace/_lib/types';
import * as workspaceApi from '@/app/workspace/_lib/workspace-api';
import type { WorkspaceDetail, WorkspaceListItem } from '@/contracts/workspace';
import type { WorkspaceSuggestion } from '@/contracts/workspace-options';
import { formatNumber } from '@/lib/format-number';

type ConfirmDialog = NonNullable<WorkspaceConfirmDialogState>;
type ConfirmHandlers = {
  [Action in ConfirmDialog['action']]: (dialog: Extract<ConfirmDialog, { action: Action }>) => Promise<void>;
};

/** The confirm dialog of the workspace page and what each of its actions does once confirmed. */
export function useConfirmDialog({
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
}: {
  confirmDialog: WorkspaceConfirmDialogState;
  setConfirmDialog: Dispatch<SetStateAction<WorkspaceConfirmDialogState>>;
  totalItems: number;
  setItems: Dispatch<SetStateAction<WorkspaceListItem[]>>;
  setDetail: Dispatch<SetStateAction<WorkspaceDetail | null>>;
  setSuggestions: Dispatch<SetStateAction<WorkspaceSuggestion[]>>;
  setSelectedId: Dispatch<SetStateAction<string | null>>;
  setSelectedIds: Dispatch<SetStateAction<string[]>>;
  setFocusedExternalItem: Dispatch<SetStateAction<WorkspaceListItem | null>>;
  setEditingSuggestionId: Dispatch<SetStateAction<number | null>>;
  setPendingTextOverrides: Dispatch<SetStateAction<Record<string, string>>>;
  setHistoryStack: Dispatch<SetStateAction<WorkspaceEditOperation[]>>;
  setFutureStack: Dispatch<SetStateAction<WorkspaceEditOperation[]>>;
  setErrorMessage: Dispatch<SetStateAction<string | null>>;
  setSuccessMessage: Dispatch<SetStateAction<string | null>>;
  setDeletingSuggestionId: Dispatch<SetStateAction<number | null>>;
  setDeleting: Dispatch<SetStateAction<boolean>>;
  setCancellingQueue: Dispatch<SetStateAction<boolean>>;
  setBulkBatchTranslating: Dispatch<SetStateAction<boolean>>;
  setBulkEvaluateApproving: Dispatch<SetStateAction<boolean>>;
  setBulkEvaluating: Dispatch<SetStateAction<boolean>>;
  setBulkDeleting: Dispatch<SetStateAction<boolean>>;
  applyWorkspaceRowSnapshot: (workspaceRow: WorkspaceDetail | undefined | null) => void;
  removeItemAndAdvance: (id: string) => void;
  applyBulkRemoval: (deletedIds: string[]) => void;
  clearSelection: () => void;
  clearEditorState: () => void;
  resumeQueuePolling: () => void;
  refreshDetail: () => void;
  refreshSuggestions: () => void;
  refreshWorkspaceData: (options?: { list?: boolean; detail?: boolean; suggestions?: boolean }) => void;
  queueBatchTranslateFilterScope: () => ReturnType<typeof workspaceApi.queueBatchTranslate>;
  queueEvaluationFilterScope: (options?: {
    autoApprove?: boolean;
    forceApprove?: boolean;
  }) => ReturnType<typeof workspaceApi.queueEvaluation>;
}) {
  const confirmHandlers: ConfirmHandlers = {
    'delete-suggestion': async (dialog) => {
      setDeletingSuggestionId(dialog.suggestionId);

      try {
        const data = await workspaceApi.deleteSuggestion(dialog.suggestionId);

        if (data.workspaceRow) {
          applyWorkspaceRowSnapshot(data.workspaceRow);
        } else {
          setSuggestions((current) => current.filter((suggestion) => suggestion.id !== data.deletedId));
        }
        setEditingSuggestionId((current) => (current === data.deletedId ? null : current));
        setSuccessMessage('Đã xóa gợi ý.');
        setConfirmDialog(null);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Không xóa được gợi ý');
      } finally {
        setDeletingSuggestionId(null);
      }
    },
    'delete-translation': async (dialog) => {
      if (!dialog.translationId) {
        setErrorMessage('Dòng này chưa có bản dịch để xóa.');
        setConfirmDialog(null);
        return;
      }
      setDeleting(true);

      try {
        const data = await workspaceApi.deleteString(dialog.translationId);

        const deletedRowId = `target:${data.id}`;
        if (data.replacement) {
          const replacement = data.replacement;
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
    },
    'cancel-remaining': async () => {
      setCancellingQueue(true);

      try {
        const data = await workspaceApi.cancelQueuedJobs();

        const cancelledQueuedCount = data.cancelledQueuedCount ?? data.cancelledCount;
        const activeUntouchedCount = data.activeUntouchedCount ?? 0;
        const failedSuggestionCount = data.failedSuggestionCount ?? 0;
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
    },
    'bulk-ai': async (dialog) => {
      const operation = dialog.operation;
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
    },
    'bulk-delete': async (dialog) => {
      setBulkDeleting(true);

      try {
        const data = await workspaceApi.bulkDelete(dialog.request);

        if ('scope' in dialog.request) {
          clearSelection();
          clearEditorState();
          setItems([]);
          setPendingTextOverrides({});
          setHistoryStack([]);
          setFutureStack([]);
          refreshWorkspaceData({ list: true, detail: true, suggestions: true });
          const skippedProtected = data.skippedProtected ?? 0;
          setSuccessMessage(
            `Đã xóa ${formatNumber(data.deletedCount)} chuỗi trên toàn bộ phạm vi Không gian dịch.` +
              (skippedProtected > 0
                ? ` Giữ lại ${skippedProtected} chuỗi đã duyệt hoặc đã sửa tay (không xóa hàng loạt được).`
                : '')
          );
        } else {
          applyBulkRemoval((data.deletedIds ?? []).map((id) => `target:${id}`));
          setSuccessMessage(`Đã xóa ${formatNumber(data.deletedCount)} chuỗi đã chọn.`);
        }

        setConfirmDialog(null);
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Không xóa hàng loạt được các bản dịch');
      } finally {
        setBulkDeleting(false);
      }
    },
  };

  const handleConfirmDialog = async () => {
    if (!confirmDialog) return;

    setErrorMessage(null);
    setSuccessMessage(null);

    // TypeScript cannot tie the looked-up handler to the dialog it was looked up with; an unknown action has no handler.
    const handler = confirmHandlers[confirmDialog.action] as ((dialog: ConfirmDialog) => Promise<void>) | undefined;
    await handler?.(confirmDialog);
  };

  return { handleConfirmDialog };
}
