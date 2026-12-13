import { useEffect, useMemo, useRef, useState } from 'react';
import type { WorkspaceDetailHook } from './useWorkspaceDetail';

export type CommunityReferenceMatch = {
  id: number;
  englishText: string;
  vietnameseText: string;
  label: string;
};

export type WorkspaceSemanticContextHook = Pick<
  WorkspaceDetailHook,
  'vectorContext' | 'glossaryMatches' | 'translationMemory'
> & { communityReference: CommunityReferenceMatch[] };

type WorkspaceSemanticContextResponse = {
  success: boolean;
  data?: Partial<WorkspaceSemanticContextHook> | null;
  error?: { message?: string };
};

export const EMPTY_CONTEXT: WorkspaceSemanticContextHook = {
  vectorContext: [],
  glossaryMatches: [],
  translationMemory: [],
  communityReference: [],
};

// The one fallback for the panel: a field the server left out or sent as null reads as an empty list.
export function withEmptySemanticContext(
  data: Partial<WorkspaceSemanticContextHook> | null | undefined
): WorkspaceSemanticContextHook {
  return {
    vectorContext: data?.vectorContext ?? EMPTY_CONTEXT.vectorContext,
    glossaryMatches: data?.glossaryMatches ?? EMPTY_CONTEXT.glossaryMatches,
    translationMemory: data?.translationMemory ?? EMPTY_CONTEXT.translationMemory,
    communityReference: data?.communityReference ?? EMPTY_CONTEXT.communityReference,
  };
}

export function useWorkspaceSemanticContext(input: {
  selectedId: string | null;
  projectId?: string | null;
  fileId?: string | null;
  refreshToken?: number;
}) {
  const [semanticContext, setSemanticContext] = useState<WorkspaceSemanticContextHook>(EMPTY_CONTEXT);
  const [semanticContextLoading, setSemanticContextLoading] = useState(false);
  const [semanticContextError, setSemanticContextError] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const selectedId = input.selectedId;
    if (!selectedId) {
      abortRef.current?.abort();
      return;
    }

    let cancelled = false;
    const load = async () => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setSemanticContext(EMPTY_CONTEXT);
      setSemanticContextLoading(true);
      setSemanticContextError(null);

      try {
        const params = new URLSearchParams();
        if (input.projectId) params.set('projectId', input.projectId);
        if (input.fileId) params.set('fileId', input.fileId);
        const query = params.toString();
        const response = await fetch(
          `/api/workspace/strings/${encodeURIComponent(selectedId)}/semantic-context${query ? `?${query}` : ''}`,
          {
            cache: 'no-store',
            signal: controller.signal,
          }
        );
        const payload = (await response.json()) as WorkspaceSemanticContextResponse;
        if (!response.ok || !payload.success || !payload.data) {
          throw new Error(payload.error?.message || 'Không tải được ngữ cảnh AI.');
        }

        if (!cancelled) {
          setSemanticContext(withEmptySemanticContext(payload.data));
        }
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          return;
        }

        if (!cancelled) {
          setSemanticContextError(error instanceof Error ? error.message : 'Không tải được ngữ cảnh AI.');
        }
      } finally {
        if (!cancelled) {
          setSemanticContextLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
      abortRef.current?.abort();
    };
  }, [input.fileId, input.projectId, input.refreshToken, input.selectedId, retryToken]);

  return {
    semanticContext: useMemo(() => (input.selectedId ? semanticContext : EMPTY_CONTEXT), [input.selectedId, semanticContext]),
    semanticContextLoading: input.selectedId ? semanticContextLoading : false,
    semanticContextError: input.selectedId ? semanticContextError : null,
    retry: () => setRetryToken((current) => current + 1),
    setSemanticContext,
  };
}
