import type { RefCallback } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Loader2, Undo2 } from 'lucide-react';
import { actionButtonVariants, compactActionButtonBase } from '@/app/workspace/_lib/constants';
import type { useWorkspaceBulkActions } from '@/hooks/workspace/useWorkspaceBulkActions';
import { cn } from '@/lib/utils';

type WorkspaceMessagesProps = {
  errorMessage: string | null;
  optionsError: string | null;
  reloadOptions: () => void;
  listErrorForDisplay: string | null;
  refreshList: () => void;
  successMessage: string | null;
  bulkApproveUndoButtonRef: RefCallback<HTMLButtonElement>;
} & Pick<ReturnType<typeof useWorkspaceBulkActions>, 'bulkApproveUndo' | 'handleUndoBulkApprove' | 'undoingBulkApprove'>;

export function WorkspaceMessages({
  errorMessage,
  optionsError,
  reloadOptions,
  listErrorForDisplay,
  refreshList,
  successMessage,
  bulkApproveUndo,
  bulkApproveUndoButtonRef,
  handleUndoBulkApprove,
  undoingBulkApprove,
}: WorkspaceMessagesProps) {
  return (
    <>
      <AnimatePresence>
        {errorMessage ? (
          <motion.div
            key="error-message"
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            role="alert"
            className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700"
          >
            {errorMessage}
          </motion.div>
        ) : null}
      </AnimatePresence>

      <AnimatePresence>
        {optionsError ? (
          <motion.div
            key="options-error"
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700"
          >
            {optionsError}
            <button type="button" onClick={reloadOptions} className={cn(compactActionButtonBase, actionButtonVariants.outline, 'normal-case tracking-normal')}>
              Tải lại lựa chọn
            </button>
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
    </>
  );
}
