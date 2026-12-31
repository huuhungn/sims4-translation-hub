import { useCallback, useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import {
  WORKSPACE_DEFAULT_PAGE_SIZE,
  clampWorkspacePageSize,
  getJumpEndMessage,
} from '@/app/workspace/_lib/paging';
import type { WorkspaceListItem } from '@/contracts/workspace';
import type { useWorkspaceList } from '@/hooks/workspace/useWorkspaceList';
import type { useWorkspaceScope } from '@/hooks/workspace/useWorkspaceScope';
import { findRowToOpen } from '@/lib/workspace-open-row';
import { getPageJumpStep, PAGE_JUMP_LIMIT, pageJumpRowKey, type PageJump } from '@/lib/workspace-page-jump';

/** The moves between list pages, and the row that opens after a page has loaded. */
export function usePageJump({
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
}: Pick<
  ReturnType<typeof useWorkspaceScope>,
  | 'scopeKey'
  | 'statusFilter'
  | 'sourceFilter'
  | 'aiScoreFilter'
  | 'contentFilter'
  | 'deferredSearchQuery'
  | 'sortOrder'
> & {
  items: WorkspaceListItem[];
  itemsRef: RefObject<WorkspaceListItem[]>;
  listState: ReturnType<typeof useWorkspaceList>['listState'];
  loadedWorkspacePage: ReturnType<typeof useWorkspaceList>['loadedPage'];
  workspacePage: number;
  workspacePageSize: number;
  workspaceTotalPages: number;
  selectedId: string | null;
  selectedIds: string[];
  allWorkspaceSelected: boolean;
  focusedExternalItem: WorkspaceListItem | null;
  hasActiveWorkspaceFilter: boolean;
  setPageJumping: Dispatch<SetStateAction<boolean>>;
  setSelectedId: Dispatch<SetStateAction<string | null>>;
  setWorkspacePage: ReturnType<typeof useWorkspaceList>['setPage'];
  setWorkspacePageSize: ReturnType<typeof useWorkspaceList>['setPageSize'];
  setErrorMessage: Dispatch<SetStateAction<string | null>>;
  setSuccessMessage: Dispatch<SetStateAction<string | null>>;
  renameRow: (previousId: string, nextId: string) => void;
  clearSelection: () => void;
  refreshList: () => void;
}) {
  const [pageJumpValue, setPageJumpValue] = useState('1');
  const [pageSizeValue, setPageSizeValue] = useState(String(WORKSPACE_DEFAULT_PAGE_SIZE));

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- moved as is.
    setPageJumpValue(String(workspacePage));
  }, [workspacePage]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- moved as is.
    setPageSizeValue(String(workspacePageSize));
  }, [workspacePageSize]);

  // A move to the next unapproved row that waits for another page. `from` and `fromState` are what the list showed at
  // the start. Until it ends the draft, the ticks and the open row are locked: the landing would drop a change to them.
  const pageJumpRef = useRef<(PageJump & { from: { page: number }; fromState: typeof listState }) | null>(null);
  const setPageJump = useCallback((jump: typeof pageJumpRef.current) => {
    pageJumpRef.current = jump;
    setPageJumping(jump !== null);
  }, [setPageJumping]);
  useEffect(() => {
    setPageJump(null);
  }, [aiScoreFilter, contentFilter, deferredSearchQuery, scopeKey, setPageJump, sortOrder, sourceFilter, statusFilter, workspacePageSize]);

  // After the draft effect of useDraftEditor above: a rename here changes its ref, and it must not see that with the old selection.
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
    setSuccessMessage,
    setWorkspacePage,
    workspacePage,
    workspaceTotalPages,
  ]);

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
  // eslint-disable-next-line react-hooks/refs -- moved as is; read only in event handlers.
  startPageJumpRef.current = startPageJump;

  return {
    pageJumpRef,
    startPageJumpRef,
    pageJumpValue,
    setPageJumpValue,
    pageSizeValue,
    setPageSizeValue,
    goToWorkspacePage,
    applyPageJumpValue,
    applyPageSizeValue,
  };
}
