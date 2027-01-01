import type { Dispatch, RefObject, SetStateAction } from 'react';
import { motion } from 'framer-motion';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Clock3,
  Copy,
  Loader2,
  Play,
  Plus,
  Redo2,
  RefreshCcw,
  Sparkles,
  Trash2,
  Undo2,
} from 'lucide-react';
import { actionButtonBase, actionButtonVariants } from '@/app/workspace/_lib/constants';
import { formatPackLabel, formatUpdatedAt, getDisplayStatusMeta } from '@/app/workspace/_lib/labels';
import { renderDiffText, type buildTextDiff } from '@/app/workspace/_lib/text-diff';
import { renderSourceText, type SourceGlossaryMatch } from '@/app/workspace/_lib/text-highlight';
import type { DraftHistoryEntry, DraftSelectionRange, InsightTab, SaveState } from '@/app/workspace/_lib/types';
import { FuzzyMatchSource } from '@/components/workspace/FuzzyMatchSource';
import { GameUsage } from '@/components/workspace/GameUsage';
import { GenderPreview } from '@/components/workspace/GenderPreview';
import { MemoryMatches } from '@/components/workspace/MemoryMatches';
import { SuggestionOptionsList } from '@/components/workspace/SuggestionOptionsList';
import { renderReviewAuditPanel } from '@/components/workspace/review-audit';
import { normalizeDisplayStatus, type WorkspaceDetail } from '@/contracts/workspace';
import type { WorkspaceSuggestion } from '@/contracts/workspace-options';
import type { QueueStatusItem } from '@/hooks/workspace/useWorkspaceQueueState';
import type { CommunityReferenceMatch } from '@/hooks/workspace/useWorkspaceSemanticContext';
import type { TranslationReviewAudit } from '@/lib/translation-review-audit';
import { cn } from '@/lib/utils';
import type { CandidateScore } from '@/types';

type WorkspaceEditorPaneProps = {
  detail: WorkspaceDetail | null;
  detailQueueItem: QueueStatusItem | null;
  detailQueueLabel: string | null;
  isDetailProcessing: boolean;
  saveState: SaveState;
  handleEvaluateActiveOptions: (options?: {
    autoApprove?: boolean;
    forceApprove?: boolean;
    rowTimeoutMs?: number;
    evaluationMode?: CandidateScore['evaluationMode'];
  }) => Promise<void>;
  evaluatingSuggestionId: number | null;
  detailMutationLocked: boolean;
  draftText: string;
  detailEvaluationBusy: boolean;
  evaluateOptionsLabel: string;
  handleRunSingleAiEvaluation: () => Promise<void>;
  singleEvaluating: boolean;
  detailGenerationBusy: boolean;
  generateAiLabel: string;
  editingSuggestionId: number | null;
  editingOptionIsApproved: boolean;
  handleUnapprove: () => Promise<void>;
  handleApproveSuggestion: (
    optionOrId: WorkspaceSuggestion | number,
    approveOptions?: { warningReason?: string; advance?: boolean }
  ) => Promise<boolean>;
  editingOption: WorkspaceSuggestion | null;
  approvingSuggestionId: number | null;
  deletingSuggestionId: number | null;
  unapproving: boolean;
  handleDelete: () => Promise<void>;
  deleting: boolean;
  detailErrorMessage: string | null;
  handleCopySourceText: (englishText: string) => Promise<void>;
  sourceDiff: ReturnType<typeof buildTextDiff> | null;
  activeGlossaryMatches: SourceGlossaryMatch[];
  insertIntoDraft: (value: string) => void;
  sourceMissing: boolean;
  approvedReviewAudit: TranslationReviewAudit | null;
  lintDismissFor: (targetText: string) => Parameters<typeof renderReviewAuditPanel>[3];
  handleDraftUndo: () => void;
  draftUndoStack: DraftHistoryEntry[];
  handleDraftRedo: () => void;
  draftRedoStack: DraftHistoryEntry[];
  handleResetDraftToInitial: () => void;
  canResetDraftToInitial: boolean;
  setDraftTextWithHistory: (
    nextText: string,
    nextSelection: DraftSelectionRange | null,
    reason: DraftHistoryEntry['reason']
  ) => void;
  setEditingSuggestionId: Dispatch<SetStateAction<number | null>>;
  savingSuggestion: boolean;
  handleSaveSuggestion: () => Promise<number | null>;
  draftTextareaRef: RefObject<HTMLTextAreaElement | null>;
  rememberDraftSelection: (target: HTMLTextAreaElement | null) => void;
  detailAiBusy: boolean;
  pageJumping: boolean;
  nextMissingTag: string | null;
  draftReviewAudit: TranslationReviewAudit | null;
  semanticContextLoading: boolean;
  setActiveInsightTab: Dispatch<SetStateAction<InsightTab>>;
  activeInsightTab: InsightTab;
  glossarySuggestionsError: string | null;
  glossarySuggestions: SourceGlossaryMatch[];
  vectorContext: WorkspaceDetail['vectorContext'];
  handleDeleteSemanticMemory: (memoryId: number) => Promise<void>;
  deletingMemoryId: number | null;
  currentSourceText: string;
  translationMemory: WorkspaceDetail['translationMemory'];
  handleApproveExactMemoryMatch: (text: string, sourceLabel: string, matchKey: string) => Promise<void>;
  approvingExactMatchKey: string | null;
  suggestionsLoadedFor: string | null;
  selectedId: string | null;
  handleApplyTranslationMemory: (text: string, sourceLabel: string) => Promise<void>;
  communityReference: CommunityReferenceMatch[];
  suggestions: WorkspaceSuggestion[];
  handleClearEvaluationScores: (option?: WorkspaceSuggestion) => Promise<void>;
  clearingEvaluationKey: string | null;
  suggestionsLoading: boolean;
  suggestionsError: string | null;
  displaySuggestions: WorkspaceSuggestion[];
  reviewIssueSummary: { formatIssues: number; glossaryIssues: number; ragWarnings: number; safeRecommended: number };
  suggestionReviewAudits: Map<string, TranslationReviewAudit>;
  handleEditSuggestion: (suggestion: WorkspaceSuggestion) => void;
  handleEvaluateSingleSuggestion: (suggestionId: number, textToEvaluate: string) => Promise<void>;
  handleRefineSuggestion: (suggestionId: number) => Promise<void>;
  refiningSuggestionId: number | null;
  handleDeleteSuggestion: (suggestionId: number) => Promise<void>;
};

