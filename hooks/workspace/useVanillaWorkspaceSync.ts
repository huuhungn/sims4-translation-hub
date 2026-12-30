import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import * as workspaceApi from '@/app/workspace/_lib/workspace-api';
import type { WorkspaceSyncResponse } from '@/contracts/workspace';
import type { WorkspaceListState } from '@/hooks/workspace/useWorkspaceList';
import { formatNumber } from '@/lib/format-number';
import type { ProjectKind, WorkspaceEmptyReason } from '@/types';

/** Brings the English rows of the open base-game pack from the dictionary into the workspace. */
export function useVanillaWorkspaceSync({
  workspaceKind,
  selectedProjectId,
  selectedFileId,
  scopeKey,
  listState,
  emptyReason,
  refreshList,
  setErrorMessage,
  setSuccessMessage,
}: {
  workspaceKind: ProjectKind;
  selectedProjectId: string | null;
  selectedFileId: string | null;
  scopeKey: string | null;
  listState: WorkspaceListState;
  emptyReason: WorkspaceEmptyReason;
  refreshList: () => void;
  setErrorMessage: Dispatch<SetStateAction<string | null>>;
  setSuccessMessage: Dispatch<SetStateAction<string | null>>;
}) {
  const [syncingWorkspaceFromDictionary, setSyncingWorkspaceFromDictionary] = useState(false);
  const [lastWorkspaceSyncSummary, setLastWorkspaceSyncSummary] = useState<{
    scopeKey: string | null;
    data: WorkspaceSyncResponse['data'];
  } | null>(null);
  const syncingWorkspaceFromDictionaryRef = useRef(false);
  const autoSyncedScopeKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    syncingWorkspaceFromDictionaryRef.current = syncingWorkspaceFromDictionary;
  }, [syncingWorkspaceFromDictionary]);

  const runVanillaWorkspaceSync = useCallback(async (options?: { manual?: boolean; scopeKey?: string | null }) => {
    if (!selectedFileId || !selectedProjectId || workspaceKind !== 'vanilla') {
      return;
    }

    if (syncingWorkspaceFromDictionaryRef.current) {
      return;
    }

    syncingWorkspaceFromDictionaryRef.current = true;
    setSyncingWorkspaceFromDictionary(true);

    try {
      const data = await workspaceApi.syncFromDictionary(selectedFileId);

      setLastWorkspaceSyncSummary({
        scopeKey: options?.scopeKey ?? scopeKey,
        data,
      });
      if (options?.scopeKey) {
        autoSyncedScopeKeysRef.current.add(options.scopeKey);
      }
      refreshList();

      if (options?.manual) {
        setSuccessMessage(
          data.scopeTotalAfterSync > 0
            ? `Đã đồng bộ ${formatNumber(data.syncedCount)} dòng bản tiếng Anh. Không gian dịch hiện có ${formatNumber(data.scopeTotalAfterSync)} bản ghi trong phạm vi.`
            : 'Đồng bộ xong nhưng không có bản ghi nào được đưa vào phạm vi Không gian dịch game gốc hiện tại.'
        );
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? `Đồng bộ Từ điển thất bại: ${error.message}`
          : 'Đồng bộ Từ điển thất bại cho tệp hiện tại của Không gian dịch.'
      );
    } finally {
      syncingWorkspaceFromDictionaryRef.current = false;
      setSyncingWorkspaceFromDictionary(false);
    }
  }, [refreshList, scopeKey, selectedFileId, selectedProjectId, setErrorMessage, setSuccessMessage, workspaceKind]);

  useEffect(() => {
    if (!scopeKey || !selectedFileId || !selectedProjectId || workspaceKind !== 'vanilla') {
      return;
    }

    if (syncingWorkspaceFromDictionaryRef.current) {
      return;
    }

    if (listState.kind !== 'empty' || emptyReason !== 'unsynced') {
      return;
    }

    if (autoSyncedScopeKeysRef.current.has(scopeKey)) {
      return;
    }

    void runVanillaWorkspaceSync({ scopeKey });
  }, [emptyReason, listState.kind, runVanillaWorkspaceSync, scopeKey, selectedFileId, selectedProjectId, workspaceKind]);

  const handleRetryWorkspaceSync = useCallback(() => {
    if (workspaceKind !== 'vanilla') {
      refreshList();
      return;
    }

    if (!selectedFileId) {
      setErrorMessage('Không thể đồng bộ vì chưa chọn tệp nào trong Không gian dịch.');
      return;
    }

    setLastWorkspaceSyncSummary(null);
    void runVanillaWorkspaceSync({ manual: true });
  }, [refreshList, runVanillaWorkspaceSync, selectedFileId, setErrorMessage, workspaceKind]);

  return {
    syncingWorkspaceFromDictionary,
    lastWorkspaceSyncSummary,
    handleRetryWorkspaceSync,
  };
}
