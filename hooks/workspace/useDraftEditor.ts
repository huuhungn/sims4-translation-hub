import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { DRAFT_HISTORY_LIMIT, DRAFT_TYPING_COALESCE_MS } from '@/app/workspace/_lib/constants';
import type { DraftHistoryEntry, DraftSelectionRange, SaveState } from '@/app/workspace/_lib/types';
import type { WorkspaceDetail } from '@/contracts/workspace';
import type { WorkspaceSuggestion } from '@/contracts/workspace-options';

/** The draft of the open row: its text, its own undo and redo, and the selection in the textarea. */
export function useDraftEditor({
  detail,
  selectedId,
  detailMutationLocked,
  savingSuggestion,
  setEditingSuggestionId,
}: {
  detail: WorkspaceDetail | null;
  selectedId: string | null;
  detailMutationLocked: boolean;
  savingSuggestion: boolean;
  setEditingSuggestionId: Dispatch<SetStateAction<number | null>>;
}) {
  const [draftText, setDraftText] = useState('');
  const [draftUndoStack, setDraftUndoStack] = useState<DraftHistoryEntry[]>([]);
  const [draftRedoStack, setDraftRedoStack] = useState<DraftHistoryEntry[]>([]);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const draftTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const draftSelectionRef = useRef<DraftSelectionRange | null>(null);
  const draftUndoStackRef = useRef<DraftHistoryEntry[]>([]);
  const draftRedoStackRef = useRef<DraftHistoryEntry[]>([]);
  const lastDraftHistoryRef = useRef<{ reason: DraftHistoryEntry['reason']; timestamp: number } | null>(null);
  const initialDraftTextRef = useRef('');
  const draftSyncStateRef = useRef<{
    selectedId: string | null;
    sourceKey: string | null;
    dirty: boolean;
  }>({
    selectedId: null,
    sourceKey: null,
    dirty: false,
  });

  const rememberDraftSelection = useCallback((target: HTMLTextAreaElement | null) => {
    if (!target) return;
    draftSelectionRef.current = {
      start: target.selectionStart,
      end: target.selectionEnd,
    };
  }, []);
  const resetDraftHistory = useCallback(() => {
    setDraftUndoStack([]);
    setDraftRedoStack([]);
    draftUndoStackRef.current = [];
    draftRedoStackRef.current = [];
    lastDraftHistoryRef.current = null;
  }, []);
  const loadDraftBaseline = useCallback(
    (nextText: string, options?: { focus?: boolean }) => {
      const nextCaret = nextText.length;
      initialDraftTextRef.current = nextText;
      draftSelectionRef.current = { start: nextCaret, end: nextCaret };
      draftSyncStateRef.current.dirty = false;
      setDraftText(nextText);
      setSaveState('idle');
      resetDraftHistory();

      if (options?.focus) {
        window.requestAnimationFrame(() => {
          draftTextareaRef.current?.focus();
          draftTextareaRef.current?.setSelectionRange(nextCaret, nextCaret);
        });
      }
    },
    [resetDraftHistory]
  );
  const setDraftTextWithHistory = useCallback(
    (
      nextText: string,
      nextSelection: DraftSelectionRange | null,
      reason: DraftHistoryEntry['reason']
    ) => {
      const currentText = draftText;
      if (nextText === currentText) return;

      const now = Date.now();
      const currentSelection = draftSelectionRef.current ?? {
        start: currentText.length,
        end: currentText.length,
      };
      const safeNextSelection = nextSelection ?? {
        start: nextText.length,
        end: nextText.length,
      };

      setDraftUndoStack((current) => {
        const nextStack = [...current];
        const last = nextStack.at(-1);
        const lastMeta = lastDraftHistoryRef.current;
        if (
          reason === 'typing' &&
          last &&
          last.reason === 'typing' &&
          lastMeta?.reason === 'typing' &&
          now - lastMeta.timestamp <= DRAFT_TYPING_COALESCE_MS
        ) {
          nextStack[nextStack.length - 1] = {
            ...last,
            next: nextText,
            nextSelection: safeNextSelection,
            timestamp: now,
          };
        } else {
          nextStack.push({
            previous: currentText,
            next: nextText,
            previousSelection: currentSelection,
            nextSelection: safeNextSelection,
            reason,
            timestamp: now,
          });
        }
        lastDraftHistoryRef.current = { reason, timestamp: now };
        return nextStack.slice(-DRAFT_HISTORY_LIMIT);
      });
      setDraftRedoStack([]);
      draftSelectionRef.current = safeNextSelection;
      draftSyncStateRef.current.dirty = true;
      setDraftText(nextText);
      setSaveState('idle');
    },
    [draftText]
  );
  const restoreDraftSelection = useCallback((selection: DraftSelectionRange) => {
    draftSelectionRef.current = selection;
    window.requestAnimationFrame(() => {
      draftTextareaRef.current?.focus();
      draftTextareaRef.current?.setSelectionRange(selection.start, selection.end);
    });
  }, []);
  const handleDraftUndo = useCallback(() => {
    if (detailMutationLocked) return;
    const entry = draftUndoStackRef.current.at(-1);
    if (!entry) return;

    setDraftUndoStack((current) => current.slice(0, -1));
    setDraftRedoStack((current) => [...current, entry].slice(-DRAFT_HISTORY_LIMIT));
    draftSyncStateRef.current.dirty = true;
    setDraftText(entry.previous);
    setSaveState('idle');
    lastDraftHistoryRef.current = null;
    restoreDraftSelection(entry.previousSelection);
  }, [detailMutationLocked, restoreDraftSelection]);
  const handleDraftRedo = useCallback(() => {
    if (detailMutationLocked) return;
    const entry = draftRedoStackRef.current.at(-1);
    if (!entry) return;

    setDraftRedoStack((current) => current.slice(0, -1));
    setDraftUndoStack((current) => [...current, entry].slice(-DRAFT_HISTORY_LIMIT));
    draftSyncStateRef.current.dirty = true;
    setDraftText(entry.next);
    setSaveState('idle');
    lastDraftHistoryRef.current = null;
    restoreDraftSelection(entry.nextSelection);
  }, [detailMutationLocked, restoreDraftSelection]);
  const handleResetDraftToInitial = useCallback(() => {
    if (detailMutationLocked) return;
    loadDraftBaseline(initialDraftTextRef.current, { focus: true });
  }, [detailMutationLocked, loadDraftBaseline]);
  const insertIntoDraft = useCallback(
    (value: string) => {
      if (!value || detailMutationLocked) return;
      const currentText = draftText;
      const selection = draftSelectionRef.current;
      const start = Math.max(0, Math.min(selection?.start ?? currentText.length, currentText.length));
      const end = Math.max(start, Math.min(selection?.end ?? start, currentText.length));
      const nextText = `${currentText.slice(0, start)}${value}${currentText.slice(end)}`;
      const nextCaret = start + value.length;

      draftSelectionRef.current = { start: nextCaret, end: nextCaret };
      setDraftTextWithHistory(nextText, { start: nextCaret, end: nextCaret }, 'insert');

      window.requestAnimationFrame(() => {
        draftTextareaRef.current?.focus();
        draftTextareaRef.current?.setSelectionRange(nextCaret, nextCaret);
      });
    },
    [detailMutationLocked, draftText, setDraftTextWithHistory]
  );
  const handleEditSuggestion = useCallback(
    (suggestion: WorkspaceSuggestion) => {
      if (detailMutationLocked || suggestion.status === 'processing') return;
      setEditingSuggestionId(suggestion.id);
      loadDraftBaseline(suggestion.suggestedText ?? '', { focus: true });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [detailMutationLocked, loadDraftBaseline, setEditingSuggestionId]
  );
  const handleCopySourceToDraft = useCallback(() => {
    const sourceText = detail?.sourceText ?? detail?.englishText ?? '';
    if (!sourceText || savingSuggestion || detailMutationLocked) return;
    setDraftTextWithHistory(sourceText, { start: sourceText.length, end: sourceText.length }, 'replace');
    restoreDraftSelection({ start: sourceText.length, end: sourceText.length });
  }, [detail, detailMutationLocked, restoreDraftSelection, savingSuggestion, setDraftTextWithHistory]);
  const canResetDraftToInitial =
    // eslint-disable-next-line react-hooks/refs -- moved as is; every change of the baseline also sets a state.
    !detailMutationLocked && draftText !== initialDraftTextRef.current;

  useEffect(() => {
    draftUndoStackRef.current = draftUndoStack;
  }, [draftUndoStack]);

  useEffect(() => {
    draftRedoStackRef.current = draftRedoStack;
  }, [draftRedoStack]);

  useEffect(() => {
    if (!selectedId) {
      initialDraftTextRef.current = '';
      draftSyncStateRef.current = { selectedId: null, sourceKey: null, dirty: false };
      // eslint-disable-next-line react-hooks/set-state-in-effect
      resetDraftHistory();
      return;
    }

    if (!detail) {
      return;
    }

    const draftSource =
      detail.humanDraftText?.trim() ||
      (detail.status !== 'approved' && detail.vietnameseText?.trim()
        ? detail.vietnameseText
        : '');
    const sourceKey = JSON.stringify({
      id: detail.id,
      translationId: detail.translationId,
      humanDraftSuggestionId: detail.humanDraftSuggestionId,
      humanDraftText: detail.humanDraftText,
      status: detail.status,
      vietnameseText: detail.vietnameseText,
    });
    const syncState = draftSyncStateRef.current;
    const selectedChanged = syncState.selectedId !== selectedId;
    const sourceChanged = syncState.sourceKey !== sourceKey;

    if (selectedChanged || (sourceChanged && (!syncState.dirty || draftText.trim().length === 0))) {
      loadDraftBaseline(draftSource);
      draftSyncStateRef.current = {
        selectedId,
        sourceKey,
        dirty: false,
      };
      return;
    }

    if (sourceChanged) {
      draftSyncStateRef.current = {
        ...syncState,
        selectedId,
        sourceKey,
      };
    }
  }, [detail, draftText, loadDraftBaseline, resetDraftHistory, selectedId]);

  return {
    draftText,
    setDraftText,
    draftUndoStack,
    draftRedoStack,
    saveState,
    setSaveState,
    draftTextareaRef,
    initialDraftTextRef,
    draftSyncStateRef,
    rememberDraftSelection,
    resetDraftHistory,
    setDraftTextWithHistory,
    handleDraftUndo,
    handleDraftRedo,
    handleResetDraftToInitial,
    insertIntoDraft,
    handleEditSuggestion,
    handleCopySourceToDraft,
    canResetDraftToInitial,
  };
}