export function WorkspaceEditorPane({
  detail,
  detailQueueItem,
  detailQueueLabel,
  isDetailProcessing,
  saveState,
  handleEvaluateActiveOptions,
  evaluatingSuggestionId,
  detailMutationLocked,
  draftText,
  detailEvaluationBusy,
  evaluateOptionsLabel,
  handleRunSingleAiEvaluation,
  singleEvaluating,
  detailGenerationBusy,
  generateAiLabel,
  editingSuggestionId,
  editingOptionIsApproved,
  handleUnapprove,
  handleApproveSuggestion,
  editingOption,
  approvingSuggestionId,
  deletingSuggestionId,
  unapproving,
  handleDelete,
  deleting,
  detailErrorMessage,
  handleCopySourceText,
  sourceDiff,
  activeGlossaryMatches,
  insertIntoDraft,
  sourceMissing,
  approvedReviewAudit,
  lintDismissFor,
  handleDraftUndo,
  draftUndoStack,
  handleDraftRedo,
  draftRedoStack,
  handleResetDraftToInitial,
  canResetDraftToInitial,
  setDraftTextWithHistory,
  setEditingSuggestionId,
  savingSuggestion,
  handleSaveSuggestion,
  draftTextareaRef,
  rememberDraftSelection,
  detailAiBusy,
  pageJumping,
  nextMissingTag,
  draftReviewAudit,
  semanticContextLoading,
  setActiveInsightTab,
  activeInsightTab,
  glossarySuggestionsError,
  glossarySuggestions,
  vectorContext,
  handleDeleteSemanticMemory,
  deletingMemoryId,
  currentSourceText,
  translationMemory,
  handleApproveExactMemoryMatch,
  approvingExactMatchKey,
  suggestionsLoadedFor,
  selectedId,
  handleApplyTranslationMemory,
  communityReference,
  suggestions,
  handleClearEvaluationScores,
  clearingEvaluationKey,
  suggestionsLoading,
  suggestionsError,
  displaySuggestions,
  reviewIssueSummary,
  suggestionReviewAudits,
  handleEditSuggestion,
  handleEvaluateSingleSuggestion,
  handleRefineSuggestion,
  refiningSuggestionId,
  handleDeleteSuggestion,
}: WorkspaceEditorPaneProps) {
  return (
    <section className="flex h-full min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl shadow-black/20">
      <div className="border-b border-border px-5 py-2.5">
        <div className="flex flex-wrap items-center justify-end gap-2">
          <div className="mr-auto">
            <h2 className="sr-only">Trình soạn thảo</h2>
            {detail ? (
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={cn(
                    'inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-black uppercase tracking-wide shadow-sm',
                    getDisplayStatusMeta(detail.displayStatus).panelClassName
                  )}
                >
                  {getDisplayStatusMeta(detail.displayStatus).label}
                </span>
                {detailQueueItem?.state === 'queued' ? (
                  <span className="inline-flex items-center gap-2 rounded-full border border-amber-400/30 bg-amber-500/10 px-3 py-1.5 text-xs font-bold text-amber-800">
                    <Clock3 className="h-3.5 w-3.5" />
                    {detailQueueLabel ?? 'Đang chờ'}
                  </span>
                ) : detailQueueItem?.state === 'generating' ? (
                  <span className="inline-flex items-center gap-2 rounded-full border border-blue-400/30 bg-blue-500/10 px-3 py-1.5 text-xs font-bold text-blue-700">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    {detailQueueLabel ?? 'Đang tạo gợi ý'}
                  </span>
                ) : detailQueueItem?.state === 'failed' ? (
                  <span
                    className="inline-flex items-center gap-2 rounded-full border border-rose-400/30 bg-rose-500/10 px-3 py-1.5 text-xs font-bold text-rose-700"
                    title={detailQueueItem.errorMessage ?? 'AI tạo gợi ý thất bại'}
                  >
                    <AlertCircle className="h-3.5 w-3.5" />
                    Thất bại
                  </span>
                ) : null}
              </div>
            ) : (
              <div className="mt-1 text-sm font-semibold text-foreground">Chưa chọn chuỗi</div>
            )}
          </div>

          <div className="contents text-sm text-muted-foreground">
            {isDetailProcessing ? (
              <motion.span
                className="inline-flex items-center gap-2 rounded-full border border-blue-400/30 bg-blue-500/10 px-2.5 py-1 text-blue-700"
                animate={{ scale: [1, 1.06, 1] }}
                transition={{ duration: 1.2, repeat: Infinity, ease: 'easeInOut' }}
              >
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                AI đang xử lý
              </motion.span>
            ) : null}
            {saveState === 'saving' ? (
              <span className="inline-flex items-center gap-2 text-blue-700">
                <Loader2 className="h-4 w-4 animate-spin" />
                Đang lưu…
              </span>
            ) : null}
            {saveState === 'saved' ? (
              <span className="inline-flex items-center gap-2 text-emerald-700">
                <CheckCircle2 className="h-4 w-4" />
                Đã lưu
              </span>
            ) : null}
            {saveState === 'error' ? (
              <span className="inline-flex items-center gap-2 text-rose-700">
                <AlertCircle className="h-4 w-4" />
                Lưu thất bại
              </span>
            ) : null}
            <div className="contents">
            <button
	              type="button"
	              onClick={() => void handleEvaluateActiveOptions()}
	              disabled={!detail || evaluatingSuggestionId !== null || detailMutationLocked || (!detail.translationId && !draftText.trim())}
	              className={cn(actionButtonBase, actionButtonVariants.secondary)}
	              title="Chấm điểm tất cả phương án tiếng Việt của dòng này"
	            >
              {evaluatingSuggestionId === -1 || detailEvaluationBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              {evaluatingSuggestionId === -1 ? 'Đang xếp hàng…' : evaluateOptionsLabel}
            </button>
            <button
	              type="button"
	              onClick={() => void handleEvaluateActiveOptions({ evaluationMode: 'deep', rowTimeoutMs: 600_000 })}
	              disabled={!detail || evaluatingSuggestionId !== null || detailMutationLocked || (!detail.translationId && !draftText.trim())}
	              className={cn(actionButtonBase, actionButtonVariants.secondary)}
	              title="Chấm điểm thủ công (chỉ chấm, không duyệt) có bật suy luận và thời gian chờ dài hơn cho các dòng khó"
	            >
              {evaluatingSuggestionId === -1 || detailEvaluationBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <BookOpen className="h-4 w-4" />}
              Chấm điểm sâu
            </button>
            <button
	              type="button"
	              onClick={() => void handleEvaluateActiveOptions({ autoApprove: true, forceApprove: true })}
	              disabled={!detail || evaluatingSuggestionId !== null || detailMutationLocked || (!detail.translationId && !draftText.trim())}
	              className={cn(actionButtonBase, actionButtonVariants.primary)}
	              title="Chấm điểm lại các phương án và duyệt kết quả an toàn tốt nhất, thay bản đã duyệt hiện tại nếu cần"
	            >
              {evaluatingSuggestionId === -1 || detailEvaluationBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
              {evaluatingSuggestionId === -1 ? 'Đang xếp hàng…' : 'Chấm điểm + duyệt'}
            </button>
            <button
	              type="button"
	              onClick={() => void handleRunSingleAiEvaluation()}
	              disabled={!detail || singleEvaluating || detailMutationLocked}
	              className={cn(actionButtonBase, actionButtonVariants.ai)}
	              title="Tạo gợi ý AI cho chuỗi này"
	            >
              {singleEvaluating || detailGenerationBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              {generateAiLabel}
            </button>
            </div>
            <div className="contents">
            {editingSuggestionId !== null ? (
              <button
                type="button"
                onClick={() =>
                  editingOptionIsApproved
                    ? void handleUnapprove()
                    : void handleApproveSuggestion(editingOption ?? editingSuggestionId)
                }
                disabled={
                  !detail ||
                  detailMutationLocked ||
                  approvingSuggestionId !== null ||
                  deletingSuggestionId !== null ||
                  (editingOptionIsApproved && unapproving)
                }
                className={cn(
                  actionButtonBase,
                  editingOptionIsApproved ? actionButtonVariants.warning : actionButtonVariants.primary
                )}
                title={editingOptionIsApproved ? 'Bỏ duyệt phương án đang chọn' : 'Duyệt phương án đang mở trong trình soạn thảo'}
              >
                {approvingSuggestionId === editingSuggestionId || (editingOptionIsApproved && unapproving) ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : editingOptionIsApproved ? (
                  <Undo2 className="h-4 w-4" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" />
                )}
                {editingOptionIsApproved ? 'Bỏ duyệt phương án đang chọn' : 'Duyệt phương án đang chọn'}
              </button>
            ) : null}
            </div>
            <div className="contents">
            <button
	              type="button"
	              onClick={() => void handleDelete()}
	              disabled={!detail || deleting || detailMutationLocked}
	              className={cn(actionButtonBase, actionButtonVariants.destructive)}
	              title="Xóa chuỗi này"
	            >
              {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              Xóa
            </button>
            {detail && normalizeDisplayStatus(detail.displayStatus) === 'approved' ? (
              <button
	                type="button"
	                onClick={() => void handleUnapprove()}
	                disabled={!detail || unapproving || detailMutationLocked}
	                className={cn(actionButtonBase, actionButtonVariants.warning)}
	                title="Bỏ duyệt chuỗi này"
	              >
                {unapproving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />}
                Bỏ duyệt
              </button>
            ) : null}
            </div>
          </div>
        </div>
      </div>

      <div className="workspace-editor-scrollbar flex-1 overflow-y-auto px-5 pt-0 pb-5">
        {!detail ? (
          <div className="flex h-full flex-col items-center justify-center text-center select-none">
            <div className="space-y-6">
              <div className="relative mx-auto flex h-32 w-32 items-center justify-center">
                <div className="absolute inset-0 animate-pulse rounded-full bg-blue-500/10 blur-3xl" />
                <div className="relative flex h-24 w-24 items-center justify-center rounded-[2rem] border border-border bg-card/50 shadow-2xl backdrop-blur-xl">
                  <ArrowLeft className="h-10 w-10 text-blue-700/50" />
                </div>
              </div>
              <div className="space-y-2">
                <h3 className="text-2xl font-black tracking-tight text-foreground">Sẵn sàng dịch</h3>
                <p className="mx-auto max-w-xs text-sm leading-relaxed text-muted-foreground">
                  Chọn một chuỗi ở khung bên trái để bắt đầu dịch với sự hỗ trợ của AI.
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {detailErrorMessage ? (
              <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800">
                Không làm mới được chi tiết mới nhất. Đang hiện nội dung tải gần nhất.
                <span className="ml-2 text-amber-800/90">{detailErrorMessage}</span>
              </div>
            ) : null}

            <div className="sticky top-0 z-20 rounded-xl border border-border bg-card/95 p-4 shadow-lg shadow-black/10 backdrop-blur-xl">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Bản tiếng Anh</div>
                  <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-2.5 py-1 font-mono text-xs text-muted-foreground">
                    {detail.instanceId}
                  </span>
                  <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-2.5 py-1 font-mono text-xs text-muted-foreground">
                    {detail.sourceLabel ?? formatPackLabel(detail.dlcTag)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopySourceText(detail.sourceText ?? '')}
                  className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-foreground transition hover:border-blue-400/50 hover:text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label="Sao chép bản tiếng Anh"
                  title="Sao chép bản tiếng Anh"
                >
                  <Copy className="h-4 w-4" />
                </button>
              </div>

              {sourceDiff ? (
                <div className="mt-4 space-y-4">
                  <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                      <div>
                        <div className="font-bold">Bản tiếng Anh đã đổi từ lần soát trước</div>
                        <div className="mt-1 text-amber-900/90">
                          So sánh bản tiếng Anh cũ với bản vừa tải lên trước khi duyệt hoặc xuất.
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="grid gap-3 xl:grid-cols-2">
                    <div className="rounded-xl border border-rose-400/20 bg-rose-500/10 p-4">
                      <div className="mb-2 text-[0.68rem] font-black uppercase tracking-[0.22em] text-rose-700">
                        Bản tiếng Anh trước
                      </div>
                      <div className="whitespace-pre-wrap text-base font-semibold leading-7 text-slate-900">
                        {renderDiffText(sourceDiff.previous, activeGlossaryMatches, insertIntoDraft)}
                      </div>
                    </div>
                    <div className="rounded-xl border border-emerald-400/20 bg-emerald-500/10 p-4">
                      <div className="mb-2 text-[0.68rem] font-black uppercase tracking-[0.22em] text-emerald-700">
                        Bản tiếng Anh hiện tại
                      </div>
                      <div className="whitespace-pre-wrap text-base font-semibold leading-7 text-slate-950">
                        {renderDiffText(sourceDiff.current, activeGlossaryMatches, insertIntoDraft)}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="workspace-soft-scrollbar mt-3 max-h-40 overflow-y-auto rounded-xl border border-border bg-card/40 px-4 py-3">
                  <div className="whitespace-pre-wrap wrap-anywhere text-[1rem] font-semibold leading-7 text-foreground">
                    {renderSourceText(detail.sourceText ?? '', activeGlossaryMatches, insertIntoDraft)}
                  </div>
                </div>
              )}

              {sourceMissing ? (
                <div className="mt-4 rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700">
                  <div className="font-bold text-rose-800">Bản tiếng Anh không có trong lần tải lên mới nhất</div>
                  <div className="mt-1">
                    Dòng này được giữ lại để tra lịch sử và soát, nhưng bị loại khỏi bản xuất mặc định cho đến khi bản tiếng Anh xuất hiện lại.
                  </div>
                </div>
              ) : null}
            </div>

            <GameUsage stringKey={detail.instanceId} text={draftText || (detail.vietnameseText ?? '')} />

            <div className="rounded-2xl border border-border bg-card/90 p-4">
              <div className="flex items-center justify-between gap-3">
                <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Bản dịch chính thức</div>
                <motion.span
                  layout
                  className={cn(
                    'rounded-full border px-3 py-1.5 text-xs font-black uppercase tracking-wide',
                    getDisplayStatusMeta(detail.displayStatus).badgeClassName
                  )}
                >
                  {getDisplayStatusMeta(detail.displayStatus).label}
                </motion.span>
              </div>

              <div className="mt-4 rounded-2xl border border-border bg-card/90 px-4 py-4 text-sm leading-relaxed text-foreground">
                {detail.status === 'approved' && (detail.vietnameseText ?? '').trim().length > 0 ? (
                  <div className="whitespace-pre-wrap">{detail.vietnameseText}</div>
                ) : (
                  <div className="text-muted-foreground">Chưa có bản dịch đã duyệt.</div>
                )}
              </div>
              {renderReviewAuditPanel(approvedReviewAudit, 'Kiểm tra bản đã duyệt', undefined, lintDismissFor(detail.vietnameseText ?? ''))}

              <div className="mt-4 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5">
                  <Clock3 className="h-3.5 w-3.5" />
                  Sửa lần cuối bởi {detail.lastEditedBy}
                </span>
                <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5">
                  Cập nhật {formatUpdatedAt(detail.updatedAt)}
                </span>
                <span className="inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5">
                  Lưu gợi ý trước, rồi duyệt phương án tốt nhất bên dưới
                </span>
              </div>
            </div>

            <div className="rounded-2xl border border-border bg-card/90 p-3">
              <div className="flex items-center justify-between gap-3">
                <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Khung soạn thảo</div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {saveState === 'saving' ? (
                    <span className="inline-flex items-center gap-2 text-xs text-blue-700">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Đang lưu gợi ý…
                    </span>
                  ) : null}
                  <button
                    type="button"
                    onClick={handleDraftUndo}
                    disabled={detailMutationLocked || draftUndoStack.length === 0}
                    className="inline-flex size-9 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground transition hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                    title="Hoàn tác thay đổi bản nháp (Ctrl+Z)"
                    aria-label="Hoàn tác thay đổi bản nháp"
                  >
                    <Undo2 className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleDraftRedo}
                    disabled={detailMutationLocked || draftRedoStack.length === 0}
                    className="inline-flex size-9 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground transition hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
                    title="Làm lại thay đổi bản nháp (Ctrl+Y hoặc Ctrl+Shift+Z)"
                    aria-label="Làm lại thay đổi bản nháp"
                  >
                    <Redo2 className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleResetDraftToInitial}
                    disabled={!canResetDraftToInitial}
                    className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-border bg-card px-3 text-xs font-bold text-foreground transition hover:border-blue-300 disabled:cursor-not-allowed disabled:opacity-45"
                    title="Đưa bản nháp về nội dung tải lần đầu của dòng này hoặc của phương án đang sửa"
                  >
                    <RefreshCcw className="h-4 w-4" />
                    Đặt lại
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDraftTextWithHistory('', { start: 0, end: 0 }, 'clear');
                      setEditingSuggestionId(null);
                    }}
                    disabled={savingSuggestion || detailMutationLocked || draftText.trim().length === 0}
                    className="inline-flex h-9 items-center justify-center rounded-lg border border-border bg-card px-3 text-xs font-bold text-foreground transition hover:border-blue-300 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    Xóa
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSaveSuggestion()}
                    disabled={savingSuggestion || detailMutationLocked || draftText.trim().length === 0}
                    className="inline-flex h-9 items-center justify-center gap-2 rounded-lg border border-emerald-400/40 bg-emerald-700 px-3 text-xs font-bold text-white shadow-sm shadow-emerald-950/30 transition hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {savingSuggestion ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                    {savingSuggestion ? 'Đang lưu…' : 'Lưu'}
                  </button>
                </div>
              </div>

              <div className="mt-3">
                <textarea
                  ref={draftTextareaRef}
                  value={draftText}
                  onChange={(event) => {
                    const selection = {
                      start: event.currentTarget.selectionStart,
                      end: event.currentTarget.selectionEnd,
                    };
                    rememberDraftSelection(event.currentTarget);
                    const inputType = (event.nativeEvent as InputEvent).inputType ?? '';
                    setDraftTextWithHistory(
                      event.target.value,
                      selection,
                      inputType.includes('insertFromPaste') ? 'paste' : 'typing'
                    );
                  }}
                  onClick={(event) => rememberDraftSelection(event.currentTarget)}
                  onFocus={(event) => rememberDraftSelection(event.currentTarget)}
                  onKeyUp={(event) => rememberDraftSelection(event.currentTarget)}
                  onSelect={(event) => rememberDraftSelection(event.currentTarget)}
                  spellCheck={false}
                  disabled={savingSuggestion || detailAiBusy}
                  // Read-only, not disabled: the focus stays here for the row that opens next.
                  readOnly={pageJumping}
                  placeholder="Soạn gợi ý bản dịch mới tại đây…"
                  className="min-h-[180px] w-full rounded-2xl border border-border bg-card/50 px-4 py-4 text-sm leading-relaxed text-foreground outline-none transition-all duration-200 placeholder:text-muted-foreground focus:border-blue-500/40 focus:ring-2 focus:ring-blue-500/15 disabled:cursor-not-allowed disabled:opacity-80"
                />
              </div>
              {nextMissingTag ? (
                <button
                  type="button"
                  onClick={() => insertIntoDraft(nextMissingTag)}
                  disabled={savingSuggestion || detailMutationLocked}
                  aria-keyshortcuts="Alt+M"
                  className="mt-3 inline-flex max-w-full items-center gap-2 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-bold text-foreground transition hover:border-blue-400/50 hover:text-blue-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                  Chèn thẻ còn thiếu
                  <span className="truncate font-mono font-normal">{nextMissingTag}</span>
                  <kbd className="font-mono font-normal text-muted-foreground">Alt+M</kbd>
                </button>
              ) : null}
              <GenderPreview text={draftText} />
              {renderReviewAuditPanel(draftReviewAudit, 'Kiểm tra bản nháp', detail
                ? {
                    sourceText: detail.sourceText ?? detail.englishText ?? '',
                    targetText: draftText,
                    disabled: savingSuggestion || detailMutationLocked,
                    apply: (text) => setDraftTextWithHistory(text, { start: text.length, end: text.length }, 'replace'),
                  }
                : undefined, lintDismissFor(draftText))}
            </div>

            <div className="rounded-2xl border border-border bg-card/90 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Khung tham khảo</div>
                {semanticContextLoading ? (
                  <span className="inline-flex items-center gap-2 text-xs text-blue-700">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Đang tải phân tích AI…
                  </span>
                ) : null}
              </div>

              <div className="mt-4 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveInsightTab('glossary')}
                  className={cn(
                    'rounded-full border px-3 py-1.5 text-xs font-bold uppercase tracking-wide transition-all duration-200',
                    activeInsightTab === 'glossary'
                      ? 'border-blue-500/40 bg-blue-500/15 text-blue-700'
                      : 'border-border bg-card text-muted-foreground hover:border-border hover:text-foreground'
                  )}
                >
                  Thuật ngữ / Ngữ cảnh
                </button>
                <button
                  type="button"
                  onClick={() => setActiveInsightTab('memory')}
                  className={cn(
                    'rounded-full border px-3 py-1.5 text-xs font-bold uppercase tracking-wide transition-all duration-200',
                    activeInsightTab === 'memory'
                      ? 'border-fuchsia-500/40 bg-fuchsia-500/15 text-fuchsia-700'
                      : 'border-border bg-card text-muted-foreground hover:border-border hover:text-foreground'
                  )}
                >
                  Bộ nhớ dịch
                </button>
              </div>

              {activeInsightTab === 'glossary' ? (
                <>
                  {glossarySuggestionsError ? (
                    <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700">
                      {glossarySuggestionsError}
                    </div>
                  ) : null}

                  <div className="mt-4 grid gap-4 xl:grid-cols-2">
                    <div className="space-y-3">
                      <div className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">Thuật ngữ</div>
                      {semanticContextLoading ? (
                        <div className="rounded-xl border border-blue-500/20 bg-blue-500/10 px-4 py-4 text-sm text-blue-700">
                          <div className="inline-flex items-center gap-2">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Đang tải phân tích AI…
                          </div>
                        </div>
                      ) : (glossarySuggestions ?? []).length === 0 ? (
                        <div className="rounded-xl border border-dashed border-border px-4 py-4 text-sm text-muted-foreground">
                          Không phát hiện thuật ngữ nào khớp với bản tiếng Anh này.
                        </div>
                      ) : (
                        (glossarySuggestions ?? []).map((entry) => (
                          <div key={`editor-glossary-${entry.id}`} className="rounded-xl border border-border bg-card p-3 transition-all duration-200 hover:border-border">
                            <div className="flex items-center justify-between gap-2">
                              <div className="font-semibold text-foreground">{entry.englishTerm ?? ''}</div>
                              <div className="flex shrink-0 items-center gap-2">
                                {entry.isLocked ? (
                                  <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-emerald-700">
                                    Khóa
                                  </span>
                                ) : null}
                                <button
                                  type="button"
                                  onClick={() => insertIntoDraft(entry.vietnameseTerm ?? '')}
                                  disabled={detailMutationLocked}
                                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-2 text-xs font-bold text-emerald-800 transition hover:bg-emerald-500/15 disabled:cursor-not-allowed disabled:opacity-40"
                                  aria-label={`Chèn thuật ngữ ${entry.englishTerm ?? ''}`}
                                  title={`Chèn ${entry.vietnameseTerm ?? ''} vào khung soạn thảo`}
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                  Chèn
                                </button>
                              </div>
                            </div>
                            <div className="mt-1 text-sm text-emerald-700">{entry.vietnameseTerm ?? ''}</div>
                            {entry.rulesContext ? (
                              <div className="mt-2 text-xs leading-relaxed text-muted-foreground">{entry.rulesContext}</div>
                            ) : null}
                          </div>
                        ))
                      )}
                    </div>

                    <div className="space-y-3">
                      <div className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">Ngữ cảnh vector</div>
                      {semanticContextLoading ? (
                        <div className="rounded-xl border border-blue-500/20 bg-blue-500/10 px-4 py-4 text-sm text-blue-700">
                          <div className="inline-flex items-center gap-2">
                            <Loader2 className="h-4 w-4 animate-spin" />
                            Đang tải phân tích AI…
                          </div>
                        </div>
                      ) : vectorContext.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-border px-4 py-4 text-sm text-muted-foreground">
                          Không tìm thấy kết quả ngữ nghĩa có độ tin cậy cao cho chuỗi này.
                        </div>
                      ) : (
                        vectorContext.slice(0, 4).map((context, index) => (
                          <div
                            key={`editor-context-${context.memoryId}-${context.englishText || index}`}
                            className="rounded-xl border border-border bg-card p-3 transition-all duration-200 hover:border-border"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                                Độ tương đồng {(1 - (context.distance ?? 1)).toFixed(2)}
                              </div>
                              <button
                                type="button"
                                onClick={() => void handleDeleteSemanticMemory(context.memoryId)}
                                disabled={deletingMemoryId === context.memoryId}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-500/25 bg-rose-500/10 text-rose-700 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                                title="Xóa bộ nhớ vector"
                              >
                                {deletingMemoryId === context.memoryId ? (
                                  <Loader2 className="h-4 w-4 animate-spin" />
                                ) : (
                                  <Trash2 className="h-4 w-4" />
                                )}
                              </button>
                            </div>
                            <FuzzyMatchSource source={currentSourceText} candidate={context.englishText ?? ''} className="mt-1 text-sm font-medium text-foreground" />
                            {context.vietnameseText ? (
                              <div className="mt-2 rounded-lg border border-blue-500/20 bg-blue-500/10 px-2.5 py-2 text-sm text-blue-700">
                                {context.vietnameseText}
                              </div>
                            ) : null}
                            {context.instanceId || context.sourceLabel || context.dlcTag ? (
                              <div className="mt-2 text-xs text-muted-foreground">
                                {context.instanceId ? `Instance ${context.instanceId}` : null}
                                {context.instanceId && (context.sourceLabel || context.dlcTag) ? ' · ' : null}
                                {context.sourceLabel ?? formatPackLabel(context.dlcTag)}
                              </div>
                            ) : null}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </>
              ) : (
                <MemoryMatches
                  semanticContextLoading={semanticContextLoading}
                  translationMemory={translationMemory}
                  currentSourceText={currentSourceText}
                  handleApproveExactMemoryMatch={handleApproveExactMemoryMatch}
                  detailMutationLocked={detailMutationLocked}
                  approvingSuggestionId={approvingSuggestionId}
                  approvingExactMatchKey={approvingExactMatchKey}
                  suggestionsLoadedFor={suggestionsLoadedFor}
                  selectedId={selectedId}
                  handleApplyTranslationMemory={handleApplyTranslationMemory}
                  handleDeleteSemanticMemory={handleDeleteSemanticMemory}
                  deletingMemoryId={deletingMemoryId}
                  communityReference={communityReference}
                />
              )}
            </div>

            <SuggestionOptionsList
              suggestions={suggestions}
              handleClearEvaluationScores={handleClearEvaluationScores}
              clearingEvaluationKey={clearingEvaluationKey}
              evaluatingSuggestionId={evaluatingSuggestionId}
              detailMutationLocked={detailMutationLocked}
              suggestionsLoading={suggestionsLoading}
              suggestionsError={suggestionsError}
              activeGlossaryMatches={activeGlossaryMatches}
              translationMemory={translationMemory}
              semanticContextLoading={semanticContextLoading}
              vectorContext={vectorContext}
              displaySuggestions={displaySuggestions}
              reviewIssueSummary={reviewIssueSummary}
              detail={detail}
              suggestionReviewAudits={suggestionReviewAudits}
              handleEditSuggestion={handleEditSuggestion}
              editingSuggestionId={editingSuggestionId}
              handleEvaluateSingleSuggestion={handleEvaluateSingleSuggestion}
              handleRefineSuggestion={handleRefineSuggestion}
              refiningSuggestionId={refiningSuggestionId}
              detailEvaluationBusy={detailEvaluationBusy}
              handleEvaluateActiveOptions={handleEvaluateActiveOptions}
              handleUnapprove={handleUnapprove}
              handleApproveSuggestion={handleApproveSuggestion}
              approvingSuggestionId={approvingSuggestionId}
              deletingSuggestionId={deletingSuggestionId}
              unapproving={unapproving}
              handleDeleteSuggestion={handleDeleteSuggestion}
              insertIntoDraft={insertIntoDraft}
            />

          </div>
        )}
      </div>
    </section>
  );
}
