import { CheckCircle2, Loader2, Trash2 } from 'lucide-react';
import { actionButtonVariants, compactActionButtonBase } from '@/app/workspace/_lib/constants';
import { formatPackLabel } from '@/app/workspace/_lib/labels';
import { FuzzyMatchSource } from '@/components/workspace/FuzzyMatchSource';
import type { WorkspaceDetail } from '@/contracts/workspace';
import type { CommunityReferenceMatch } from '@/hooks/workspace/useWorkspaceSemanticContext';
import { cn } from '@/lib/utils';

type MemoryMatchesProps = {
  semanticContextLoading: boolean;
  translationMemory: WorkspaceDetail['translationMemory'];
  currentSourceText: string;
  handleApproveExactMemoryMatch: (text: string, sourceLabel: string, matchKey: string) => Promise<void>;
  detailMutationLocked: boolean;
  approvingSuggestionId: number | null;
  approvingExactMatchKey: string | null;
  suggestionsLoadedFor: string | null;
  selectedId: string | null;
  handleApplyTranslationMemory: (text: string, sourceLabel: string) => Promise<void>;
  handleDeleteSemanticMemory: (memoryId: number) => Promise<void>;
  deletingMemoryId: number | null;
  communityReference: CommunityReferenceMatch[];
};

export function MemoryMatches({
  semanticContextLoading,
  translationMemory,
  currentSourceText,
  handleApproveExactMemoryMatch,
  detailMutationLocked,
  approvingSuggestionId,
  approvingExactMatchKey,
  suggestionsLoadedFor,
  selectedId,
  handleApplyTranslationMemory,
  handleDeleteSemanticMemory,
  deletingMemoryId,
  communityReference,
}: MemoryMatchesProps) {
  return (
    <div className="mt-4 space-y-3">
        {semanticContextLoading ? (
          <div className="rounded-xl border border-blue-500/20 bg-blue-500/10 px-4 py-4 text-sm text-blue-700">
            <div className="inline-flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              Đang tải phân tích AI…
            </div>
          </div>
        ) : translationMemory.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border px-4 py-4 text-sm text-muted-foreground">
            Không tìm thấy kết quả ngữ nghĩa đã duyệt nào cho chuỗi này.
          </div>
      ) : (
        translationMemory.map((match, index) => (
          <div
            key={`translation-memory-${match.translationId}-${index}`}
            className="rounded-xl border border-border bg-card p-4 transition-all duration-200 hover:border-border"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {formatPackLabel(match.dlcTag)} | Độ tương đồng {(1 - (match.distance ?? 1)).toFixed(2)}
              </div>
              <div className="flex items-center gap-2">
                {/* Exact source text only: the % pill ignores case and spacing, which is too loose to approve on. */}
                {match.vietnameseText?.trim() && match.englishText?.trim() === currentSourceText.trim() ? (
                  <button
                    type="button"
                    onClick={() =>
                      void handleApproveExactMemoryMatch(
                        match.vietnameseText ?? '',
                        `bản tham khảo ${formatPackLabel(match.dlcTag)}`,
                        `${match.translationId}-${index}`
                      )
                    }
                    disabled={
                      detailMutationLocked ||
                      approvingSuggestionId !== null ||
                      approvingExactMatchKey !== null ||
                      suggestionsLoadedFor !== selectedId
                    }
                    className={cn(compactActionButtonBase, actionButtonVariants.primary)}
                    title="Cùng bản tiếng Anh: thêm bản dịch này làm gợi ý và duyệt luôn"
                  >
                    {approvingExactMatchKey === `${match.translationId}-${index}` ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4" />
                    )}
                    Duyệt kết quả khớp chính xác
                  </button>
                ) : null}
                <button
                  type="button"
	                  onClick={() =>
	                    void handleApplyTranslationMemory(
	                      match.vietnameseText ?? '',
	                      `bản tham khảo ${formatPackLabel(match.dlcTag)}`
	                    )
	                  }
	                  disabled={detailMutationLocked}
	                  className={cn(
	                    compactActionButtonBase,
	                    match.englishText?.trim() === currentSourceText.trim()
	                      ? actionButtonVariants.outline
	                      : actionButtonVariants.primary
	                  )}
	                >
	                  Dùng làm gợi ý
	                </button>
                <button
                  type="button"
                  onClick={() => void handleDeleteSemanticMemory(match.memoryId)}
                  disabled={deletingMemoryId === match.memoryId}
                  className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-rose-500/25 bg-rose-500/10 text-rose-700 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                  title="Xóa bộ nhớ vector"
                >
                  {deletingMemoryId === match.memoryId ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Trash2 className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>
            <FuzzyMatchSource source={currentSourceText} candidate={match.englishText ?? ''} className="mt-3 text-sm font-medium text-foreground" />
            <div className="mt-2 rounded-lg border border-blue-500/20 bg-blue-500/10 px-3 py-2 text-sm text-blue-700">
              {match.vietnameseText ?? ''}
            </div>
            {match.sourceLabel ? (
              <div className="mt-2 text-xs text-muted-foreground">{match.sourceLabel}</div>
            ) : null}
          </div>
        ))
      )}
      {!semanticContextLoading && communityReference.length > 0 ? (
        <div className="rounded-xl border border-amber-500/25 bg-amber-500/5 p-3">
          <div className="text-xs font-bold uppercase tracking-wide text-amber-700">
            Bản dịch cộng đồng — chưa soát
          </div>
          {communityReference.map((match) => (
            <div key={`community-reference-${match.id}`} className="mt-3 rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs font-semibold text-muted-foreground">{match.label}</div>
                <button
                  type="button"
                  onClick={() => void handleApplyTranslationMemory(match.vietnameseText, match.label)}
                  disabled={detailMutationLocked}
                  className={cn(compactActionButtonBase, actionButtonVariants.outline)}
                >
                  Dùng làm gợi ý
                </button>
              </div>
              <FuzzyMatchSource source={currentSourceText} candidate={match.englishText} className="mt-3 text-sm font-medium text-foreground" />
              <div className="mt-2 rounded-lg border border-amber-500/20 bg-amber-500/10 px-3 py-2 text-sm text-amber-700">
                {match.vietnameseText}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
