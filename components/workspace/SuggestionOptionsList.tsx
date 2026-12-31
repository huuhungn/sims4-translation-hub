import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Edit2,
  Loader2,
  RefreshCcw,
  Sparkles,
  Trash2,
  Undo2,
  WandSparkles,
} from 'lucide-react';
import { actionButtonVariants, compactActionButtonBase } from '@/app/workspace/_lib/constants';
import { formatUpdatedAt } from '@/app/workspace/_lib/labels';
import {
  getWorkspaceOptionKey,
  getWorkspaceOptionOriginBadgeClass,
  getWorkspaceOptionOriginLabel,
  isWorkspaceOptionApproved,
} from '@/app/workspace/_lib/suggestion-options';
import {
  formatEvidenceWarning,
  getContextCompletenessLabel,
  getSuggestionHardBlockers,
  getSuggestionReviewStateBadgeClass,
  getSuggestionReviewStateLabel,
  getSuggestionRiskBadgeClass,
  getSuggestionRiskLabel,
  getSuggestionScoreBadgeClass,
  getSuggestionScorePercent,
  getSuggestionScoreTitle,
  hasBlockingEvaluationRisk,
  isSuggestionNotScored,
  shouldOfferDeepEvaluate,
  splitSuggestionEvidenceWarnings,
} from '@/app/workspace/_lib/suggestion-quality';
import { renderSourceText, type SourceGlossaryMatch } from '@/app/workspace/_lib/text-highlight';
import { renderReviewAuditPanel, renderWhyThisScore } from '@/components/workspace/review-audit';
import type { WorkspaceDetail } from '@/contracts/workspace';
import type { WorkspaceSuggestion } from '@/contracts/workspace-options';
import { RECOMMENDED_SCORE_PERCENT } from '@/domain/approval-policy/auto-approval';
import type { TranslationReviewAudit } from '@/lib/translation-review-audit';
import { cn } from '@/lib/utils';
import type { CandidateScore } from '@/types';

type SuggestionOptionsListProps = {
  suggestions: WorkspaceSuggestion[];
  handleClearEvaluationScores: (option?: WorkspaceSuggestion) => Promise<void>;
  clearingEvaluationKey: string | null;
  evaluatingSuggestionId: number | null;
  detailMutationLocked: boolean;
  suggestionsLoading: boolean;
  suggestionsError: string | null;
  activeGlossaryMatches: SourceGlossaryMatch[];
  translationMemory: WorkspaceDetail['translationMemory'];
  semanticContextLoading: boolean;
  vectorContext: WorkspaceDetail['vectorContext'];
  displaySuggestions: WorkspaceSuggestion[];
  reviewIssueSummary: { formatIssues: number; glossaryIssues: number; ragWarnings: number; safeRecommended: number };
  detail: WorkspaceDetail | null;
  suggestionReviewAudits: Map<string, TranslationReviewAudit>;
  handleEditSuggestion: (suggestion: WorkspaceSuggestion) => void;
  editingSuggestionId: number | null;
  handleEvaluateSingleSuggestion: (suggestionId: number, textToEvaluate: string) => Promise<void>;
  handleRefineSuggestion: (suggestionId: number) => Promise<void>;
  refiningSuggestionId: number | null;
  detailEvaluationBusy: boolean;
  handleEvaluateActiveOptions: (options?: {
    autoApprove?: boolean;
    forceApprove?: boolean;
    rowTimeoutMs?: number;
    evaluationMode?: CandidateScore['evaluationMode'];
  }) => Promise<void>;
  handleUnapprove: () => Promise<void>;
  handleApproveSuggestion: (
    optionOrId: WorkspaceSuggestion | number,
    approveOptions?: { warningReason?: string; advance?: boolean }
  ) => Promise<boolean>;
  approvingSuggestionId: number | null;
  deletingSuggestionId: number | null;
  unapproving: boolean;
  handleDeleteSuggestion: (suggestionId: number) => Promise<void>;
  insertIntoDraft: (value: string) => void;
};

