import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import * as workspaceApi from '@/app/workspace/_lib/workspace-api';
import type { useFindReplace } from '@/hooks/workspace/useFindReplace';
import type { useWorkspaceEditHistory } from '@/hooks/workspace/useWorkspaceEditHistory';
import type { useWorkspaceScope, WorkspaceOptionFile } from '@/hooks/workspace/useWorkspaceScope';

/** Changes the selected packs, and selects every pack that has approved rows, with the counts it needs for that. */
export function usePackSelection({
  fileOptions,
  scopeKey,
  setSelectedPackKeys,
  setHistoryStack,
  setFutureStack,
  setPendingTextOverrides,
  setReplaceModalOpen,
  setErrorMessage,
  clearSelection,
}: Pick<ReturnType<typeof useWorkspaceScope>, 'scopeKey' | 'setSelectedPackKeys'> &
  Pick<
    ReturnType<typeof useWorkspaceEditHistory>,
    'setHistoryStack' | 'setFutureStack' | 'setPendingTextOverrides'
  > &
  Pick<ReturnType<typeof useFindReplace>, 'setReplaceModalOpen'> & {
    fileOptions: WorkspaceOptionFile[];
    setErrorMessage: Dispatch<SetStateAction<string | null>>;
    clearSelection: () => void;
  }) {
  // Approved counts change as rows are approved; refetched when the pack menu opens or on quick select.
  const [approvedCountsByFile, setApprovedCountsByFile] = useState<Record<string, number> | null>(null);
  const [selectingApprovedPacks, setSelectingApprovedPacks] = useState(false);
  // Latest scope, read after the counts request so a stale quick select never overwrites newer navigation.
  const latestScopeKeyRef = useRef(scopeKey);
  useEffect(() => {
    latestScopeKeyRef.current = scopeKey;
  }, [scopeKey]);
  const refreshApprovedCounts = useCallback(async (): Promise<Record<string, number>> => {
    const counts = await workspaceApi.fetchApprovedCounts();
    setApprovedCountsByFile(counts);
    return counts;
  }, []);
  const changePackSelection = (nextValues: string[]) => {
    clearSelection();
    setHistoryStack([]);
    setFutureStack([]);
    setPendingTextOverrides({});
    setReplaceModalOpen(false);
    setSelectedPackKeys(nextValues);
  };
  const approvedPackCount = fileOptions.filter(
    (option) => (approvedCountsByFile ? (approvedCountsByFile[option.id] ?? 0) : (option.approvedCount ?? 0)) > 0
  ).length;
  const selectApprovedPacks = async () => {
    const startedFor = scopeKey;
    setSelectingApprovedPacks(true);
    try {
      const counts = await refreshApprovedCounts();
      if (latestScopeKeyRef.current !== startedFor) return;
      const keys = fileOptions.filter((option) => (counts[option.id] ?? 0) > 0).map((option) => option.sourceScopeKey);
      if (keys.length === 0) {
        setErrorMessage('Chưa có pack nào có bản dịch đã duyệt.');
        return;
      }
      changePackSelection(keys);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không tải được số chuỗi đã duyệt.');
    } finally {
      setSelectingApprovedPacks(false);
    }
  };

  return {
    approvedCountsByFile,
    selectingApprovedPacks,
    refreshApprovedCounts,
    changePackSelection,
    approvedPackCount,
    selectApprovedPacks,
  };
}
