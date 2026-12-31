import { useState, type Dispatch, type SetStateAction } from 'react';
import type { WorkspaceConfirmDialogState } from '@/app/workspace/_lib/types';
import * as workspaceApi from '@/app/workspace/_lib/workspace-api';
import { normalizeDisplayStatus, type WorkspaceDetail } from '@/contracts/workspace';
import { isProtectedStatus } from '@/domain/translation-status';
import type { useRowMutations } from '@/hooks/workspace/useRowMutations';
import type { WorkspaceSemanticContextHook } from '@/hooks/workspace/useWorkspaceSemanticContext';

/** The actions on the open row itself: dismiss a lint warning, unapprove, delete, and drop one of its memory entries. */
export function useOpenRowActions({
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
}: Pick<ReturnType<typeof useRowMutations>, 'applyWorkspaceRowSnapshot' | 'applySingleStatusChange'> & {
  detail: WorkspaceDetail | null;
  selectedId: string | null;
  detailMutationLocked: boolean;
  processingIdSet: Set<string>;
  setDetail: Dispatch<SetStateAction<WorkspaceDetail | null>>;
  setSemanticContext: Dispatch<SetStateAction<WorkspaceSemanticContextHook>>;
  setConfirmDialog: Dispatch<SetStateAction<WorkspaceConfirmDialogState>>;
  setErrorMessage: Dispatch<SetStateAction<string | null>>;
  setSuccessMessage: Dispatch<SetStateAction<string | null>>;
}) {
  const [unapproving, setUnapproving] = useState(false);
  const [lintDismissing, setLintDismissing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deletingMemoryId, setDeletingMemoryId] = useState<number | null>(null);

  // The server dismisses on the row's saved text, so the controls show only for a text equal to it.
  const handleLintDismissal = async (code: string, dismiss: boolean) => {
    if (!detail?.translationId || lintDismissing) return;
    setLintDismissing(true);
    setErrorMessage(null);
    try {
      const { lintDismissals } = await workspaceApi.setLintDismissal(detail.translationId, dismiss, {
        code,
        sourceText: detail.sourceText ?? detail.englishText ?? '',
        targetText: detail.vietnameseText ?? '',
      });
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
      const updatedData = await workspaceApi.unapproveString(detail.translationId);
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

    const refused = isProtectedStatus(detail.status);
    setConfirmDialog({
      action: 'delete-translation',
      rowId: selectedId,
      translationId: detail.translationId,
      refused,
      title: refused ? 'Không xóa được chuỗi này' : 'Xóa chuỗi này?',
      description: refused
        ? `${detail.stringKey || detail.instanceId} đã duyệt hoặc đã sửa tay nên được giữ lại. Muốn xóa, hãy bỏ duyệt hoặc đổi trạng thái của chuỗi trước.`
        : `${detail.stringKey || detail.instanceId} và lịch sử phiên bản của nó sẽ bị xóa vĩnh viễn.`,
      confirmLabel: 'Xóa chuỗi',
      tone: refused ? 'warning' : 'danger',
    });
  };

  const handleDeleteSemanticMemory = async (memoryId: number) => {
    if (!detail || deletingMemoryId !== null) {
      return;
    }

    setDeletingMemoryId(memoryId);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      await workspaceApi.deleteSemanticMemory(memoryId);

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

  return {
    unapproving,
    deleting,
    setDeleting,
    deletingMemoryId,
    lintDismissFor,
    handleUnapprove,
    handleDelete,
    handleDeleteSemanticMemory,
  };
}
