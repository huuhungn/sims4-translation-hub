import { useEffect, useMemo, useRef, useState } from 'react';
import type { CandidateScore, ProjectKind } from '@/types';
import type { WorkspaceListItemHook } from './useWorkspaceList';

export type WorkspaceDetailHook = WorkspaceListItemHook & {
  projectId: string | null;
  projectKey: string | null;
  projectName: string | null;
  projectKind: ProjectKind | null;
  evaluationReason: string | null;
  candidates: string[];
  candidateScores: CandidateScore[] | null;
  vectorContext: Array<{
    memoryId: number;
    englishText: string;
    vietnameseText: string;
    distance: number;
    sourceLabel: string | null;
    instanceId: string;
    dlcTag: string | null;
  }>;
  history: Array<{
    id: number;
    version: number;
    vietnameseText: string;
    editedBy: string;
    editSource: string;
    createdAt: string;
  }>;
  glossaryMatches: Array<{
    id: number;
    englishTerm: string;
    vietnameseTerm: string;
    rulesContext: string | null;
  }>;
  translationMemory: Array<{
    memoryId: number;
    translationId: number;
    englishText: string;
    vietnameseText: string;
    dlcTag: string | null;
    sourceLabel?: string | null;
    distance: number;
  }>;
};

type WorkspaceDetailResponse = {
  success: boolean;
  data?: WorkspaceDetailHook;
  error?: { message?: string };
};

function buildPreviewDetail(item: WorkspaceListItemHook): WorkspaceDetailHook {
  return {
    ...item,
    projectId: null,
    projectKey: null,
    projectName: null,
    projectKind: null,
    evaluationReason: null,
    candidates: [],
    candidateScores: null,
    vectorContext: [],
    history: [],
    glossaryMatches: [],
    translationMemory: [],
  };
}

export function useWorkspaceDetail(input: {
  selectedId: string | null;
  selectedPreview: WorkspaceListItemHook | null;
  projectId?: string | null;
  fileId?: string | null;
  refreshToken?: number;
}) {
  const [detail, setDetail] = useState<WorkspaceDetailHook | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);
  const detailRef = useRef<WorkspaceDetailHook | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    detailRef.current = detail;
  }, [detail]);

  useEffect(() => {
    const selectedId = input.selectedId;
    if (!selectedId) {
      abortRef.current?.abort();
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setDetail(null);
      setDetailLoading(false);
      setDetailError(null);
      return;
    }

    if (input.selectedPreview) {
      setDetail((current) =>
        current?.id === input.selectedPreview!.id ? current : buildPreviewDetail(input.selectedPreview!)
      );
    }

    let cancelled = false;
    const load = async () => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setDetailLoading(true);
      setDetailError(null);

      try {
        const params = new URLSearchParams();
        if (input.projectId) params.set('projectId', input.projectId);
        if (input.fileId) params.set('fileId', input.fileId);
        const query = params.toString();
        const response = await fetch(
          `/api/workspace/strings/${encodeURIComponent(selectedId)}${query ? `?${query}` : ''}`,
          {
          cache: 'no-store',
          signal: controller.signal,
          }
        );
        const payload = (await response.json()) as WorkspaceDetailResponse;
        if (!response.ok || !payload.success || !payload.data) {
          throw new Error(payload.error?.message || 'Failed to load workspace detail.');
        }

        if (!cancelled) {
          setDetail(payload.data);
        }
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          return;
        }

        if (!cancelled) {
          setDetailError(error instanceof Error ? error.message : 'Failed to load workspace detail.');
        }
      } finally {
        if (!cancelled) {
          setDetailLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
      abortRef.current?.abort();
    };
  }, [input.fileId, input.projectId, input.refreshToken, input.selectedId, input.selectedPreview, retryToken]);

  const displayDetail = useMemo(() => detail, [detail]);

  return {
    detail: displayDetail,
    detailLoading,
    detailError,
    retry: () => setRetryToken((current) => current + 1),
    setDetail,
  };
}
