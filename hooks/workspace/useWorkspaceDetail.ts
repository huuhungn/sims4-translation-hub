import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  CandidateScore,
  ProjectKind,
  TranslationSuggestionSourceExtended,
  TranslationSuggestionStatus,
} from '@/types';
import type { GlossaryMatchRule } from '@/lib/glossary-matching';
import type { LintDismissals } from '@/lib/lint-dismissal';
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
  options: Array<{
    id: number;
    rawId?: number;
    optionKey?: string;
    kind?: 'suggestion' | 'history';
    translationId: number;
    suggestedText: string;
    text?: string;
    source: TranslationSuggestionSourceExtended;
    sourceLabel?: string;
    status: TranslationSuggestionStatus;
    errorMessage: string | null;
    completedAt: string | null;
    createdBy: string;
    createdAt: string;
    updatedAt: string;
    version?: number | null;
    editedBy?: string | null;
    editSource?: string | null;
    score?: number | null;
    scorePercent?: number | null;
    scoreReasoning?: string | null;
    scoreRank?: number | null;
    isRecommended?: boolean;
  }>;
  lintDismissals?: LintDismissals;
  glossaryMatches: Array<{
    id: number;
    englishTerm: string;
    vietnameseTerm: string;
    rulesContext: string | null;
    isLocked?: boolean;
  } & GlossaryMatchRule>;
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

function normalizeDisplayStatus(status: unknown): WorkspaceListItemHook['displayStatus'] {
  return status === 'not_translated' ||
    status === 'draft' ||
    status === 'ai_suggested' ||
    status === 'needs_review' ||
    status === 'approved' ||
    status === 'rejected'
    ? status
    : 'not_translated';
}

function normalizeSuggestionStatus(status: unknown): TranslationSuggestionStatus {
  return status === 'ready' || status === 'processing' || status === 'failed' ? status : 'ready';
}

function normalizePositiveInteger(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function normalizeDetail(data: WorkspaceDetailHook): WorkspaceDetailHook {
  const now = new Date().toISOString();
  return {
    ...data,
    displayStatus: normalizeDisplayStatus(data.displayStatus),
    status: data.status ?? 'pending',
    sourceText: data.sourceText ?? data.englishText ?? '',
    currentSourceText: data.currentSourceText ?? data.sourceText ?? data.englishText ?? '',
    previousSourceText: typeof data.previousSourceText === 'string' ? data.previousSourceText : null,
    sourceChangeSummary: {
      changed: Boolean(data.sourceChangeSummary?.changed ?? data.sourceContentChanged),
      missing: Boolean(data.sourceChangeSummary?.missing ?? data.sourceLifecycle === 'missing'),
      previousText:
        typeof data.sourceChangeSummary?.previousText === 'string'
          ? data.sourceChangeSummary.previousText
          : typeof data.previousSourceText === 'string'
            ? data.previousSourceText
            : null,
      currentText:
        typeof data.sourceChangeSummary?.currentText === 'string'
          ? data.sourceChangeSummary.currentText
          : data.currentSourceText ?? data.sourceText ?? data.englishText ?? '',
    },
    translatedText: data.translatedText ?? data.vietnameseText ?? '',
    vietnameseText: data.vietnameseText ?? data.translatedText ?? '',
    aiSuggestion: data.aiSuggestion ?? null,
    hasSuggestions: Boolean(data.hasSuggestions),
    aiProcessing: Boolean(data.aiProcessing),
    aiProcessingSuggestionId: normalizePositiveInteger(data.aiProcessingSuggestionId),
    humanDraftSuggestionId: normalizePositiveInteger(data.humanDraftSuggestionId),
    humanDraftText: typeof data.humanDraftText === 'string' ? data.humanDraftText : null,
    candidates: Array.isArray(data.candidates) ? data.candidates : [],
    candidateScores: Array.isArray(data.candidateScores) ? data.candidateScores : null,
    vectorContext: Array.isArray(data.vectorContext) ? data.vectorContext : [],
    history: Array.isArray(data.history) ? data.history : [],
    options: Array.isArray(data.options)
      ? data.options.map((option, index) => ({
          ...option,
          id:
            Number.isInteger(Number(option.id)) && Number(option.id) !== 0
              ? Number(option.id)
              : -Date.now() - index,
          rawId: normalizePositiveInteger(option.rawId) ?? Math.abs(Number(option.id) || index + 1),
          optionKey:
            typeof option.optionKey === 'string'
              ? option.optionKey
              : `${option.kind === 'history' || Number(option.id) < 0 ? 'history' : 'suggestion'}:${Math.abs(Number(option.rawId ?? option.id) || index + 1)}`,
          kind: option.kind === 'history' ? 'history' : 'suggestion',
          source:
            option.source === 'ai' || option.source === 'tm' || option.source === 'human' || option.source === 'history'
              ? option.source
              : option.kind === 'history'
                ? 'history'
                : 'human',
          suggestedText: typeof option.suggestedText === 'string' ? option.suggestedText : option.text ?? '',
          text: typeof option.text === 'string' ? option.text : option.suggestedText ?? '',
          status: normalizeSuggestionStatus(option.status),
          errorMessage: typeof option.errorMessage === 'string' ? option.errorMessage : null,
          completedAt: typeof option.completedAt === 'string' ? option.completedAt : null,
          createdBy: typeof option.createdBy === 'string' ? option.createdBy : 'system',
          createdAt: typeof option.createdAt === 'string' ? option.createdAt : now,
          updatedAt: typeof option.updatedAt === 'string' ? option.updatedAt : now,
        }))
      : [],
    glossaryMatches: Array.isArray(data.glossaryMatches) ? data.glossaryMatches : [],
    translationMemory: Array.isArray(data.translationMemory) ? data.translationMemory : [],
  };
}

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
    options: [],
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
          throw new Error(payload.error?.message || 'Không tải được chi tiết dòng.');
        }

        if (!cancelled) {
          setDetail(normalizeDetail(payload.data));
        }
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') {
          return;
        }

        if (!cancelled) {
          setDetailError(error instanceof Error ? error.message : 'Không tải được chi tiết dòng.');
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
