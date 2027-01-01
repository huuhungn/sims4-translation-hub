import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { EDIT_HISTORY_LIMIT } from '@/app/workspace/_lib/constants';
import type { WorkspaceTextChange } from '@/app/workspace/_lib/types';
import { saveTextChanges } from '@/app/workspace/_lib/save-text-changes';
import { guardPageLeave } from '@/lib/command-palette';
import type { WorkspaceListItem } from '@/contracts/workspace';
import { formatNumber } from '@/lib/format-number';

type EditHistory = { undo: WorkspaceTextChange[][]; redo: WorkspaceTextChange[][] };
const NO_HISTORY: EditHistory = { undo: [], redo: [] };

const reverse = (changes: WorkspaceTextChange[]) =>
  changes.map(({ id, previous, next }) => ({ id, previous: next, next: previous }));
const push = (stack: WorkspaceTextChange[][], changes: WorkspaceTextChange[]) =>
  changes.length > 0 ? [...stack, changes].slice(-EDIT_HISTORY_LIMIT) : stack;

/** Saves find-and-replace changes to the hub, with their undo and redo, which save the other text again. */
export function useWorkspaceEditHistory({
  setItems,
  refreshWorkspaceData,
  setErrorMessage,
  setSuccessMessage,
}: {
  setItems: Dispatch<SetStateAction<WorkspaceListItem[]>>;
  refreshWorkspaceData: (options?: { list?: boolean; detail?: boolean; suggestions?: boolean }) => void;
  setErrorMessage: Dispatch<SetStateAction<string | null>>;
  setSuccessMessage: Dispatch<SetStateAction<string | null>>;
}) {
  const [history, setHistory] = useState(NO_HISTORY);
  const [saveProgress, setSaveProgress] = useState<{ saved: number; total: number } | null>(null);
  const savingRef = useRef(false);
  const saving = saveProgress !== null;

  // Leaving now would drop the rows that are still waiting.
  useEffect(() => {
    if (!saving) return;
    return guardPageLeave(() => {
      setErrorMessage('Đang ghi các dòng thay thế. Hãy đợi ghi xong rồi rời trang.');
      return true;
    });
  }, [saving, setErrorMessage]);

  /** Saves the changes and says how it went. */
  const save = useCallback(
    async (changes: WorkspaceTextChange[], doneMessage: string) => {
      savingRef.current = true;
      setErrorMessage(null);
      setSuccessMessage(`Đang ghi ${formatNumber(changes.length)} dòng…`);
      setSaveProgress({ saved: 0, total: changes.length });
      const result = await saveTextChanges(changes, (saved) => setSaveProgress({ saved, total: changes.length }));
      savingRef.current = false;
      setSaveProgress(null);
      // At once, not with the refresh: a search opened before that ends would work on the old text.
      const stored = new Map(result.saved.map(({ id, next }) => [id, next]));
      setItems((current) =>
        current.map((item) => {
          const text = stored.get(item.id);
          return text === undefined ? item : { ...item, vietnameseText: text, translatedText: text };
        })
      );
      refreshWorkspaceData({ list: true, detail: true, suggestions: false });

      const saved = `${doneMessage} ${formatNumber(result.saved.length)} dòng.`;
      const problems = [
        result.saved.length > 0 ? saved : '',
        result.skipped > 0
          ? `Bỏ qua ${formatNumber(result.skipped)} dòng vì nội dung trên hub vừa đổi hoặc dòng đã bị xóa.`
          : '',
        result.error ? `Còn ${formatNumber(result.left.length)} dòng chưa ghi: ${result.error}` : '',
      ];
      const complete = result.skipped === 0 && result.error === null;
      setSuccessMessage(complete ? saved : null);
      setErrorMessage(complete ? null : problems.filter(Boolean).join(' '));
      return { ...result, complete };
    },
    [refreshWorkspaceData, setErrorMessage, setItems, setSuccessMessage]
  );

  const saveReplacements = useCallback(
    async (changes: WorkspaceTextChange[]) => {
      if (savingRef.current || changes.length === 0) return null;
      const { saved, complete } = await save(changes, 'Đã thay và ghi');
      if (saved.length > 0) setHistory((current) => ({ undo: push(current.undo, saved), redo: [] }));
      return { complete, savedIds: saved.map(({ id }) => id) };
    },
    [save]
  );

  const handleUndo = useCallback(async () => {
    const changes = history.undo.at(-1);
    if (savingRef.current || !changes) return;
    const { saved, left } = await save(reverse(changes), 'Đã hoàn tác');
    setHistory((current) =>
      // Another pack or project was opened meanwhile: its history starts empty.
      current.undo.includes(changes)
        ? { undo: push(current.undo.filter((entry) => entry !== changes), reverse(left)), redo: push(current.redo, reverse(saved)) }
        : current
    );
  }, [history.undo, save]);

  const handleRedo = useCallback(async () => {
    const changes = history.redo.at(-1);
    if (savingRef.current || !changes) return;
    const { saved, left } = await save(changes, 'Đã làm lại');
    setHistory((current) =>
      current.redo.includes(changes)
        ? { undo: push(current.undo, saved), redo: push(current.redo.filter((entry) => entry !== changes), left) }
        : current
    );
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
