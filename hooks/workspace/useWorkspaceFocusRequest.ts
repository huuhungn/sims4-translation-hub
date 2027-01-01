import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import * as workspaceApi from '@/app/workspace/_lib/workspace-api';
import type { WorkspaceListItem } from '@/contracts/workspace';
import type { useWorkspaceScope } from '@/hooks/workspace/useWorkspaceScope';
import { buildWorkspaceScopedHref } from '@/lib/workspace-url';
import type { ProjectKind } from '@/types';

function buildResolvedFocusScopedHref(
  pathname: string,
  currentSearchParams: string,
  item: WorkspaceListItem & { projectId?: string | null; projectKind?: ProjectKind | null }
): string {
  const currentParams = new URLSearchParams(currentSearchParams);
  const params = new URLSearchParams();
  const workspaceKind = item.projectKind ?? (currentParams.get('kind') as ProjectKind | null);
  const projectId = item.projectId ?? currentParams.get('projectId');
  const fileId = item.fileId ?? currentParams.get('fileId');

  if (workspaceKind === 'vanilla' || workspaceKind === 'mod') {
    params.set('kind', workspaceKind);
  }
  if (projectId) {
    params.set('projectId', projectId);
  }
  if (fileId) {
    params.set('fileId', fileId);
  }
  if (workspaceKind === 'vanilla') {
    const pack = item.sourceScopeKind === 'pack'
      ? item.sourceScopeKey
      : item.dlcTag || item.entryPack || currentParams.get('packs');
    if (pack) {
      params.set('packs', pack);
    }
  }

  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

export function hasWorkspaceFocusTarget(searchParamsValue: string): boolean {
  const params = new URLSearchParams(searchParamsValue);
  return (
    params.has('focusTranslationId') ||
    params.has('translationId') ||
    params.has('focusInstanceId') ||
    params.has('instanceId')
  );
}

function getWorkspaceFocusSourceLabel(source: string | null): string {
  if (source === 'glossary_review') {
    return 'Soát bảng thuật ngữ';
  }
  if (source === 'quick_search') {
    return 'Tìm nhanh';
  }
  if (source === 'changes') {
    return 'Thay đổi';
  }
  if (source === 'game_object') {
    return 'Cùng đối tượng';
  }
  return 'Tác vụ AI';
}

/** Opens the row the URL asks for above the list, and drops it again when the scope, page or filters change. */
export function useWorkspaceFocusRequest({
  searchParamsKey,
  selectedProjectId,
  selectedFileId,
  scopeKey,
  workspacePage,
  workspacePageSize,
  statusFilter,
  sourceFilter,
  aiScoreFilter,
  contentFilter,
  deferredSearchQuery,
  setFocusedExternalItem,
  setSelectedId,
  setSelectedIds,
  setAllWorkspaceSelected,
  setErrorMessage,
  setSuccessMessage,
}: Pick<
  ReturnType<typeof useWorkspaceScope>,
  | 'selectedProjectId'
  | 'selectedFileId'
  | 'scopeKey'
  | 'statusFilter'
  | 'sourceFilter'
  | 'aiScoreFilter'
  | 'contentFilter'
  | 'deferredSearchQuery'
> & {
  searchParamsKey: string;
  workspacePage: number;
  workspacePageSize: number;
  setFocusedExternalItem: Dispatch<SetStateAction<WorkspaceListItem | null>>;
  setSelectedId: Dispatch<SetStateAction<string | null>>;
  setSelectedIds: Dispatch<SetStateAction<string[]>>;
  setAllWorkspaceSelected: Dispatch<SetStateAction<boolean>>;
  setErrorMessage: Dispatch<SetStateAction<string | null>>;
  setSuccessMessage: Dispatch<SetStateAction<string | null>>;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [highlightedExternalRowId, setHighlightedExternalRowId] = useState<string | null>(null);
  const focusScopeResetKeyRef = useRef<string | null>(null);
  const skipNextFocusScopeResetRef = useRef(false);
  const pageResetPendingRef = useRef(false);

  const workspaceFocusRequest = useMemo(() => {
    const params = new URLSearchParams(searchParamsKey);
    const focusTranslationId = params.get('focusTranslationId') ?? params.get('translationId');
    const focusInstanceId = params.get('focusInstanceId') ?? params.get('instanceId');
    const focusPack = params.get('focusPack');
    const focusSourceScopeKind = params.get('focusSourceScopeKind');
    const focusSourceScopeKey = params.get('focusSourceScopeKey');
    const focusProjectId = params.get('projectId');
    const focusFileId = params.get('fileId');
    const focusSource = params.get('focusSource');

    if (!focusTranslationId && !focusInstanceId) {
      return null;
    }

    return {
      focusTranslationId,
      focusInstanceId,
      focusPack,
      focusSourceScopeKind,
      focusSourceScopeKey,
      focusProjectId,
      focusFileId,
      focusSource,
    };
  }, [searchParamsKey]);

  useEffect(() => {
    if (!workspaceFocusRequest) return;

    const controller = new AbortController();
    let cancelled = false;

    const resolveFocus = async () => {
      const params = new URLSearchParams();
      if (workspaceFocusRequest.focusTranslationId) {
        params.set('focusTranslationId', workspaceFocusRequest.focusTranslationId);
      }
      if (workspaceFocusRequest.focusInstanceId) {
        params.set('focusInstanceId', workspaceFocusRequest.focusInstanceId);
      }
      if (workspaceFocusRequest.focusPack) {
        params.set('focusPack', workspaceFocusRequest.focusPack);
      }
      if (workspaceFocusRequest.focusSourceScopeKind) {
        params.set('focusSourceScopeKind', workspaceFocusRequest.focusSourceScopeKind);
      }
      if (workspaceFocusRequest.focusSourceScopeKey) {
        params.set('focusSourceScopeKey', workspaceFocusRequest.focusSourceScopeKey);
      }
      if (workspaceFocusRequest.focusProjectId ?? selectedProjectId) {
        params.set('projectId', workspaceFocusRequest.focusProjectId ?? selectedProjectId ?? '');
      }
      if (workspaceFocusRequest.focusFileId ?? selectedFileId) {
        params.set('fileId', workspaceFocusRequest.focusFileId ?? selectedFileId ?? '');
      }

      try {
        const target = await workspaceApi.resolveFocusTarget(params, controller.signal);
        if (cancelled) return;

        setFocusedExternalItem(target.item);
        setSelectedIds([]);
        setAllWorkspaceSelected(false);
        setSelectedId(target.rowId);
        setHighlightedExternalRowId(target.rowId);
        const focusSourceLabel = getWorkspaceFocusSourceLabel(workspaceFocusRequest.focusSource);
        setSuccessMessage(`Đã mở ${target.item.instanceId} từ ${focusSourceLabel}.`);
        skipNextFocusScopeResetRef.current = true;
        router.replace(buildResolvedFocusScopedHref(pathname, searchParamsKey, target.item), { scroll: false });
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return;
        if (!cancelled) {
          setFocusedExternalItem(null);
          setErrorMessage(error instanceof Error ? error.message : 'Không xác định được dòng cần mở trong Không gian dịch.');
          router.replace(buildWorkspaceScopedHref(pathname, searchParamsKey), { scroll: false });
        }
      }
    };

    void resolveFocus();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    pathname,
    router,
    searchParamsKey,
    selectedFileId,
    selectedProjectId,
    setAllWorkspaceSelected,
    setErrorMessage,
    setFocusedExternalItem,
    setSelectedId,
    setSelectedIds,
    setSuccessMessage,
    workspaceFocusRequest,
  ]);

  useEffect(() => {
    if (!highlightedExternalRowId) return;
    const timeout = window.setTimeout(() => {
      setHighlightedExternalRowId((current) => (current === highlightedExternalRowId ? null : current));
    }, 7000);
    return () => window.clearTimeout(timeout);
  }, [highlightedExternalRowId]);

  useEffect(() => {
    const resetKey = [
      scopeKey ?? 'no-scope',
      workspacePage,
      workspacePageSize,
      statusFilter,
      sourceFilter,
      aiScoreFilter,
      contentFilter,
      deferredSearchQuery.trim(),
    ].join(':');
    if (focusScopeResetKeyRef.current === null) {
      focusScopeResetKeyRef.current = resetKey;
      return;
    }
    if (focusScopeResetKeyRef.current !== resetKey) {
      focusScopeResetKeyRef.current = resetKey;
      if (skipNextFocusScopeResetRef.current) {
        skipNextFocusScopeResetRef.current = false;
        // The new scope also sends the list back to page 1, as a second change.
        pageResetPendingRef.current = workspacePage !== 1;
        return;
      }
      const isPageReset = pageResetPendingRef.current && workspacePage === 1;
      pageResetPendingRef.current = false;
      if (isPageReset) return;
      setFocusedExternalItem(null);
    }
  }, [
    aiScoreFilter,
    contentFilter,
    deferredSearchQuery,
    scopeKey,
    setFocusedExternalItem,
    sourceFilter,
    statusFilter,
    workspacePage,
    workspacePageSize,
  ]);

  return { highlightedExternalRowId, setHighlightedExternalRowId };
}