export function SuggestionOptionsList({
  suggestions,
  handleClearEvaluationScores,
  clearingEvaluationKey,
  evaluatingSuggestionId,
  detailMutationLocked,
  suggestionsLoading,
  suggestionsError,
  activeGlossaryMatches,
  translationMemory,
  semanticContextLoading,
  vectorContext,
  displaySuggestions,
  reviewIssueSummary,
  detail,
  suggestionReviewAudits,
  handleEditSuggestion,
  editingSuggestionId,
  handleEvaluateSingleSuggestion,
  handleRefineSuggestion,
  refiningSuggestionId,
  detailEvaluationBusy,
  handleEvaluateActiveOptions,
  handleUnapprove,
  handleApproveSuggestion,
  approvingSuggestionId,
  deletingSuggestionId,
  unapproving,
  handleDeleteSuggestion,
  insertIntoDraft,
}: SuggestionOptionsListProps) {
  return (
    <div className="rounded-2xl border border-border bg-card/90 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
	        <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Phương án tiếng Việt</div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">
            Ctrl+1–9 áp dụng phương án · Ctrl+Shift+S sao chép bản tiếng Anh · Alt+M chèn thẻ còn thiếu · Alt+↑/↓ dòng chưa duyệt kế tiếp
          </span>
          {(suggestions ?? []).some((suggestion) => getSuggestionScorePercent(suggestion) !== null) ? (
            <button
              type="button"
              onClick={() => void handleClearEvaluationScores()}
              disabled={clearingEvaluationKey !== null || evaluatingSuggestionId !== null || detailMutationLocked}
              className={cn(compactActionButtonBase, actionButtonVariants.outline)}
              title="Xóa điểm AI đã lưu của dòng này"
            >
              {clearingEvaluationKey === 'all' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCcw className="h-3.5 w-3.5" />
              )}
              Đặt lại điểm
            </button>
          ) : null}
          {suggestionsLoading ? (
            <span className="inline-flex items-center gap-2 text-xs text-blue-700">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Đang tải gợi ý…
            </span>
          ) : null}
        </div>
      </div>

      {suggestionsError ? (
        <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700">
          {suggestionsError}
        </div>
      ) : null}

      <div className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-5">
        {[
          {
            label: 'Thuật ngữ',
            value: `${activeGlossaryMatches.length} khóa`,
            description: 'Ràng buộc cứng trong prompt',
            className: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700',
          },
          {
            label: 'Bộ nhớ đã duyệt',
            value: `${translationMemory.length} kết quả khớp`,
            description: 'Dùng lại bản tiếng Việt tin cậy',
            className: 'border-fuchsia-500/25 bg-fuchsia-500/10 text-fuchsia-700',
          },
          {
            label: 'Vector Từ điển',
            value: semanticContextLoading ? 'Đang tải…' : `${vectorContext.length} kết quả khớp`,
            description: 'Tham khảo bản tiếng Anh theo ngữ nghĩa',
            className: 'border-blue-500/25 bg-blue-500/10 text-blue-700',
          },
          {
            label: 'Tham khảo chính xác',
            value: 'Gói ngữ cảnh',
            description: 'Giọng điệu tham khảo cùng instance',
            className: 'border-cyan-500/25 bg-cyan-500/10 text-cyan-800',
          },
          {
            label: 'Phương án',
            value: `${displaySuggestions.length} phương án`,
            description: 'Chấm điểm trước khi duyệt',
            className: 'border-amber-500/25 bg-amber-500/10 text-amber-800',
          },
        ].map((item) => (
          <div key={item.label} className={cn('rounded-lg border px-3 py-2 text-xs', item.className)}>
            <div className="font-black uppercase tracking-[0.14em]">{item.label}</div>
            <div className="mt-1 font-bold">{item.value}</div>
            <div className="mt-1 leading-4 text-current/70">{item.description}</div>
          </div>
        ))}
      </div>

      <div className="mt-3 rounded-lg border border-border bg-card/90 px-3 py-2 text-xs leading-5 text-muted-foreground">
        Đề xuất và tự động duyệt chỉ tin điểm chấm hiện hành. Điểm cũ nghĩa là phương án cần được chấm lại trước khi duyệt hoặc dùng để quyết định tự động duyệt.
        Tham khảo từ Từ điển và từ ngôn ngữ khác chỉ để tham khảo; cần có bộ nhớ đã duyệt hoặc bằng chứng từ phương án đã chấm điểm thì tự động duyệt mới đáng tin.
      </div>

      <div className="mt-3 flex flex-wrap gap-2 text-[11px] font-black uppercase tracking-wide">
        <span className={cn(
          'rounded-full border px-2.5 py-1',
          reviewIssueSummary.formatIssues > 0
            ? 'border-rose-400/35 bg-rose-500/12 text-rose-700'
            : 'border-emerald-400/30 bg-emerald-500/10 text-emerald-700'
        )}>
          Lỗi định dạng {reviewIssueSummary.formatIssues}
        </span>
        <span className={cn(
          'rounded-full border px-2.5 py-1',
          reviewIssueSummary.glossaryIssues > 0
            ? 'border-amber-400/35 bg-amber-500/12 text-amber-800'
            : 'border-emerald-400/30 bg-emerald-500/10 text-emerald-700'
        )}>
          Lỗi thuật ngữ {reviewIssueSummary.glossaryIssues}
        </span>
        <span className="rounded-full border border-blue-400/30 bg-blue-500/10 px-2.5 py-1 text-blue-700">
          Cảnh báo RAG {reviewIssueSummary.ragWarnings}
        </span>
        <span className="rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-1 text-emerald-700">
          Đề xuất an toàn {reviewIssueSummary.safeRecommended}
        </span>
      </div>

      <div className="mt-4 space-y-3">
	        {displaySuggestions.length === 0 ? (
	          <div className="rounded-xl border border-dashed border-border px-4 py-5 text-sm text-muted-foreground">
	            Chưa có phương án tiếng Việt. Hãy lưu bản nháp, chạy AI hoặc dùng bộ nhớ dịch để bắt đầu tạo phương án.
	          </div>
	        ) : (
	          <>
		          {displaySuggestions.map((suggestion) => {
              const workspaceOptionKey = getWorkspaceOptionKey(suggestion);
	            const isApprovedSuggestion = isWorkspaceOptionApproved(detail, suggestion);
	            const isProcessingOption = suggestion.status === 'processing';
	            const isFailedOption = suggestion.status === 'failed';
	            const originLabel = getWorkspaceOptionOriginLabel(suggestion);
              const originLabels = suggestion.originLabels?.length ? suggestion.originLabels : [originLabel];
	            const scorePercent = getSuggestionScorePercent(suggestion);
              const isHistoryOption = suggestion.kind === 'history' || suggestion.id < 0;
              const riskFlags = suggestion.riskFlags ?? [];
              const splitWarnings = splitSuggestionEvidenceWarnings(suggestion);
              const contextCompletenessLabel = getContextCompletenessLabel(suggestion.contextCompleteness);
              const hasEvaluationMetadata =
                riskFlags.length > 0 ||
                suggestion.languageStatus !== undefined ||
                suggestion.formatStatus !== undefined ||
                suggestion.autoApproveEligible !== undefined ||
                suggestion.isScoreStale !== undefined;
              const hasBlockingRisk = hasBlockingEvaluationRisk(suggestion);
              const scoreCardBlockers = getSuggestionHardBlockers(suggestion);
              const reviewStateLabel = getSuggestionReviewStateLabel(suggestion, splitWarnings);
              const offerDeepEvaluate = shouldOfferDeepEvaluate(suggestion, splitWarnings);
              const legacyRecommended =
                !suggestion.isScoreStale &&
                !hasEvaluationMetadata &&
                scorePercent !== null &&
                scorePercent >= RECOMMENDED_SCORE_PERCENT;
	            const isRecommendedSuggestion =
	              !isProcessingOption &&
	              !isFailedOption &&
	              !isApprovedSuggestion &&
                !suggestion.isScoreStale &&
                !hasBlockingRisk &&
	              (suggestion.autoApproveEligible === true ||
                  suggestion.isRecommended === true ||
	                legacyRecommended);
              const approvalBlocked = !isApprovedSuggestion && hasBlockingRisk;
              const optionMutationLocked = detailMutationLocked || isProcessingOption;
              const suggestionReviewAudit = suggestionReviewAudits.get(workspaceOptionKey) ?? null;

	            return (
	              <div
                key={workspaceOptionKey}
	                className={cn(
	                  'rounded-xl border p-4 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg hover:shadow-black/20',
	                  isApprovedSuggestion
	                    ? 'border-emerald-500/35 bg-emerald-50/60 shadow-[0_0_0_1px_rgba(16,185,129,0.12)]'
	                    : isRecommendedSuggestion
	                      ? 'border-amber-300/70 bg-gradient-to-br from-amber-50 via-white to-emerald-50/60 shadow-[0_0_0_1px_rgba(251,191,36,0.18)]'
	                      : 'border-border bg-card'
	                )}
	              >
	                <div className="flex flex-wrap items-start justify-between gap-3">
	                  <div className="flex flex-wrap items-center gap-2">
                    {originLabels.map((label) => (
                      <span
                        key={label}
                        className={cn(
                          'rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide',
                          getWorkspaceOptionOriginBadgeClass(label)
                        )}
                      >
                        {label}
                      </span>
                    ))}
                    {isSuggestionNotScored(suggestion) ? (
                      <span
                        className="rounded-full border border-slate-300 bg-slate-100 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-slate-700"
                        title={getSuggestionScoreTitle(suggestion)}
                      >
                        Chưa chấm điểm
                      </span>
                    ) : scorePercent !== null ? (
	                      <span
	                        className={cn(
	                          'rounded-full border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide',
	                          getSuggestionScoreBadgeClass(scorePercent)
	                        )}
	                        title={getSuggestionScoreTitle(suggestion)}
	                      >
	                        Điểm AI {Math.round(scorePercent)}/100
	                      </span>
	                    ) : null}
                    {suggestion.isScoreStale ? (
                      <span
                        className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/35 bg-amber-500/12 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-amber-800"
                        title="Điểm này do prompt/mô hình/phiên bản chấm điểm cũ tạo ra. Hãy chạy Chấm điểm lại trước khi tin dùng."
                      >
                        <RefreshCcw className="h-3 w-3" />
                        Điểm cũ
                      </span>
                    ) : null}
                    {suggestion.ragTrustLevel ? (
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide',
                          suggestion.ragTrustLevel === 'critical' || suggestion.ragTrustLevel === 'high'
                            ? 'border-emerald-400/35 bg-emerald-500/12 text-emerald-700'
                            : suggestion.ragTrustLevel === 'medium'
                              ? 'border-blue-400/35 bg-blue-500/12 text-blue-700'
                              : 'border-border bg-card text-muted-foreground'
                        )}
                        title={suggestion.ragEvidenceSummary ?? 'Độ tin cậy của bằng chứng RAG cho lần chấm điểm này.'}
                      >
                        <BookOpen className="h-3 w-3" />
                        RAG {suggestion.ragTrustLevel}
                      </span>
                    ) : null}
                    {suggestion.rerankUsed ? (
                      <span
                        className="inline-flex items-center gap-1.5 rounded-full border border-purple-400/35 bg-purple-500/12 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-purple-700"
                        title="Đã dùng LLM cục bộ để rerank, ưu tiên các bằng chứng RAG được chọn."
                      >
                        Đã rerank
                      </span>
                    ) : null}
                    {riskFlags.map((flag) => (
                      <span
                        key={flag}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide',
                          getSuggestionRiskBadgeClass(flag)
                        )}
                        title={suggestion.autoApproveBlockedReason ?? getSuggestionRiskLabel(flag)}
                      >
                        {flag !== 'close_tie' ? <AlertCircle className="h-3 w-3" /> : null}
                        {getSuggestionRiskLabel(flag)}
                      </span>
                    ))}
                    {reviewStateLabel ? (
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide',
                          getSuggestionReviewStateBadgeClass(reviewStateLabel)
                        )}
                        title={
                          reviewStateLabel === 'Sửa phương án trước'
                            ? 'Chấm điểm sâu không sửa được lỗi cố định của phương án như chép nguyên bản tiếng Anh, phần lớn là tiếng Anh hoặc sai cú pháp được bảo vệ.'
                            : reviewStateLabel === 'Có thể chấm điểm sâu'
                              ? 'Dòng này còn điểm chưa chắc chắn về soát hoặc vận hành; hãy chạy Chấm điểm sâu để có điểm chậm hơn, có bật suy luận.'
                              : undefined
                        }
                      >
                        {reviewStateLabel === 'Có thể chấm điểm sâu' ? <BookOpen className="h-3 w-3" /> : null}
                        {reviewStateLabel}
                      </span>
                    ) : null}
                    {suggestion.version ? (
                      <span className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
                        Phiên bản {suggestion.version}
                      </span>
                    ) : null}
	                    {isRecommendedSuggestion ? (
	                      <span className="rounded-full border border-amber-300/45 bg-amber-400/15 px-2.5 py-1 text-[11px] font-black uppercase tracking-wide text-amber-800 shadow-sm shadow-amber-950/30">
	                        Đề xuất
	                      </span>
	                    ) : null}
	                    {isApprovedSuggestion ? (
	                      <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-emerald-700">
	                        Đã duyệt
                      </span>
                    ) : null}
	                    {isProcessingOption ? (
	                      <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-400/35 bg-blue-500/12 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-blue-700">
	                        <Loader2 className="h-3 w-3 animate-spin" />
	                        AI đang xử lý
	                      </span>
	                    ) : null}
	                    {isFailedOption ? (
	                      <span
	                        className="inline-flex items-center gap-1.5 rounded-full border border-rose-400/35 bg-rose-500/12 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-rose-700"
	                        title={suggestion.errorMessage ?? 'Tạo gợi ý AI thất bại.'}
	                      >
	                        <AlertCircle className="h-3 w-3" />
	                        Thất bại
	                      </span>
	                    ) : null}
                    <span className="text-xs text-muted-foreground">
                      {formatUpdatedAt(suggestion.createdAt)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
	                    <button
	                      type="button"
	                      onClick={() => handleEditSuggestion(suggestion)}
	                      disabled={optionMutationLocked}
	                      className={cn(compactActionButtonBase, actionButtonVariants.secondary)}
	                    >
	                      <Edit2 className="h-4 w-4" />
	                      {editingSuggestionId === suggestion.id ? 'Đang sửa' : 'Sửa'}
	                    </button>
                    <button
		                      type="button"
		                      onClick={() => void handleEvaluateSingleSuggestion(suggestion.id, suggestion.suggestedText ?? '')}
		                      disabled={optionMutationLocked || detailEvaluationBusy || evaluatingSuggestionId !== null || clearingEvaluationKey !== null}
		                      className={cn(compactActionButtonBase, actionButtonVariants.secondary)}
		                    >
	                      {evaluatingSuggestionId === suggestion.id ? (
	                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Sparkles className="h-4 w-4" />
                      )}
                      {evaluatingSuggestionId === suggestion.id ? 'Đang chấm điểm…' : 'Chấm điểm'}
                    </button>
                    {offerDeepEvaluate ? (
                      <button
		                      type="button"
		                      onClick={() => void handleEvaluateActiveOptions({ evaluationMode: 'deep', rowTimeoutMs: 600_000 })}
		                      disabled={optionMutationLocked || detailEvaluationBusy || evaluatingSuggestionId !== null || clearingEvaluationKey !== null}
		                      className={cn(compactActionButtonBase, actionButtonVariants.secondary)}
                        title="Xếp hàng một lượt chấm điểm có bật suy luận (chỉ chấm) cho dòng này. Lượt này không thể tự động duyệt."
		                    >
                        <BookOpen className="h-4 w-4" />
                        Chấm sâu
                      </button>
                    ) : null}
                    {suggestion.mqmErrors?.length && !isHistoryOption && !isProcessingOption && !isFailedOption ? (
                      <button
                        type="button"
                        onClick={() => void handleRefineSuggestion(suggestion.id)}
                        disabled={optionMutationLocked || detailEvaluationBusy || evaluatingSuggestionId !== null || refiningSuggestionId !== null}
                        className={cn(compactActionButtonBase, actionButtonVariants.secondary)}
                        title="Nhờ AI viết lại phương án này theo danh sách lỗi của lượt chấm. Kết quả là một phương án mới, bản đã duyệt không đổi."
                      >
                        {refiningSuggestionId === suggestion.id ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <WandSparkles className="h-4 w-4" />
                        )}
                        Viết lại theo lỗi
                      </button>
                    ) : null}
                    {scorePercent !== null ? (
                      <button
                        type="button"
                        onClick={() => void handleClearEvaluationScores(suggestion)}
                        disabled={optionMutationLocked || evaluatingSuggestionId !== null || clearingEvaluationKey !== null}
                        className={cn(compactActionButtonBase, actionButtonVariants.outline)}
                        title="Xóa điểm AI đã lưu này"
                      >
                        {clearingEvaluationKey === workspaceOptionKey ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <RefreshCcw className="h-4 w-4" />
                        )}
                        {clearingEvaluationKey === workspaceOptionKey ? 'Đang xóa…' : 'Xóa điểm'}
                      </button>
                    ) : null}
                    <button
	                      type="button"
	                      onClick={() =>
	                        isApprovedSuggestion
	                          ? void handleUnapprove()
	                          : void handleApproveSuggestion(suggestion)
	                      }
	                      disabled={
	                        optionMutationLocked ||
                          clearingEvaluationKey !== null ||
                          approvalBlocked ||
	                        approvingSuggestionId !== null ||
	                        deletingSuggestionId !== null ||
	                        (isApprovedSuggestion && unapproving)
	                      }
                        title={
                          approvalBlocked
                            ? suggestion.autoApproveBlockedReason ?? 'Hãy xử lý các rủi ro chặn khi chấm điểm trước khi duyệt.'
                            : undefined
                        }
	                      className={cn(
	                        compactActionButtonBase,
	                        isApprovedSuggestion ? actionButtonVariants.warning : actionButtonVariants.primary,
	                        isRecommendedSuggestion ? 'ring-2 ring-amber-300/25' : ''
	                      )}
	                    >
	                      {approvingSuggestionId === suggestion.id || (isApprovedSuggestion && unapproving) ? (
	                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : isApprovedSuggestion ? (
                        <Undo2 className="h-4 w-4" />
                      ) : (
	                        <CheckCircle2 className="h-4 w-4" />
	                      )}
	                      {isApprovedSuggestion
	                        ? 'Bỏ duyệt'
	                        : isRecommendedSuggestion
	                          ? 'Duyệt phương án đề xuất'
	                          : 'Duyệt'}
	                    </button>
	                    <button
	                      type="button"
	                      onClick={() => void handleDeleteSuggestion(suggestion.id)}
	                      disabled={isHistoryOption || optionMutationLocked || clearingEvaluationKey !== null || approvingSuggestionId !== null || deletingSuggestionId !== null}
	                      className={cn(compactActionButtonBase, actionButtonVariants.destructive)}
                        title={isHistoryOption ? 'Phương án lấy từ lịch sử được giữ để đối chiếu, không xóa ở đây được.' : 'Xóa phương án này'}
	                    >
                      {deletingSuggestionId === suggestion.id ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Trash2 className="h-4 w-4" />
                      )}
                      Xóa
                    </button>
                  </div>
                </div>
                {scoreCardBlockers.length > 0 ? (
                  <div className="mt-3 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs font-semibold leading-5 text-amber-900">
                    <span className="font-black">Lý do chặn / cần soát:</span>{' '}
                    {scoreCardBlockers.slice(0, 3).join('; ')}
                    {scoreCardBlockers.length > 3 ? ` +${scoreCardBlockers.length - 3} lý do khác` : ''}
                  </div>
                ) : null}
	                <div className="mt-3 whitespace-pre-wrap break-words text-sm leading-7 text-foreground">
	                  {isProcessingOption
	                    ? 'Gợi ý AI đang chờ hoặc đang được tạo. Bạn có thể tiếp tục sửa các dòng khác trong lúc chờ.'
	                    : renderSourceText(suggestion.suggestedText ?? '', activeGlossaryMatches, insertIntoDraft, {
                        glossarySide: 'target',
                        keyPrefix: `vietnamese-option-${workspaceOptionKey}`,
                      })}
	                </div>
                  {suggestion.warningOverrideReason ? (
                    <div className="mt-3 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs leading-5 text-amber-900">
                      <span className="font-black">Đã duyệt dù có cảnh báo:</span>{' '}
                      <span className="whitespace-pre-wrap break-words">{suggestion.warningOverrideReason}</span>
                    </div>
                  ) : null}
                  {renderReviewAuditPanel(suggestionReviewAudit, 'Kiểm tra định dạng / thuật ngữ')}
	                {scorePercent !== null || isSuggestionNotScored(suggestion) ? renderWhyThisScore(suggestion, splitWarnings) : null}
                  {suggestion.ragEvidenceSummary ||
                  contextCompletenessLabel ||
                  splitWarnings.qualityWarnings.length > 0 ||
                  splitWarnings.operationalWarnings.length > 0 ? (
                    <div className="mt-3 rounded-lg border border-blue-500/20 bg-blue-500/10 px-3 py-2 text-xs leading-relaxed text-blue-700">
                      {suggestion.ragEvidenceSummary ? (
                        <div>
                          <span className="font-bold">Bằng chứng RAG:</span> {suggestion.ragEvidenceSummary}
                        </div>
                      ) : null}
                      {contextCompletenessLabel ? (
                        <div className="mt-1">
                          <span className="font-bold">Ngữ cảnh:</span> {contextCompletenessLabel}
                        </div>
                      ) : null}
                      {splitWarnings.qualityWarnings.length > 0 ? (
                        <div
                          className="mt-1 text-amber-800"
                          title="Cảnh báo chất lượng ảnh hưởng tới độ tin cậy và có thể chặn tự động duyệt. Tham khảo chính xác và lịch sử phương án giúp chấm điểm, nhưng cần bộ nhớ đã duyệt thì tự động duyệt mới đáng tin."
                        >
                          <span className="font-bold">Cảnh báo chất lượng:</span>{' '}
                          {splitWarnings.qualityWarnings.map(formatEvidenceWarning).join(' ')}
                        </div>
                      ) : null}
                      {splitWarnings.operationalWarnings.length > 0 ? (
                        <div
                          className="mt-1 text-slate-600"
                          title="Cảnh báo vận hành cho biết nguồn RAG tùy chọn bị chậm hoặc không dùng được. Đây chỉ là thông tin chẩn đoán, tự chúng không làm giảm độ tin cậy."
                        >
                          <span className="font-bold">Cảnh báo vận hành:</span>{' '}
                          {splitWarnings.operationalWarnings.map(formatEvidenceWarning).join(' ')}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
	              </div>
	            );
	          })}
	          </>
	        )}
      </div>
    </div>
  );
}
