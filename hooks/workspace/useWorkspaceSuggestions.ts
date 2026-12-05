import { useEffect, useState } from 'react';
import type { CandidateScore, TranslationSuggestionSourceExtended } from '@/types';
import type { TranslationSuggestionStatus } from '@/types';

export interface WorkspaceSuggestionHook {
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
  rubric?: CandidateScore['rubric'];
  riskFlags?: CandidateScore['riskFlags'];
  groundingWarnings?: CandidateScore['groundingWarnings'];
  languageStatus?: CandidateScore['languageStatus'];
  formatStatus?: CandidateScore['formatStatus'];
  autoApproveEligible?: boolean;
  autoApproveBlockedReason?: string | null;
  evaluationVersion?: string;
  promptHash?: string | null;
  modelName?: string | null;
  contextPackHash?: string | null;
  evaluatedAt?: string | null;
  isScoreStale?: boolean;
  ragTrustLevel?: CandidateScore['ragTrustLevel'];
  ragEvidenceSummary?: string;
  evidenceWarnings?: string[];
  qualityWarnings?: string[];
  operationalWarnings?: string[];
  rerankUsed?: boolean;
  retrievalVersion?: string;
  contextCompleteness?: CandidateScore['contextCompleteness'];
  contextProfile?: CandidateScore['contextProfile'];
  contextBuildMs?: number;
  ragOnlyMs?: number;
  llmEvalMs?: number;
}

type WorkspaceSuggestionListResponse = {
  success: boolean;
  data?: WorkspaceSuggestionHook[];
  error?: { message?: string };
};

export function useWorkspaceSuggestions(input: {
  selectedId: string | null;
  refreshToken?: number;
}) {
  const [suggestions, setSuggestions] = useState<WorkspaceSuggestionHook[]>([]);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const [suggestionsError, setSuggestionsError] = useState<string | null>(null);
  // Row id the current suggestions were loaded for; null while loading, after an error or with no row.
  const [suggestionsLoadedFor, setSuggestionsLoadedFor] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      if (!input.selectedId) {
        setSuggestions([]);
        setSuggestionsLoading(false);
        setSuggestionsError(null);
        setSuggestionsLoadedFor(null);
        return;
      }

      setSuggestionsLoading(true);
      setSuggestionsError(null);
      setSuggestionsLoadedFor(null);

      try {
        const response = await fetch(`/api/workspace/strings/${encodeURIComponent(input.selectedId)}/suggestions`, {
          cache: 'no-store',
        });
        const payload = (await response.json()) as WorkspaceSuggestionListResponse;
        if (!response.ok || !payload.success) {
          throw new Error(payload.error?.message || 'Failed to load translation suggestions.');
        }

        if (!cancelled) {
          setSuggestions(payload.data ?? []);
          setSuggestionsLoadedFor(input.selectedId);
        }
      } catch (error) {
        if (!cancelled) {
          setSuggestionsError(
            error instanceof Error ? error.message : 'Failed to load translation suggestions.'
          );
        }
      } finally {
        if (!cancelled) {
          setSuggestionsLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [input.refreshToken, input.selectedId]);

  return {
    suggestions,
    suggestionsLoading,
    suggestionsError,
    suggestionsLoadedFor,
    setSuggestions,
  };
}
