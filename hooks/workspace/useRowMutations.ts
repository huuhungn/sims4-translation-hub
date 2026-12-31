import { startTransition, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { EDITOR_ID } from '@/app/workspace/_lib/constants';
import { normalizeWorkspaceOption } from '@/app/workspace/_lib/suggestion-options';
import type { WorkspaceDetail, WorkspaceListItem } from '@/contracts/workspace';
import type { WorkspaceSuggestion } from '@/contracts/workspace-options';
import type { useDraftEditor } from '@/hooks/workspace/useDraftEditor';
import type { useWorkspaceEditHistory } from '@/hooks/workspace/useWorkspaceEditHistory';
import type { useWorkspaceList } from '@/hooks/workspace/useWorkspaceList';
import type { WorkspaceFilter } from '@/hooks/workspace/useWorkspaceScope';
import type { TranslationStatus } from '@/types';

/** What the list, the open row and its draft become after a row changed or was removed on the server. */
export function useRowMutations({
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
}: Pick<ReturnType<typeof useWorkspaceList>, 'items' | 'setItems' | 'removeItem' | 'removeItems' | 'replaceItem'> &
  Pick<
    ReturnType<typeof useDraftEditor>,
    'draftText' | 'setDraftText' | 'setSaveState' | 'initialDraftTextRef' | 'draftSyncStateRef' | 'resetDraftHistory'
  > &
  Pick<ReturnType<typeof useWorkspaceEditHistory>, 'setPendingTextOverrides'> & {
    visibleItems: WorkspaceListItem[];
    selectedId: string | null;
    selectedIdRef: RefObject<string | null>;
    statusFilter: WorkspaceFilter;
    setDetail: Dispatch<SetStateAction<WorkspaceDetail | null>>;
    setSuggestions: Dispatch<SetStateAction<WorkspaceSuggestion[]>>;
    setSelectedId: Dispatch<SetStateAction<string | null>>;
    setSelectedIds: Dispatch<SetStateAction<string[]>>;
    setFocusedExternalItem: Dispatch<SetStateAction<WorkspaceListItem | null>>;
    setAllWorkspaceSelected: Dispatch<SetStateAction<boolean>>;
    setDetailRefreshToken: Dispatch<SetStateAction<number>>;
    renameRow: (previousId: string, nextId: string) => void;
  }) {
  const updateSelectedItem = (id: string, patch: Partial<WorkspaceListItem>) => {
    replaceItem(id, patch);
  };

  const promoteSourceRowToTarget = (
    sourceRowId: string,
    translationId: number,
    patch: Partial<WorkspaceListItem> = {}
  ) => {
    const targetRowId = `target:${translationId}`;
    const updatedAt = patch.updatedAt ?? new Date().toISOString();
    const rowPatch: Partial<WorkspaceListItem> = {
      ...patch,
      id: targetRowId,
      translationId,
      updatedAt,
      lastEditedBy: EDITOR_ID,
    };

    // Not replaceItem: it updates the list in a transition, after the selection already has the new id.
    setItems((current) => current.map((item) => (item.id === sourceRowId ? { ...item, ...rowPatch } : item)));
    setDetail((current) =>
      current && current.id === sourceRowId
        ? {
            ...current,
            ...rowPatch,
          }
        : current
    );
    renameRow(sourceRowId, targetRowId);
    return targetRowId;
  };

  const applyWorkspaceRowSnapshot = (workspaceRow: WorkspaceDetail | undefined | null) => {
    if (!workspaceRow) return;

    const isSameRow = (row: WorkspaceListItem) =>
      row.id === workspaceRow.id ||
      (workspaceRow.translationId !== null && row.translationId === workspaceRow.translationId) ||
      (workspaceRow.sourceId !== null && row.sourceId === workspaceRow.sourceId);
    setItems((current) => current.map((item) => (isSameRow(item) ? { ...item, ...workspaceRow } : item)));
    setDetail((current) => (current && isSameRow(current) ? { ...current, ...workspaceRow } : current));
    setFocusedExternalItem((current) => (current && isSameRow(current) ? { ...current, ...workspaceRow } : current));
    for (const item of visibleItems) if (isSameRow(item)) renameRow(item.id, workspaceRow.id);
    // The selection may have moved while the request ran; the options on screen belong to the selected row.
    const selectedRow = visibleItems.find((item) => item.id === selectedIdRef.current);
    if (selectedRow && isSameRow(selectedRow)) setSuggestions((workspaceRow.options ?? []).map(normalizeWorkspaceOption));
  };

  const clearEditorState = () => {
    setDetail(null);
    setSelectedId(null);
    initialDraftTextRef.current = '';
    setDraftText('');
    setSaveState('idle');
    resetDraftHistory();
    draftSyncStateRef.current = { selectedId: null, sourceKey: null, dirty: false };
    setDetailRefreshToken((current) => current + 1);
  };

  const removeItemAndAdvance = (id: string) => {
    const currentIndex = items.findIndex((item) => item.id === id);
    const remainingItems = items.filter((item) => item.id !== id);
    const nextId = remainingItems[currentIndex]?.id ?? remainingItems[currentIndex - 1]?.id ?? null;

    startTransition(() => {
      removeItem(id);
    });
    setPendingTextOverrides((current) => {
      if (!(id in current)) {
        return current;
      }
      const next = { ...current };
      delete next[id];
      return next;
    });

    if (!nextId) {
      clearEditorState();
      return;
    }

    setSelectedId(nextId);
  };

  const applyBulkRemoval = (deletedIds: string[]) => {
    const deletedSet = new Set(deletedIds);
    const currentIndex = selectedId === null ? -1 : items.findIndex((item) => item.id === selectedId);
    const remainingItems = items.filter((item) => !deletedSet.has(item.id));

    startTransition(() => {
      removeItems(deletedIds);
    });
    setPendingTextOverrides((current) => {
      const next = { ...current };
      deletedSet.forEach((id) => {
        delete next[id];
      });
      return next;
    });
    setAllWorkspaceSelected(false);
    setSelectedIds([]);

    if (remainingItems.length === 0) {
      clearEditorState();
      return;
    }

    if (selectedId !== null && deletedSet.has(selectedId)) {
      const nextCandidate = remainingItems[currentIndex] ?? remainingItems[currentIndex - 1] ?? remainingItems[0];
      setSelectedId(nextCandidate?.id ?? null);
      setDetail(null);
      return;
    }

    setSelectedId((current) =>
      current && remainingItems.some((item) => item.id === current) ? current : remainingItems[0].id
    );
  };

  const prependHistory = (version: number, editSource: string, vietnameseText: string) => {
    setDetail((current) => {
      if (!current || !selectedId || current.id !== selectedId) return current;
      return {
        ...current,
        history: [
          {
            id: -Date.now(),
            version,
            vietnameseText,
            editedBy: EDITOR_ID,
            editSource,
            createdAt: new Date().toISOString(),
          },
          ...current.history,
        ],
      };
    });
  };

  const applySingleStatusChange = (
    id: string,
    nextStatus: TranslationStatus,
    version: number,
    updatedAt: string,
    editSource: string
  ) => {
    const nextText = draftText.trim();

    updateSelectedItem(id, {
      status: nextStatus,
      version,
      updatedAt,
      lastEditedBy: EDITOR_ID,
      vietnameseText: nextText,
      translatedText: nextText,
    });

    setDetail((current) =>
      current && current.id === id
        ? {
            ...current,
            status: nextStatus,
            version,
            updatedAt,
            lastEditedBy: EDITOR_ID,
            vietnameseText: nextText,
            translatedText: nextText,
          }
        : current
    );

    prependHistory(version, editSource, nextText);

    if (statusFilter !== 'all' && nextStatus !== statusFilter) {
      removeItemAndAdvance(id);
    }
  };

  return {
    updateSelectedItem,
    promoteSourceRowToTarget,
    applyWorkspaceRowSnapshot,
    clearEditorState,
    removeItemAndAdvance,
    applyBulkRemoval,
    applySingleStatusChange,
  };
}
