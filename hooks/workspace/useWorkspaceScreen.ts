import { useMemo } from 'react';
import type { WorkspaceListItem } from '@/contracts/workspace';
import type { useVanillaWorkspaceSync } from '@/hooks/workspace/useVanillaWorkspaceSync';
import type { useWorkspaceList } from '@/hooks/workspace/useWorkspaceList';
import type {
  useWorkspaceScope,
  WorkspaceOptionFile,
  WorkspaceOptionProject,
} from '@/hooks/workspace/useWorkspaceScope';
import { useWorkspaceScreenState } from '@/hooks/workspace/useWorkspaceScreenState';

/** Which screen the page shows (the rows, loading, an error, an empty scope) and the details of an empty scope. */
export function useWorkspaceScreen({
  optionsLoading,
  optionsError,
  listErrorForDisplay,
  isEmptyModScope,
  isEmptyModProject,
  workspaceKind,
  projectOptions,
  fileOptions,
  selectedProjectId,
  selectedFileId,
  selectedPackKeys,
  scopeKey,
  focusedExternalItem,
  syncingWorkspaceFromDictionary,
  lastWorkspaceSyncSummary,
  listState,
  emptyReason,
  hasLoadedList,
  scopeTotal,
  totalItems,
  resolvedScope,
}: Pick<
  ReturnType<typeof useWorkspaceScope>,
  | 'optionsLoading'
  | 'optionsError'
  | 'isEmptyModScope'
  | 'isEmptyModProject'
  | 'workspaceKind'
  | 'selectedProjectId'
  | 'selectedFileId'
  | 'selectedPackKeys'
  | 'scopeKey'
> &
  Pick<
    ReturnType<typeof useWorkspaceList>,
    'listState' | 'emptyReason' | 'scopeTotal' | 'totalItems' | 'resolvedScope'
  > &
  Pick<
    ReturnType<typeof useVanillaWorkspaceSync>,
    'syncingWorkspaceFromDictionary' | 'lastWorkspaceSyncSummary'
  > & {
    listErrorForDisplay: string | null;
    projectOptions: WorkspaceOptionProject[];
    fileOptions: WorkspaceOptionFile[];
    focusedExternalItem: WorkspaceListItem | null;
    hasLoadedList: boolean;
  }) {
  const baseWorkspaceScreenState = useWorkspaceScreenState({
    optionsLoading,
    optionsError,
    listError: listErrorForDisplay,
    isEmptyModScope,
    isEmptyModProject,
    selectedProjectId,
    selectedFileId,
    syncingWorkspace: syncingWorkspaceFromDictionary,
    listState,
    emptyReason,
    hasLoadedWorkspace: hasLoadedList,
  });
  const workspaceScreenState =
    focusedExternalItem &&
    (baseWorkspaceScreenState === 'empty_filtered' ||
      baseWorkspaceScreenState === 'empty_unsynced' ||
      baseWorkspaceScreenState === 'empty_truly_empty' ||
      baseWorkspaceScreenState === 'empty_mod_project' ||
      baseWorkspaceScreenState === 'error' ||
      baseWorkspaceScreenState === 'loading' ||
      baseWorkspaceScreenState === 'scope_unresolved')
      ? 'ready'
      : baseWorkspaceScreenState;
  const showWorkspaceEmpty =
    workspaceScreenState === 'empty_filtered' ||
    workspaceScreenState === 'empty_unsynced' ||
    workspaceScreenState === 'empty_truly_empty';
  const isVanillaWithNoSelectedPacks = workspaceKind === 'vanilla' && selectedPackKeys.length === 0;
  const workspaceScopeDebug = useMemo(() => {
    if (!showWorkspaceEmpty) {
      return null;
    }

    const projectName =
      projectOptions.find((option) => option.id === selectedProjectId)?.name ?? selectedProjectId ?? 'Không rõ';
    const fileTitle =
      fileOptions.find((option) => option.id === selectedFileId)?.title ?? selectedFileId ?? 'Không rõ';
    const scopedSyncSummary =
      lastWorkspaceSyncSummary && lastWorkspaceSyncSummary.scopeKey === scopeKey
        ? lastWorkspaceSyncSummary.data
        : null;
    const sourceRows = scopedSyncSummary?.syncedCount ?? scopeTotal;
    const projectedRows = scopedSyncSummary?.scopeTotalAfterSync ?? scopeTotal;

    const headline =
      isVanillaWithNoSelectedPacks
        ? 'Chưa chọn pack nào. Dùng Chọn tất cả hoặc chọn ít nhất một pack để truy vấn các dòng bản tiếng Anh trong Từ điển.'
        : workspaceScreenState === 'empty_filtered'
        ? 'Phạm vi Không gian dịch này có dòng, nhưng bộ lọc hoặc từ khóa tìm kiếm hiện tại đang ẩn chúng.'
        : workspaceScreenState === 'empty_unsynced'
          ? sourceRows === 0
            ? 'Pack đã chọn chưa có dòng bản tiếng Anh nào trong Từ điển. Hãy tải lên CSV Từ điển trước.'
            : projectedRows === 0
              ? 'Đã tìm thấy chuỗi bản tiếng Anh, nhưng không có bản dịch nào khớp bộ lọc đã chọn.'
              : null
          : 'Phạm vi Không gian dịch đã chọn chưa có dòng bản tiếng Anh nào trong Từ điển.';

    return {
      headline,
      projectName,
      fileTitle,
      sourceRows,
      projectedRows,
      filteredRows: totalItems,
      resolvedScope,
    };
  }, [
    fileOptions,
    isVanillaWithNoSelectedPacks,
    lastWorkspaceSyncSummary,
    projectOptions,
    resolvedScope,
    selectedFileId,
    selectedProjectId,
    showWorkspaceEmpty,
    scopeKey,
    scopeTotal,
    totalItems,
    workspaceScreenState,
  ]);

  return { workspaceScreenState, showWorkspaceEmpty, isVanillaWithNoSelectedPacks, workspaceScopeDebug };
}
