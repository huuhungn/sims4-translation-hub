import { useCallback, useMemo, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { WorkspaceEditOperation, WorkspaceTextChange } from '@/app/workspace/_lib/types';
import type { WorkspaceListItem } from '@/contracts/workspace';
import type { useDraftEditor } from '@/hooks/workspace/useDraftEditor';
import type { useWorkspaceEditHistory } from '@/hooks/workspace/useWorkspaceEditHistory';
import { replaceWorkspaceText } from '@/lib/workspace-text-utils';

/** Find and replace in the ticked rows, or in all loaded rows: the fields of the dialog, its preview and the replacement. */
export function useFindReplace({
  items,
  selectedIdSet,
  listLoadingRef,
  setErrorMessage,
  setSuccessMessage,
  setSaveState,
  applyTextChanges,
  pushEditOperation,
}: Pick<ReturnType<typeof useDraftEditor>, 'setSaveState'> &
  Pick<ReturnType<typeof useWorkspaceEditHistory>, 'applyTextChanges' | 'pushEditOperation'> & {
    items: WorkspaceListItem[];
    selectedIdSet: Set<string>;
    listLoadingRef: RefObject<boolean>;
    setErrorMessage: Dispatch<SetStateAction<string | null>>;
    setSuccessMessage: Dispatch<SetStateAction<string | null>>;
  }) {
  const [replaceModalOpen, setReplaceModalOpen] = useState(false);
  const [replaceFindWhat, setReplaceFindWhat] = useState('');
  const [replaceWithValue, setReplaceWithValue] = useState('');
  const [replaceMatchCase, setReplaceMatchCase] = useState(false);
  const [replaceIncludeProtectedSyntax, setReplaceIncludeProtectedSyntax] = useState(false);
  const [replacingAll, setReplacingAll] = useState(false);
  const replaceScopeRows = useMemo(() => {
    const selectedVisibleRows = items.filter((item) => selectedIdSet.has(item.id));
    return selectedVisibleRows.length > 0
      ? { kind: 'selected' as const, rows: selectedVisibleRows }
      : { kind: 'loaded' as const, rows: items };
  }, [items, selectedIdSet]);
  const replaceScopeLabel =
    replaceScopeRows.kind === 'selected' ? 'dòng đã chọn' : 'dòng đã tải';
  const replacePreview = useMemo(() => {
    const needle = replaceFindWhat;
    if (!needle) {
      return { matches: 0, rows: 0, skippedProtected: 0 };
    }

    return replaceScopeRows.rows.reduce(
      (preview, item) => {
        const result = replaceWorkspaceText({
          text: item.vietnameseText,
          findWhat: needle,
          replaceWith: replaceWithValue,
          matchCase: replaceMatchCase,
          includeProtectedSyntax: replaceIncludeProtectedSyntax,
        });
        if (result.replacementCount > 0) {
          preview.rows += 1;
          preview.matches += result.replacementCount;
        }
        preview.skippedProtected += result.skippedProtectedCount;
        return preview;
      },
      { matches: 0, rows: 0, skippedProtected: 0 }
    );
  }, [
    replaceFindWhat,
    replaceIncludeProtectedSyntax,
    replaceMatchCase,
    replaceScopeRows,
    replaceWithValue,
  ]);

  const openFindReplaceModal = useCallback(() => {
    if (listLoadingRef.current) {
      return;
    }
    setErrorMessage(null);
    setReplaceModalOpen(true);
  }, [listLoadingRef, setErrorMessage]);

  const closeFindReplaceModal = useCallback(() => {
    if (replacingAll) {
      return;
    }
    setReplaceModalOpen(false);
  }, [replacingAll]);

  const handleReplaceAll = () => {
    const needle = replaceFindWhat;
    if (!needle) {
      setErrorMessage('Nhập nội dung vào ô "Tìm gì" trước khi thay thế.');
      return;
    }

    const changes: WorkspaceTextChange[] = [];
    let skippedProtectedMatches = 0;

    for (const item of replaceScopeRows.rows) {
      const currentText = item.vietnameseText;
      const result = replaceWorkspaceText({
        text: currentText,
        findWhat: needle,
        replaceWith: replaceWithValue,
        matchCase: replaceMatchCase,
        includeProtectedSyntax: replaceIncludeProtectedSyntax,
      });
      skippedProtectedMatches += result.skippedProtectedCount;
      if (result.text !== currentText) {
        changes.push({
          id: item.id,
          previous: currentText,
          next: result.text,
        });
      }
    }

    if (changes.length === 0) {
      setErrorMessage(
        skippedProtectedMatches > 0
          ? 'Chỉ tìm thấy kết quả nằm trong cú pháp được bảo vệ. Chỉ bật "Gồm cả cú pháp được bảo vệ" khi bạn thật sự cần sửa placeholder, thẻ, URL hoặc ký tự §.'
          : `Không tìm thấy kết quả nào trong ${replaceScopeLabel}.`
      );
      return;
    }

    setReplacingAll(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const operation: WorkspaceEditOperation = {
        label: 'bulk_replace',
        changes,
      };
      pushEditOperation(operation);
      applyTextChanges(operation.changes, 'redo');
      setSaveState('idle');
      setSuccessMessage(
        `Đã thay ${replacePreview.matches} kết quả trong ${changes.length} ${replaceScopeLabel}.` +
          (skippedProtectedMatches > 0 ? ` Bỏ qua ${skippedProtectedMatches} kết quả trong cú pháp được bảo vệ.` : '')
      );
      setReplaceModalOpen(false);
    } finally {
      setReplacingAll(false);
    }
  };

  return {
    replaceModalOpen,
    setReplaceModalOpen,
    replaceFindWhat,
    setReplaceFindWhat,
    replaceWithValue,
    setReplaceWithValue,
    replaceMatchCase,
    setReplaceMatchCase,
    replaceIncludeProtectedSyntax,
    setReplaceIncludeProtectedSyntax,
    replacingAll,
    replaceScopeLabel,
    replacePreview,
    openFindReplaceModal,
    closeFindReplaceModal,
    handleReplaceAll,
  };
}
