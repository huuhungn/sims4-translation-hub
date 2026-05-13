import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import type { ProjectKind, ResolvedWorkspaceScope, TranslationStatus } from '@/types';
import { DEFAULT_PACK_TAG, getPackDisplayName } from '@/lib/sims-reference';

export type WorkspaceDisplayStatus =
  | 'not_translated'
  | 'draft'
  | 'ai_suggested'
  | 'needs_review'
  | 'approved'
  | 'rejected';

export type WorkspaceFilter = 'all' | TranslationStatus | WorkspaceDisplayStatus;
export type WorkspaceSourceFilter = 'all' | 'active' | 'missing' | 'changed';
export type WorkspaceAiScoreFilter = 'all' | 'evaluated' | 'pending' | 'high_confidence' | 'low_confidence';
export type WorkspaceContentFilter = 'all' | 'empty' | 'has_content';
export interface WorkspaceOptionProject {
  id: string;
  key: string;
  name: string;
  kind: ProjectKind;
}

export interface WorkspaceOptionFile {
  id: string;
  projectId: string;
  slug: string;
  title: string;
  sourceScopeKind: ResolvedWorkspaceScope['sourceScopeKind'];
  sourceScopeKey: string;
}

type WorkspaceOptionsResponse = {
  success: boolean;
  data?: {
    defaults: {
      resolvedScope: ResolvedWorkspaceScope;
    };
    projects: WorkspaceOptionProject[];
    filesByProject: Record<string, WorkspaceOptionFile[]>;
  };
  error?: { message?: string };
};

function normalizeWorkspaceKind(value: string | null): ProjectKind | null {
  return value === 'vanilla' || value === 'mod' ? value : null;
}

function normalizeStatusFilter(value: string | null): WorkspaceFilter {
  if (
    value === 'pending' ||
    value === 'not_translated' ||
    value === 'draft' ||
    value === 'ai_suggested' ||
    value === 'ai_translated' ||
    value === 'human_edited' ||
    value === 'approved' ||
    value === 'rejected' ||
    value === 'needs_review'
  ) {
    return value;
  }

  return 'all';
}

function normalizeSourceFilter(value: string | null): WorkspaceSourceFilter {
  return value === 'active' || value === 'missing' || value === 'changed' ? value : 'all';
}

function normalizeAiScoreFilter(value: string | null): WorkspaceAiScoreFilter {
  if (value === 'evaluated' || value === 'pending' || value === 'high_confidence' || value === 'low_confidence') {
    return value;
  }
  return 'all';
}

function normalizeContentFilter(value: string | null): WorkspaceContentFilter {
  return value === 'empty' || value === 'has_content' ? value : 'all';
}

function sortPackFiles(files: WorkspaceOptionFile[]): WorkspaceOptionFile[] {
  return [...files].sort((left, right) => {
    if (left.sourceScopeKey === DEFAULT_PACK_TAG) return -1;
    if (right.sourceScopeKey === DEFAULT_PACK_TAG) return 1;
    return getPackDisplayName(left.sourceScopeKey).localeCompare(getPackDisplayName(right.sourceScopeKey));
  });
}

