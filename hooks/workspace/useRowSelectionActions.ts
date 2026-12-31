import { useCallback, type Dispatch, type SetStateAction } from 'react';
import type { WorkspaceListItem } from '@/contracts/workspace';
import type { usePageJump } from '@/hooks/workspace/usePageJump';
import type { useWorkspaceSelection } from '@/hooks/workspace/useWorkspaceSelection';
import { formatNumber } from '@/lib/format-number';

/** Opens and ticks rows: one row, all loaded rows, or the whole scope. Nothing changes while a page jump runs. */
export function useRowSelectionActions({
  pageJumpRef,
  allVisibleSelected,
  selectableVisibleItemIds,
  totalItems,
  selectionHandleInteraction,
  selectionHandleCheckboxInteraction,
  setAllWorkspaceSelected,
  setSelectedIds,
  setSuccessMessage,
}: Pick<ReturnType<typeof usePageJump>, 'pageJumpRef'> &
  Pick<ReturnType<typeof useWorkspaceSelection<WorkspaceListItem>>, 'setSelectedIds'> & {
    allVisibleSelected: boolean;
    selectableVisibleItemIds: string[];
    totalItems: number;
    selectionHandleInteraction: ReturnType<typeof useWorkspaceSelection<WorkspaceListItem>>['handleInteraction'];
    selectionHandleCheckboxInteraction: ReturnType<
      typeof useWorkspaceSelection<WorkspaceListItem>
    >['handleCheckboxInteraction'];
    setAllWorkspaceSelected: Dispatch<SetStateAction<boolean>>;
    setSuccessMessage: Dispatch<SetStateAction<string | null>>;
  }) {
  const handleInteraction = useCallback((
    event: React.MouseEvent<HTMLElement>,
    id: string,
    index: number,
    isCheckboxClick = false
  ) => {
    if (pageJumpRef.current) return;
    if (isCheckboxClick) {
      setAllWorkspaceSelected(false);
    }
    selectionHandleInteraction(event, id, index, isCheckboxClick);
  }, [pageJumpRef, selectionHandleInteraction, setAllWorkspaceSelected]);

  const handleCheckboxInteraction = useCallback((id: string, index: number) => {
    if (pageJumpRef.current) return;
    setAllWorkspaceSelected(false);
    selectionHandleCheckboxInteraction(id, index);
  }, [pageJumpRef, selectionHandleCheckboxInteraction, setAllWorkspaceSelected]);

  const toggleSelectAllVisible = useCallback(() => {
    if (pageJumpRef.current) return;
    setAllWorkspaceSelected(false);

    if (allVisibleSelected) {
      const selectableSet = new Set(selectableVisibleItemIds);
      setSelectedIds((current) => current.filter((id) => !selectableSet.has(id)));
      return;
    }

    setSelectedIds((current) => [...new Set([...current, ...selectableVisibleItemIds])]);
  }, [allVisibleSelected, pageJumpRef, selectableVisibleItemIds, setAllWorkspaceSelected, setSelectedIds]);

  const selectAllAcrossWorkspace = () => {
    if (pageJumpRef.current) return;
    if (totalItems <= 0) {
      return;
    }

    setAllWorkspaceSelected(true);
    setSelectedIds(selectableVisibleItemIds);
    setSuccessMessage(`Đã chọn tất cả ${formatNumber(totalItems)} chuỗi trong phạm vi Không gian dịch hiện tại.`);
  };

  return { handleInteraction, handleCheckboxInteraction, toggleSelectAllVisible, selectAllAcrossWorkspace };
}
