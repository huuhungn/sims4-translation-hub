import { useMemo } from 'react';
import type { WorkspaceEmptyReason } from '@/types';
import type { WorkspaceListState } from './useWorkspaceList';

export type WorkspaceScreenState =
  | 'options_loading'
  | 'empty_mod_scope'
  | 'empty_mod_project'
  | 'scope_unresolved'
  | 'loading'
  | 'syncing'
  | 'ready'
  | 'empty_filtered'
  | 'empty_unsynced'
  | 'empty_truly_empty'
  | 'error';

export function useWorkspaceScreenState(input: {
  optionsLoading: boolean;
  optionsError: string | null;
  listError: string | null;
  isEmptyModScope: boolean;
  isEmptyModProject: boolean;
  selectedProjectId: string | null;
  selectedFileId: string | null;
  syncingWorkspace: boolean;
  listState: WorkspaceListState;
  emptyReason: WorkspaceEmptyReason;
  hasLoadedWorkspace: boolean;
}) {
  return useMemo<WorkspaceScreenState>(() => {
    const hasLoadedWorkspace = input.hasLoadedWorkspace;

    if (input.optionsLoading) {
      return hasLoadedWorkspace ? 'ready' : 'loading';
    }

    if (input.isEmptyModScope) {
      return 'empty_mod_scope';
    }

    if (input.isEmptyModProject) {
      return 'empty_mod_project';
    }

    if (!input.selectedProjectId || !input.selectedFileId) {
      if (hasLoadedWorkspace) {
        return 'ready';
      }
      // Without the options no scope can ever resolve, so waiting would never end.
      return input.optionsError ? 'error' : 'scope_unresolved';
    }

    if (input.syncingWorkspace) {
      return 'syncing';
    }

    if (input.optionsError || input.listError || input.listState.kind === 'error') {
      return hasLoadedWorkspace ? 'ready' : 'error';
    }

    if (input.listState.kind === 'idle' || input.listState.kind === 'loading') {
      return hasLoadedWorkspace ? 'ready' : 'loading';
    }

    if (input.listState.kind === 'ready' || input.listState.kind === 'refetching') {
      return 'ready';
    }

    if (input.listState.kind === 'empty') {
      switch (input.emptyReason) {
        case 'filtered':
          return 'ready';
        case 'unsynced':
          return 'empty_unsynced';
        case 'truly_empty':
        default:
          return 'empty_truly_empty';
      }
    }

    return 'loading';
  }, [
    input.emptyReason,
    input.hasLoadedWorkspace,
    input.isEmptyModProject,
    input.isEmptyModScope,
    input.listError,
    input.listState.kind,
    input.optionsError,
    input.optionsLoading,
    input.selectedFileId,
    input.selectedProjectId,
    input.syncingWorkspace,
  ]);
}
