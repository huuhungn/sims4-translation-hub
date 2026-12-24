import { useEffect, useState } from 'react';
import type { WorkspaceSuggestion } from '@/contracts/workspace-options';

type WorkspaceSuggestionListResponse = {
  success: boolean;
  data?: WorkspaceSuggestion[];
  error?: { message?: string };
};

export function useWorkspaceSuggestions(input: {
  selectedId: string | null;
  refreshToken?: number;
}) {
  const [suggestions, setSuggestions] = useState<WorkspaceSuggestion[]>([]);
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
          throw new Error(payload.error?.message || 'Không tải được gợi ý bản dịch.');
        }

        if (!cancelled) {
          setSuggestions(payload.data ?? []);
          setSuggestionsLoadedFor(input.selectedId);
        }
      } catch (error) {
        if (!cancelled) {
          setSuggestionsError(
            error instanceof Error ? error.message : 'Không tải được gợi ý bản dịch.'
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
