import { useEffect, useMemo, useState } from 'react';
import { getMatchedGlossaryEntriesForText, type SourceGlossaryMatch } from '@/app/workspace/_lib/text-highlight';
import * as workspaceApi from '@/app/workspace/_lib/workspace-api';
import type { WorkspaceDetail, WorkspaceListItem } from '@/contracts/workspace';
import type { WorkspaceSemanticContextHook } from '@/hooks/workspace/useWorkspaceSemanticContext';
import type { ReviewGlossaryEntry } from '@/lib/translation-review-audit';

/** The glossary terms of the open row: the accepted terms of the project, the ones of the row and the semantic ones. */
export function useGlossaryMatches({
  selectedProjectId,
  detail,
  selectedPreview,
  semanticContext,
}: {
  selectedProjectId: string | null;
  detail: WorkspaceDetail | null;
  selectedPreview: WorkspaceListItem | null;
  semanticContext: WorkspaceSemanticContextHook;
}) {
  const [lockedGlossaryCache, setLockedGlossaryCache] = useState<SourceGlossaryMatch[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    const loadLockedGlossary = async () => {
      try {
        const entries = await workspaceApi.fetchAcceptedGlossary(selectedProjectId, controller.signal);
        if (!cancelled) {
          setLockedGlossaryCache(entries);
        }
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return;
        if (!cancelled) {
          setLockedGlossaryCache([]);
        }
      }
    };

    void loadLockedGlossary();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [selectedProjectId]);
  const activeSourceTextForGlossary = detail?.sourceText ?? selectedPreview?.sourceText ?? '';
  const cachedActiveGlossaryMatches = useMemo(
    () => getMatchedGlossaryEntriesForText(activeSourceTextForGlossary, lockedGlossaryCache),
    [activeSourceTextForGlossary, lockedGlossaryCache]
  );
  const activeGlossaryMatches = useMemo<SourceGlossaryMatch[]>(() => {
    const merged = new Map<string, SourceGlossaryMatch>();
    for (const entry of [
      ...cachedActiveGlossaryMatches,
      ...(detail?.glossaryMatches ?? []),
      ...semanticContext.glossaryMatches,
    ]) {
      const englishTerm = entry.englishTerm?.trim();
      const vietnameseTerm = entry.vietnameseTerm?.trim();
      if (!englishTerm || !vietnameseTerm) continue;
      const key = `${englishTerm.toLocaleLowerCase('en-US')}::${vietnameseTerm.toLocaleLowerCase('vi-VN')}`;
      if (!merged.has(key)) {
        merged.set(key, {
          id: entry.id,
          englishTerm,
          vietnameseTerm,
          rulesContext: entry.rulesContext ?? null,
          isLocked: entry.isLocked !== false,
          acceptVariants: entry.acceptVariants,
          sourceVariants: entry.sourceVariants,
          excludePattern: entry.excludePattern,
          caseSensitive: entry.caseSensitive,
          ambiguous: entry.ambiguous,
        });
      }
    }
    return [...merged.values()];
  }, [cachedActiveGlossaryMatches, detail?.glossaryMatches, semanticContext.glossaryMatches]);
  const glossarySuggestions = useMemo(
    () =>
      activeGlossaryMatches.map((entry) => ({
        ...entry,
        isLocked: entry.isLocked !== false,
      })),
    [activeGlossaryMatches]
  );
  const reviewGlossaryEntries = useMemo<ReviewGlossaryEntry[]>(
    () => activeGlossaryMatches.map((entry) => ({ ...entry, isLocked: entry.isLocked !== false })),
    [activeGlossaryMatches]
  );

  return {
    activeGlossaryMatches,
    glossarySuggestions,
    reviewGlossaryEntries,
  };
}
