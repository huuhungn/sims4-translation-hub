import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { EDIT_HISTORY_LIMIT } from '@/app/workspace/_lib/constants';
import type { WorkspaceTextChange } from '@/app/workspace/_lib/types';
import { saveTextChanges } from '@/app/workspace/_lib/save-text-changes';
import { guardPageLeave } from '@/lib/command-palette';
import { formatNumber } from '@/lib/format-number';

type EditHistory = { undo: WorkspaceTextChange[][]; redo: WorkspaceTextChange[][] };
const NO_HISTORY: EditHistory = { undo: [], redo: [] };

const reverse = (changes: WorkspaceTextChange[]) =>
  changes.map(({ id, previous, next }) => ({ id, previous: next, next: previous }));
const push = (stack: WorkspaceTextChange[][], changes: WorkspaceTextChange[]) =>
  changes.length > 0 ? [...stack, changes].slice(-EDIT_HISTORY_LIMIT) : stack;

/** Saves find-and-replace changes to the hub, with their undo and redo, which save the other text again. */
export function useWorkspaceEditHistory({
  refreshWorkspaceData,
  setErrorMessage,
  setSuccessMessage,
}: {
  refreshWorkspaceData: (options?: { list?: boolean; detail?: boolean; suggestions?: boolean }) => void;
  setErrorMessage: Dispatch<SetStateAction<string | null>>;
  setSuccessMessage: Dispatch<SetStateAction<string | null>>;
}) {
  const [history, setHistory] = useState(NO_HISTORY);
  const [saveProgress, setSaveProgress] = useState<{ saved: number; total: number } | null>(null);
  const savingRef = useRef(false);
  const saving = saveProgress !== null;

  // Leaving now would drop the rows that are still waiting.
  useEffect(() => (saving ? guardPageLeave(() => true) : undefined), [saving]);

  /** Saves the changes and says how it went. `left` are the rows that were not tried or failed, without the conflicts. */
  const save = useCallback(
    async (changes: WorkspaceTextChange[], doneMessage: string) => {
      savingRef.current = true;
      setErrorMessage(null);
      setSuccessMessage(null);
      setSaveProgress({ saved: 0, total: changes.length });
      const result = await saveTextChanges(changes, (saved) => setSaveProgress({ saved, total: changes.length }));
      savingRef.current = false;
      setSaveProgress(null);
      refreshWorkspaceData({ list: true, detail: true, suggestions: false });

      const saved = `${doneMessage} ${formatNumber(result.saved.length)} dòng.`;
      const problems = [
        result.conflicts > 0
          ? `Bỏ qua ${formatNumber(result.conflicts)} dòng vì nội dung trên máy chủ vừa đổi, hãy xem lại bản mới.`
          : '',
        result.error ? `Còn ${formatNumber(result.left.length)} dòng chưa ghi: ${result.error}` : '',
      ].filter(Boolean);
      if (problems.length > 0) setErrorMessage([saved, ...problems].join(' '));
      else setSuccessMessage(saved);
      return { ...result, complete: problems.length === 0 };
    },
    [refreshWorkspaceData, setErrorMessage, setSuccessMessage]
  );

  const saveReplacements = useCallback(
    async (changes: WorkspaceTextChange[]) => {
      if (savingRef.current || changes.length === 0) return false;
      const { saved, complete } = await save(changes, 'Đã thay và ghi');
      if (saved.length > 0) setHistory((current) => ({ undo: push(current.undo, saved), redo: [] }));
      return complete;
    },
    [save]
  );

  const handleUndo = useCallback(async () => {
    const changes = history.undo.at(-1);
    if (savingRef.current || !changes) return;
    const { saved, left } = await save(reverse(changes), 'Đã hoàn tác');
    setHistory((current) => ({
      undo: push(current.undo.filter((entry) => entry !== changes), reverse(left)),
      redo: push(current.redo, reverse(saved)),
    }));
  }, [history.undo, save]);

  const handleRedo = useCallback(async () => {
    const changes = history.redo.at(-1);
    if (savingRef.current || !changes) return;
    const { saved, left } = await save(changes, 'Đã làm lại');
    setHistory((current) => ({
      undo: push(current.undo, saved),
      redo: push(current.redo.filter((entry) => entry !== changes), left),
    }));
  }, [history.redo, save]);

  const clearEditHistory = useCallback(() => setHistory(NO_HISTORY), []);

  return {
    canUndo: history.undo.length > 0 && !saving,
    canRedo: history.redo.length > 0 && !saving,
    showReplaceHistoryControls: history.undo.length > 0 || history.redo.length > 0,
    saveProgress,
    saveReplacements,
    clearEditHistory,
    handleUndo,
    handleRedo,
  };
}
