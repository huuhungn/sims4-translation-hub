import { useCallback, useEffect, useEffectEvent, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { VirtuosoHandle } from 'react-virtuoso';
import * as workspaceApi from '@/app/workspace/_lib/workspace-api';
import type { WorkspaceListItem } from '@/contracts/workspace';
import type { useDraftEditor } from '@/hooks/workspace/useDraftEditor';
import type { usePageJump } from '@/hooks/workspace/usePageJump';
import { buildWorkspaceFocusHref } from '@/lib/workspace-url';

/** The moves from row to row: scrolling to the open row, the unsaved-draft guard, the next row and a row of the audit. */
export function useRowNavigation({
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
}: Pick<ReturnType<typeof useDraftEditor>, 'draftText' | 'initialDraftTextRef' | 'draftSyncStateRef'> &
  Pick<ReturnType<typeof usePageJump>, 'pageJumpRef' | 'startPageJumpRef'> & {
  visibleItems: WorkspaceListItem[];
  selectedId: string | null;
  selectedProjectId: string | null;
  virtuosoRef: RefObject<VirtuosoHandle | null>;
  itemsRef: RefObject<WorkspaceListItem[]>;
  selectedIdRef: RefObject<string | null>;
  setSelectedId: Dispatch<SetStateAction<string | null>>;
  setFocusedExternalItem: Dispatch<SetStateAction<WorkspaceListItem | null>>;
  setHighlightedExternalRowId: Dispatch<SetStateAction<string | null>>;
  setErrorMessage: Dispatch<SetStateAction<string | null>>;
  setSuccessMessage: Dispatch<SetStateAction<string | null>>;
}) {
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

  const draftBlocksMove = () => {
    const unsaved = draftSyncStateRef.current.dirty && draftText !== initialDraftTextRef.current;
    if (unsaved) setErrorMessage('Bản nháp của dòng này chưa lưu. Hãy bấm Lưu hoặc Đặt lại rồi chuyển dòng.');
    return unsaved;
  };
  const draftBlocksMoveRef = useRef(draftBlocksMove);
  // eslint-disable-next-line react-hooks/refs -- moved as is; read only in event handlers.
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
      const { item, rowId } = await workspaceApi.fetchRowToOpen(translationId);
      if (overtaken()) return;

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
  // eslint-disable-next-line react-hooks/refs -- moved as is; read only in event handlers.
  openAuditRowRef.current = openAuditRow;
  // The same function on every render, so typing a draft does not render the list again.
  const handleOpenAuditRow = useCallback((translationId: number) => void openAuditRowRef.current(translationId), []);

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
  }, [itemsRef, selectedIdRef, setSelectedId, startPageJumpRef]);

  return { draftBlocksMoveRef, handleOpenAuditRow, selectNextWorkspaceRow };
}
