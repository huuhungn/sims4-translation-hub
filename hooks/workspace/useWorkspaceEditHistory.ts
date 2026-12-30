import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react';
import { EDIT_HISTORY_LIMIT } from '@/app/workspace/_lib/constants';
import type { SaveState, WorkspaceEditOperation, WorkspaceTextChange } from '@/app/workspace/_lib/types';
import type { WorkspaceDetail, WorkspaceListItem } from '@/contracts/workspace';

/** Unsaved find-and-replace edits of the listed rows, with their undo and redo. */
export function useWorkspaceEditHistory({
  setItems,
  setDetail,
  selectedIdRef,
  initialDraftTextRef,
  draftSyncStateRef,
  setDraftText,
  setSaveState,
  resetDraftHistory,
  refreshWorkspaceData,
  setErrorMessage,
  setSuccessMessage,
}: {
  setItems: Dispatch<SetStateAction<WorkspaceListItem[]>>;
  setDetail: Dispatch<SetStateAction<WorkspaceDetail | null>>;
  selectedIdRef: RefObject<string | null>;
  initialDraftTextRef: RefObject<string>;
  draftSyncStateRef: RefObject<{ dirty: boolean }>;
  setDraftText: Dispatch<SetStateAction<string>>;
  setSaveState: Dispatch<SetStateAction<SaveState>>;
  resetDraftHistory: () => void;
  refreshWorkspaceData: (options?: { list?: boolean; detail?: boolean; suggestions?: boolean }) => void;
  setErrorMessage: Dispatch<SetStateAction<string | null>>;
  setSuccessMessage: Dispatch<SetStateAction<string | null>>;
}) {
  const [pendingTextOverrides, setPendingTextOverrides] = useState<Record<string, string>>({});
  const [historyStack, setHistoryStack] = useState<WorkspaceEditOperation[]>([]);
  const [futureStack, setFutureStack] = useState<WorkspaceEditOperation[]>([]);
  const historyStackRef = useRef<WorkspaceEditOperation[]>([]);
  const futureStackRef = useRef<WorkspaceEditOperation[]>([]);
  const pendingTextOverridesRef = useRef<Record<string, string>>({});
  const canUndo = historyStack.length > 0;
  const canRedo = futureStack.length > 0;
  const hasUnsavedReplacements = Object.keys(pendingTextOverrides).length > 0;
  const showReplaceHistoryControls = canUndo || canRedo || hasUnsavedReplacements;

  useEffect(() => {
    historyStackRef.current = historyStack;
  }, [historyStack]);

  useEffect(() => {
    futureStackRef.current = futureStack;
  }, [futureStack]);

  useEffect(() => {
    pendingTextOverridesRef.current = pendingTextOverrides;
  }, [pendingTextOverrides]);

  useEffect(() => {
    if (Object.keys(pendingTextOverrides).length === 0) {
      return;
    }

    setItems((current) =>
      current.map((item) => {
        const overrideText = pendingTextOverrides[item.id];
        return overrideText === undefined ? item : { ...item, vietnameseText: overrideText, translatedText: overrideText };
      })
    );
  }, [pendingTextOverrides, setItems]);

  const applyTextChanges = useCallback((changes: WorkspaceTextChange[], direction: 'undo' | 'redo') => {
    if (changes.length === 0) {
      return;
    }

    const nextTextById = new Map<string, string>();
    for (const change of changes) {
      nextTextById.set(change.id, direction === 'undo' ? change.previous : change.next);
    }

    setItems((current) =>
      current.map((item) => {
        const nextText = nextTextById.get(item.id);
        return nextText === undefined ? item : { ...item, vietnameseText: nextText, translatedText: nextText };
      })
    );

    setPendingTextOverrides((current) => {
      const nextOverrides = { ...current };
      nextTextById.forEach((nextText, id) => {
        nextOverrides[id] = nextText;
      });
      return nextOverrides;
    });

    setDetail((current) =>
      current && nextTextById.has(current.id)
        ? {
            ...current,
            vietnameseText: nextTextById.get(current.id) as string,
            translatedText: nextTextById.get(current.id) as string,
          }
        : current
    );

    const activeSelectedId = selectedIdRef.current;
    if (activeSelectedId !== null && nextTextById.has(activeSelectedId)) {
      const nextSelectedText = nextTextById.get(activeSelectedId) as string;
      initialDraftTextRef.current = nextSelectedText;
      setDraftText(nextSelectedText);
      setSaveState('idle');
      resetDraftHistory();
      draftSyncStateRef.current.dirty = false;
    }
  }, [
    draftSyncStateRef,
    initialDraftTextRef,
    resetDraftHistory,
    selectedIdRef,
    setDetail,
    setDraftText,
    setItems,
    setSaveState,
  ]);

  const pushEditOperation = useCallback((operation: WorkspaceEditOperation) => {
    if (operation.changes.length === 0) {
      return;
    }

    setHistoryStack((current) => {
      const next = [...current, operation];
      if (next.length > EDIT_HISTORY_LIMIT) {
        return next.slice(next.length - EDIT_HISTORY_LIMIT);
      }
      return next;
    });
    setFutureStack([]);
  }, []);

  const handleUndo = useCallback(() => {
    const stack = historyStackRef.current;
    if (stack.length === 0) {
      return;
    }

    const operation = stack[stack.length - 1];
    applyTextChanges(operation.changes, 'undo');
    setHistoryStack((current) => current.slice(0, -1));
    setFutureStack((current) => [...current, operation]);
    setErrorMessage(null);
    setSuccessMessage(operation.label === 'bulk_replace' ? 'Đã hoàn tác lần thay thế.' : 'Đã hoàn tác.');
  }, [applyTextChanges, setErrorMessage, setSuccessMessage]);

  const handleRedo = useCallback(() => {
    const stack = futureStackRef.current;
    if (stack.length === 0) {
      return;
    }

    const operation = stack[stack.length - 1];
    applyTextChanges(operation.changes, 'redo');
    setFutureStack((current) => current.slice(0, -1));
    setHistoryStack((current) => {
      const next = [...current, operation];
      if (next.length > EDIT_HISTORY_LIMIT) {
        return next.slice(next.length - EDIT_HISTORY_LIMIT);
      }
      return next;
    });
    setErrorMessage(null);
    setSuccessMessage(operation.label === 'bulk_replace' ? 'Đã làm lại lần thay thế.' : 'Đã làm lại.');
  }, [applyTextChanges, setErrorMessage, setSuccessMessage]);

  const handleClearUnsavedReplacements = useCallback(() => {
    if (Object.keys(pendingTextOverridesRef.current).length === 0) {
      return;
    }
    setPendingTextOverrides({});
    setHistoryStack([]);
    setFutureStack([]);
    setSaveState('idle');
    refreshWorkspaceData({ list: true, detail: true, suggestions: false });
    setSuccessMessage('Đã xóa các thay thế cục bộ và tải lại các dòng của Không gian dịch.');
  }, [refreshWorkspaceData, setSaveState, setSuccessMessage]);

  return {
    pendingTextOverrides,
    setPendingTextOverrides,
    setHistoryStack,
    setFutureStack,
    canUndo,
    canRedo,
    hasUnsavedReplacements,
    showReplaceHistoryControls,
    applyTextChanges,
    pushEditOperation,
    handleUndo,
    handleRedo,
    handleClearUnsavedReplacements,
  };
}
