import type { Dispatch, SetStateAction } from 'react';
import type { WorkspaceConfirmDialogState } from '@/app/workspace/_lib/types';
import { WorkspaceConfirmDialog } from '@/components/workspace/WorkspaceConfirmDialog';
import type { useSuggestionActions } from '@/hooks/workspace/useSuggestionActions';
import type { useWorkspaceBulkActions } from '@/hooks/workspace/useWorkspaceBulkActions';

type WorkspacePageDialogsProps = {
  confirmDialog: WorkspaceConfirmDialogState;
  setConfirmDialog: Dispatch<SetStateAction<WorkspaceConfirmDialogState>>;
  handleConfirmDialog: () => Promise<void>;
  errorMessage: string | null;
  deleting: boolean;
  cancellingQueue: boolean;
  selectNextWorkspaceRow: () => void;
} & Pick<
  ReturnType<typeof useWorkspaceBulkActions>,
  'bulkDeleting' | 'bulkEvaluating' | 'bulkEvaluateApproving' | 'bulkBatchTranslating'
> &
  Pick<
    ReturnType<typeof useSuggestionActions>,
    | 'deletingSuggestionId'
    | 'warningApproval'
    | 'setWarningApproval'
    | 'warningReason'
    | 'setWarningReason'
    | 'approvingSuggestionId'
    | 'handleApproveSuggestion'
  >;

export function WorkspacePageDialogs({
  confirmDialog,
  setConfirmDialog,
  handleConfirmDialog,
  errorMessage,
  deletingSuggestionId,
  deleting,
  cancellingQueue,
  bulkDeleting,
  bulkEvaluating,
  bulkEvaluateApproving,
  bulkBatchTranslating,
  warningApproval,
  setWarningApproval,
  warningReason,
  setWarningReason,
  approvingSuggestionId,
  handleApproveSuggestion,
  selectNextWorkspaceRow,
}: WorkspacePageDialogsProps) {
  return (
    <>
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
        confirmDisabled={confirmDialog?.action === 'delete-translation' && confirmDialog.refused}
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
    </>
  );
}
