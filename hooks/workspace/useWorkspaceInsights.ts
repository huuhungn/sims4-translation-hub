import { useEffect, useMemo, useState } from 'react';

export type GlossarySuggestionItem = {
  id: number;
  englishTerm: string;
  vietnameseTerm: string;
  rulesContext: string | null;
  isLocked: boolean;
};

type GlossarySuggestionResponse = {
  success: boolean;
  data?: GlossarySuggestionItem[];
  error?: { message?: string };
};

function extractGlossaryKeywords(text: string): string[] {
  const matches = text.toLowerCase().match(/[a-z0-9_]+/g) ?? [];
  const seen = new Set<string>();
  const keywords: string[] = [];

  for (const token of matches) {
    if (token.length < 3) continue;
    if (seen.has(token)) continue;
    seen.add(token);
    keywords.push(token);
    if (keywords.length >= 6) break;
  }

  return keywords;
}

function mergeGlossarySuggestions(
  englishText: string,
  baseline: Array<{ id: number; englishTerm: string; vietnameseTerm: string; rulesContext: string | null }>,
  extra: GlossarySuggestionItem[]
): GlossarySuggestionItem[] {
  const normalizedEnglish = englishText.toLowerCase();
  const merged = new Map<number, GlossarySuggestionItem>();

  for (const entry of baseline) {
    merged.set(entry.id, {
      id: entry.id,
      englishTerm: entry.englishTerm,
      vietnameseTerm: entry.vietnameseTerm,
      rulesContext: entry.rulesContext,
      isLocked: true,
    });
  }

  for (const entry of extra) {
    merged.set(entry.id, entry);
  }

  return Array.from(merged.values())
    .filter((entry) => normalizedEnglish.includes(entry.englishTerm.toLowerCase()))
    .sort((left, right) => right.englishTerm.length - left.englishTerm.length)
    .slice(0, 14);
}

export function useWorkspaceInsights(input: {
  detail: {
    englishText: string;
    projectId: string | null;
    glossaryMatches: Array<{
      id: number;
      englishTerm: string;
      vietnameseTerm: string;
      rulesContext: string | null;
    }>;
  } | null;
  refreshToken?: number;
}) {
  const [glossarySuggestions, setGlossarySuggestions] = useState<GlossarySuggestionItem[]>([]);
  const [glossarySuggestionsLoading, setGlossarySuggestionsLoading] = useState(false);
  const [glossarySuggestionsError, setGlossarySuggestionsError] = useState<string | null>(null);
  const englishText = input.detail?.englishText ?? '';
  const projectId = input.detail?.projectId ?? null;
  const glossaryMatches = useMemo(() => input.detail?.glossaryMatches ?? [], [input.detail?.glossaryMatches]);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      if (!input.detail) {
        setGlossarySuggestions([]);
        setGlossarySuggestionsLoading(false);
        setGlossarySuggestionsError(null);
        return;
      }

      const keywords = extractGlossaryKeywords(englishText);
      setGlossarySuggestions(mergeGlossarySuggestions(englishText, glossaryMatches, []));

      if (keywords.length === 0) {
        setGlossarySuggestionsLoading(false);
        setGlossarySuggestionsError(null);
        return;
      }

      const params = new URLSearchParams();
      params.set('projectId', projectId ?? '');
      params.set('query', keywords.join(' '));
      params.set('status', 'accepted');
      setGlossarySuggestionsLoading(true);
      setGlossarySuggestionsError(null);

      try {
        const response = await fetch(`/api/glossary?${params.toString()}`, {
          cache: 'no-store',
        });
        const payload = (await response.json()) as GlossarySuggestionResponse;

        if (!response.ok || !payload.success) {
          throw new Error(payload.error?.message || 'Không tải được gợi ý từ bảng thuật ngữ.');
        }

        if (!cancelled) {
          setGlossarySuggestions(
            mergeGlossarySuggestions(englishText, glossaryMatches, payload.data ?? [])
          );
        }
      } catch (error) {
        if (!cancelled) {
          setGlossarySuggestionsError(
            error instanceof Error ? error.message : 'Không tải được gợi ý từ bảng thuật ngữ.'
          );
        }
      } finally {
        if (!cancelled) {
          setGlossarySuggestionsLoading(false);
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [englishText, glossaryMatches, input.detail, input.refreshToken, projectId]);

  return {
    glossarySuggestions,
    glossarySuggestionsLoading,
    glossarySuggestionsError,
  };
}