export function useWorkspaceScope() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchParamsKey = searchParams.toString();
  const kindParam = searchParams.get('kind');
  const projectIdParam = searchParams.get('projectId');
  const fileIdParam = searchParams.get('fileId');
  const packsParam = searchParams.get('packs');
  const statusParam = searchParams.get('status');
  const sourceParam = searchParams.get('source');
  const aiScoreParam = searchParams.get('aiScore');
  const contentParam = searchParams.get('content');
  const queryParam = searchParams.get('q');
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [defaults, setDefaults] = useState<ResolvedWorkspaceScope | null>(null);
  const [projects, setProjects] = useState<WorkspaceOptionProject[]>([]);
  const [filesByProject, setFilesByProject] = useState<Record<string, WorkspaceOptionFile[]>>({});
  const appliedSearchQuery = queryParam?.trim() ?? '';
  const [searchQuery, setSearchQuery] = useState(appliedSearchQuery);
  const searchSyncTimeoutRef = useRef<number | null>(null);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setSearchQuery(appliedSearchQuery);
    }, 0);

    return () => {
      window.clearTimeout(timeout);
    };
  }, [appliedSearchQuery]);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      setOptionsLoading(true);
      setOptionsError(null);

      try {
        const response = await fetch('/api/workspace/options', {
          cache: 'no-store',
        });
        const payload = (await response.json()) as WorkspaceOptionsResponse;

        if (!response.ok || !payload.success || !payload.data) {
          throw new Error(payload.error?.message || 'Failed to load workspace options.');
        }

        if (cancelled) return;

        setDefaults(payload.data.defaults.resolvedScope);
        setProjects(payload.data.projects);
        setFilesByProject(payload.data.filesByProject);
      } catch (error) {
        if (!cancelled) {
          setOptionsError(error instanceof Error ? error.message : 'Failed to load workspace options.');
        }
      } finally {
        if (!cancelled) {
          setOptionsLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const updateSearchParams = useCallback(
    (mutate: (params: URLSearchParams) => void) => {
      const nextParams = new URLSearchParams(searchParamsKey);
      mutate(nextParams);
      const nextQuery = nextParams.toString();
      const nextHref = nextQuery ? `${pathname}?${nextQuery}` : pathname;
      router.replace(nextHref, { scroll: false });
    },
    [pathname, router, searchParamsKey]
  );

  const workspaceKind = useMemo<ProjectKind>(() => {
    const urlKind = normalizeWorkspaceKind(kindParam);
    return urlKind ?? defaults?.workspaceKind ?? 'vanilla';
  }, [defaults?.workspaceKind, kindParam]);

  const visibleProjects = useMemo(
    () => projects.filter((project) => project.kind === workspaceKind),
    [projects, workspaceKind]
  );

  const selectedProjectId = useMemo(() => {
    const requestedProjectId = projectIdParam;
    if (requestedProjectId && visibleProjects.some((project) => project.id === requestedProjectId)) {
      return requestedProjectId;
    }

    if (
      defaults &&
      defaults.workspaceKind === workspaceKind &&
      visibleProjects.some((project) => project.id === defaults.projectId)
    ) {
      return defaults.projectId;
    }

    return visibleProjects[0]?.id ?? null;
  }, [defaults, projectIdParam, visibleProjects, workspaceKind]);

  const availableFiles = useMemo(
    () => {
      const files = selectedProjectId ? filesByProject[selectedProjectId] ?? [] : [];
      return workspaceKind === 'vanilla' ? sortPackFiles(files) : files;
    },
    [filesByProject, selectedProjectId, workspaceKind]
  );

  const selectedPackKeys = useMemo(() => {
    if (workspaceKind !== 'vanilla') {
      return [];
    }

    const availablePackKeys = availableFiles.map((file) => file.sourceScopeKey);
    if (packsParam === null) {
      return availablePackKeys;
    }

    const requested = packsParam
      .split(',')
      .map((pack) => pack.trim())
      .filter(Boolean);
    return requested.filter((pack) => availablePackKeys.includes(pack));
  }, [availableFiles, packsParam, workspaceKind]);

  const selectedFileId = useMemo(() => {
    const requestedFileId = fileIdParam;
    if (requestedFileId && availableFiles.some((file) => file.id === requestedFileId)) {
      return requestedFileId;
    }

    if (
      defaults &&
      defaults.workspaceKind === workspaceKind &&
      defaults.projectId === selectedProjectId &&
      availableFiles.some((file) => file.id === defaults.fileId)
    ) {
      return defaults.fileId;
    }

    return availableFiles[0]?.id ?? null;
  }, [availableFiles, defaults, fileIdParam, selectedProjectId, workspaceKind]);

  const statusFilter = useMemo<WorkspaceFilter>(
    () => normalizeStatusFilter(statusParam),
    [statusParam]
  );
  const sourceFilter = useMemo<WorkspaceSourceFilter>(
    () => normalizeSourceFilter(sourceParam),
    [sourceParam]
  );
  const aiScoreFilter = useMemo<WorkspaceAiScoreFilter>(
    () => normalizeAiScoreFilter(aiScoreParam),
    [aiScoreParam]
  );
  const contentFilter = useMemo<WorkspaceContentFilter>(
    () => normalizeContentFilter(contentParam),
    [contentParam]
  );

  useEffect(() => {
    if (searchSyncTimeoutRef.current !== null) {
      window.clearTimeout(searchSyncTimeoutRef.current);
    }

    if (searchQuery.trim() === appliedSearchQuery) {
      return;
    }

    searchSyncTimeoutRef.current = window.setTimeout(() => {
      updateSearchParams((params) => {
        const nextQuery = searchQuery.trim();
        if (nextQuery) {
          params.set('q', nextQuery);
        } else {
          params.delete('q');
        }
      });
    }, 500);

    return () => {
      if (searchSyncTimeoutRef.current !== null) {
        window.clearTimeout(searchSyncTimeoutRef.current);
        searchSyncTimeoutRef.current = null;
      }
    };
  }, [appliedSearchQuery, searchQuery, updateSearchParams]);

  const setWorkspaceKind = useCallback(
    (nextKind: ProjectKind) => {
      const nextProjects = projects.filter((project) => project.kind === nextKind);
      const nextProjectId =
        defaults &&
        defaults.workspaceKind === nextKind &&
        nextProjects.some((project) => project.id === defaults.projectId)
          ? defaults.projectId
          : nextProjects[0]?.id ?? null;
      const nextFiles = nextProjectId ? filesByProject[nextProjectId] ?? [] : [];
      const nextFileId =
        defaults &&
        defaults.workspaceKind === nextKind &&
        defaults.projectId === nextProjectId &&
        nextFiles.some((file) => file.id === defaults.fileId)
          ? defaults.fileId
          : nextFiles[0]?.id ?? null;

      updateSearchParams((params) => {
        if (defaults?.workspaceKind === nextKind) {
          params.delete('kind');
        } else {
          params.set('kind', nextKind);
        }

        if (nextProjectId) {
          params.set('projectId', nextProjectId);
        } else {
          params.delete('projectId');
        }

        if (nextFileId) {
          params.set('fileId', nextFileId);
        } else {
          params.delete('fileId');
        }

        params.delete('packs');
      });
    },
    [defaults, filesByProject, projects, updateSearchParams]
  );

  const setSelectedProjectId = useCallback(
    (nextProjectId: string | null) => {
      const targetProjectId =
        nextProjectId && visibleProjects.some((project) => project.id === nextProjectId) ? nextProjectId : null;
      const nextFiles = targetProjectId ? filesByProject[targetProjectId] ?? [] : [];
      const nextFileId =
        defaults &&
        defaults.projectId === targetProjectId &&
        nextFiles.some((file) => file.id === defaults.fileId)
          ? defaults.fileId
          : nextFiles[0]?.id ?? null;

      updateSearchParams((params) => {
        if (targetProjectId) {
          params.set('projectId', targetProjectId);
        } else {
          params.delete('projectId');
        }

        if (nextFileId) {
          params.set('fileId', nextFileId);
        } else {
          params.delete('fileId');
        }
      });
    },
    [defaults, filesByProject, updateSearchParams, visibleProjects]
  );

  const setSelectedFileId = useCallback(
    (nextFileId: string | null) => {
      const targetFileId =
        nextFileId && availableFiles.some((file) => file.id === nextFileId) ? nextFileId : null;

      updateSearchParams((params) => {
        if (targetFileId) {
          params.set('fileId', targetFileId);
        } else {
          params.delete('fileId');
        }
      });
    },
    [availableFiles, updateSearchParams]
  );

  const setSelectedPackKeys = useCallback(
    (nextPackKeys: string[]) => {
      const validPackKeys = availableFiles.map((file) => file.sourceScopeKey);
      const normalized = [...new Set(nextPackKeys)].filter((pack) => validPackKeys.includes(pack));

      updateSearchParams((params) => {
        if (normalized.length === validPackKeys.length) {
          params.delete('packs');
        } else {
          params.set('packs', normalized.join(','));
        }

        const firstSelectedFile = availableFiles.find((file) => normalized.includes(file.sourceScopeKey)) ?? availableFiles[0];
        if (firstSelectedFile) {
          params.set('fileId', firstSelectedFile.id);
        }
      });
    },
    [availableFiles, updateSearchParams]
  );

  const setStatusFilter = useCallback(
    (nextStatus: WorkspaceFilter) => {
      updateSearchParams((params) => {
        if (nextStatus === 'all') {
          params.delete('status');
        } else {
          params.set('status', nextStatus);
        }
      });
    },
    [updateSearchParams]
  );

  const setSourceFilter = useCallback(
    (nextSource: WorkspaceSourceFilter) => {
      updateSearchParams((params) => {
        if (nextSource === 'all') {
          params.delete('source');
        } else {
          params.set('source', nextSource);
        }
      });
    },
    [updateSearchParams]
  );

  const setAiScoreFilter = useCallback(
    (nextScore: WorkspaceAiScoreFilter) => {
      updateSearchParams((params) => {
        if (nextScore === 'all') {
          params.delete('aiScore');
        } else {
          params.set('aiScore', nextScore);
        }
      });
    },
    [updateSearchParams]
  );

  const setContentFilter = useCallback(
    (nextContent: WorkspaceContentFilter) => {
      updateSearchParams((params) => {
        if (nextContent === 'all') {
          params.delete('content');
        } else {
          params.set('content', nextContent);
        }
      });
    },
    [updateSearchParams]
  );

  const clearFilters = useCallback(() => {
    setSearchQuery('');
    updateSearchParams((params) => {
      params.delete('status');
      params.delete('source');
      params.delete('aiScore');
      params.delete('content');
      params.delete('q');
      params.delete('packs');
    });
  }, [updateSearchParams]);

  const hasProjectsForSelectedKind = visibleProjects.length > 0;
  const isEmptyModScope = workspaceKind === 'mod' && !optionsLoading && !optionsError && !hasProjectsForSelectedKind;
  const scopeKey =
    selectedProjectId && selectedFileId
      ? `${workspaceKind}:${selectedProjectId}:${selectedFileId}:${selectedPackKeys.join(',')}:${statusFilter}:${sourceFilter}:${aiScoreFilter}:${contentFilter}:${appliedSearchQuery}`
      : null;

  return {
    optionsLoading,
    optionsError,
    workspaceKind,
    setWorkspaceKind,
    projects: visibleProjects,
    availableFiles,
    selectedProjectId,
    setSelectedProjectId,
    selectedFileId,
    setSelectedFileId,
    selectedPackKeys,
    setSelectedPackKeys,
    statusFilter,
    setStatusFilter,
    sourceFilter,
    setSourceFilter,
    aiScoreFilter,
    setAiScoreFilter,
    contentFilter,
    setContentFilter,
    clearFilters,
    searchQuery,
    setSearchQuery,
    deferredSearchQuery: appliedSearchQuery,
    appliedSearchQuery,
    hasProjectsForSelectedKind,
    isEmptyModScope,
    scopeKey,
  };
}
