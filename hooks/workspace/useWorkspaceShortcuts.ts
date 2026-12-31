import { useCallback, useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { hasBlockingEvaluationRisk, isSafeRecommendedWorkspaceOption } from '@/app/workspace/_lib/suggestion-quality';
import type { WorkspaceConfirmDialogState } from '@/app/workspace/_lib/types';
import type { WorkspaceListItem } from '@/contracts/workspace';
import type { WorkspaceSuggestion } from '@/contracts/workspace-options';
import type { useDraftEditor } from '@/hooks/workspace/useDraftEditor';
import type { useFindReplace } from '@/hooks/workspace/useFindReplace';
import type { usePageJump } from '@/hooks/workspace/usePageJump';
import type { useRowNavigation } from '@/hooks/workspace/useRowNavigation';
import type { useSuggestionActions } from '@/hooks/workspace/useSuggestionActions';
import type { useWorkspaceBulkActions } from '@/hooks/workspace/useWorkspaceBulkActions';
import type { useWorkspaceEditHistory } from '@/hooks/workspace/useWorkspaceEditHistory';
import { BEFORE_PALETTE_OPEN_EVENT } from '@/lib/command-palette';
import {
  findNextUnapprovedIndex,
  getWorkspaceKeyFocus,
  getWorkspaceRowKeyAction,
  getWorkspaceShortcutAction,
} from '@/lib/workspace-shortcuts';

/** The keyboard shortcuts of the page: rows, approval, options, the draft, find and replace, undo and redo. */
export function useWorkspaceShortcuts({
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
}: Pick<
  ReturnType<typeof useDraftEditor>,
  | 'draftText'
  | 'draftTextareaRef'
  | 'handleEditSuggestion'
  | 'handleCopySourceToDraft'
  | 'insertIntoDraft'
  | 'handleDraftUndo'
  | 'handleDraftRedo'
> &
  Pick<ReturnType<typeof useWorkspaceEditHistory>, 'handleUndo' | 'handleRedo'> &
  Pick<ReturnType<typeof usePageJump>, 'pageJumpRef' | 'startPageJumpRef'> &
  Pick<ReturnType<typeof useRowNavigation>, 'draftBlocksMoveRef' | 'selectNextWorkspaceRow'> &
  Pick<ReturnType<typeof useSuggestionActions>, 'warningApproval' | 'handleApproveSuggestion'> &
  Pick<ReturnType<typeof useWorkspaceBulkActions>, 'handleBulkApprove'> &
  Pick<ReturnType<typeof useFindReplace>, 'replaceModalOpen' | 'openFindReplaceModal'> & {
    confirmDialog: WorkspaceConfirmDialogState;
    selectedId: string | null;
    selectedIds: string[];
    nextMissingTag: string | null;
    savingSuggestion: boolean;
    displaySuggestions: WorkspaceSuggestion[];
    suggestionsLoading: boolean;
    suggestionsLoadedFor: string | null;
    itemsRef: RefObject<WorkspaceListItem[]>;
    suggestionsRef: RefObject<WorkspaceSuggestion[]>;
    setSelectedId: Dispatch<SetStateAction<string | null>>;
    setSelectedIds: Dispatch<SetStateAction<string[]>>;
    setAllWorkspaceSelected: Dispatch<SetStateAction<boolean>>;
    setErrorMessage: Dispatch<SetStateAction<string | null>>;
  }) {
  const handleApproveSuggestionRef = useRef(handleApproveSuggestion);
  const handleBulkApproveRef = useRef(handleBulkApprove);
  // eslint-disable-next-line react-hooks/refs -- moved as is; read only in event handlers.
  handleApproveSuggestionRef.current = handleApproveSuggestion;
  // eslint-disable-next-line react-hooks/refs -- moved as is; read only in event handlers.
  handleBulkApproveRef.current = handleBulkApprove;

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
  }, [selectNextWorkspaceRow, selectedId, setErrorMessage, suggestionsLoadedFor, suggestionsRef]);

  const handleApproveRecommendedAndAdvanceRef = useRef(handleApproveRecommendedAndAdvance);
  // eslint-disable-next-line react-hooks/refs -- moved as is; read only in event handlers.
  handleApproveRecommendedAndAdvanceRef.current = handleApproveRecommendedAndAdvance;

  // The palette can replace the open row or leave the page: an unsaved draft stops it, like the row keys below.
  useEffect(() => {
    const onBeforePaletteOpen = (event: Event) => {
      if (draftBlocksMoveRef.current()) event.preventDefault();
    };
    window.addEventListener(BEFORE_PALETTE_OPEN_EVENT, onBeforePaletteOpen);
    return () => window.removeEventListener(BEFORE_PALETTE_OPEN_EVENT, onBeforePaletteOpen);
  }, [draftBlocksMoveRef]);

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
    draftBlocksMoveRef,
    draftText,
    draftTextareaRef,
    handleCopySourceToDraft,
    handleDraftRedo,
    handleDraftUndo,
    handleEditSuggestion,
    handleRedo,
    handleUndo,
    insertIntoDraft,
    itemsRef,
    nextMissingTag,
    openFindReplaceModal,
    pageJumpRef,
    replaceModalOpen,
    savingSuggestion,
    selectedId,
    selectedIds.length,
    setAllWorkspaceSelected,
    setSelectedId,
    setSelectedIds,
    startPageJumpRef,
    suggestionsLoadedFor,
    suggestionsLoading,
    suggestionsRef,
    warningApproval,
  ]);
}
