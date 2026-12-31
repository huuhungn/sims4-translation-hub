import { useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { dismissedLintCodesFor } from '@/app/workspace/_lib/lint-dismissals';
import {
  getWorkspaceOptionKey,
  getWorkspaceOptionTextKey,
  normalizeWorkspaceOption,
} from '@/app/workspace/_lib/suggestion-options';
import { hasBlockingEvaluationRisk } from '@/app/workspace/_lib/suggestion-quality';
import type { SaveState, WorkspaceConfirmDialogState } from '@/app/workspace/_lib/types';
import * as workspaceApi from '@/app/workspace/_lib/workspace-api';
import type { WorkspaceDetail, WorkspaceListItem } from '@/contracts/workspace';
import type { WorkspaceSuggestion } from '@/contracts/workspace-options';
import type { useWorkspaceBulkActions } from '@/hooks/workspace/useWorkspaceBulkActions';
import { formatNumber } from '@/lib/format-number';
import {
  buildTranslationReviewAudit,
  getApprovalWarnings,
  type ReviewGlossaryEntry,
} from '@/lib/translation-review-audit';
import type { CandidateScore, TranslationSuggestionSource } from '@/types';

/** The actions on the options of the open row: save, score, approve and delete, new ones from AI and from the memory. */
export function useSuggestionActions({
  detail,
  selectedId,
  selectedProjectId,
  selectedFileId,
  detailMutationLocked,
  draftText,
  savingSuggestion,
  suggestionsLoadedFor,
  reviewGlossaryEntries,
  selectedIdRef,
  suggestionsRef,
  initialDraftTextRef,
  draftSyncStateRef,
  setDetail,
  setSuggestions,
  setSavingSuggestion,
  setEditingSuggestionId,
  setSaveState,
  setConfirmDialog,
  setErrorMessage,
  setSuccessMessage,
  updateSelectedItem,
  promoteSourceRowToTarget,
  applyWorkspaceRowSnapshot,
  resetDraftHistory,
  refreshSuggestions,
  markProcessing,
  clearProcessing,
  trackTranslationIds,
  resumeQueuePolling,
  queueEvaluationJobs,
}: {
  detail: WorkspaceDetail | null;
  selectedId: string | null;
  selectedProjectId: string | null;
  selectedFileId: string | null;
  detailMutationLocked: boolean;
  draftText: string;
  savingSuggestion: boolean;
  suggestionsLoadedFor: string | null;
  reviewGlossaryEntries: ReviewGlossaryEntry[];
  selectedIdRef: RefObject<string | null>;
  suggestionsRef: RefObject<WorkspaceSuggestion[]>;
  initialDraftTextRef: RefObject<string>;
  draftSyncStateRef: RefObject<{ dirty: boolean }>;
  setDetail: Dispatch<SetStateAction<WorkspaceDetail | null>>;
  setSuggestions: Dispatch<SetStateAction<WorkspaceSuggestion[]>>;
  setSavingSuggestion: Dispatch<SetStateAction<boolean>>;
  setEditingSuggestionId: Dispatch<SetStateAction<number | null>>;
  setSaveState: Dispatch<SetStateAction<SaveState>>;
  setConfirmDialog: Dispatch<SetStateAction<WorkspaceConfirmDialogState>>;
  setErrorMessage: Dispatch<SetStateAction<string | null>>;
  setSuccessMessage: Dispatch<SetStateAction<string | null>>;
  updateSelectedItem: (id: string, patch: Partial<WorkspaceListItem>) => void;
  promoteSourceRowToTarget: (sourceRowId: string, translationId: number, patch?: Partial<WorkspaceListItem>) => string;
  applyWorkspaceRowSnapshot: (workspaceRow: WorkspaceDetail | undefined | null) => void;
  resetDraftHistory: () => void;
  refreshSuggestions: () => void;
  markProcessing: (ids: string[]) => void;
  clearProcessing: (ids: string[]) => void;
  trackTranslationIds: (ids: number[]) => void;
  resumeQueuePolling: () => void;
  queueEvaluationJobs: ReturnType<typeof useWorkspaceBulkActions>['queueEvaluationJobs'];
}) {
  const [singleEvaluating, setSingleEvaluating] = useState(false);
  const [approvingSuggestionId, setApprovingSuggestionId] = useState<number | null>(null);
  // Key of the TM card whose exact match is being approved; only that card shows the spinner.
  const [approvingExactMatchKey, setApprovingExactMatchKey] = useState<string | null>(null);
  // Synchronous lock: state updates land too late to stop a double click on the two-request flow.
  const approvingExactMatchRef = useRef(false);
  const [deletingSuggestionId, setDeletingSuggestionId] = useState<number | null>(null);
  const [evaluatingSuggestionId, setEvaluatingSuggestionId] = useState<number | null>(null);
  const [clearingEvaluationKey, setClearingEvaluationKey] = useState<string | null>(null);
  const [refiningSuggestionId, setRefiningSuggestionId] = useState<number | null>(null);
  // Approving an option whose audit has warnings waits here for the reviewer's reason.
  const [warningApproval, setWarningApproval] = useState<{
    option: WorkspaceSuggestion;
    warnings: string[];
    advance: boolean;
  } | null>(null);
  const [warningReason, setWarningReason] = useState('');

  const createSuggestion = async (source: TranslationSuggestionSource, suggestedText: string) => {
    if (!selectedId) {
      throw new Error('Chọn một bản dịch trước khi tạo gợi ý.');
    }

    return workspaceApi.createSuggestion(
      selectedId,
      { projectId: selectedProjectId, fileId: selectedFileId },
      { suggestedText, source, sourceId: detail?.sourceId ?? undefined, targetLocale: 'Vietnamese' }
    );
  };

  const handleSaveSuggestion = async (): Promise<number | null> => {
    if (!detail || !selectedId || savingSuggestion || detailMutationLocked) return null;

    const suggestedText = draftText;
    if (!/\S/u.test(suggestedText)) {
      setErrorMessage('Nhập bản nháp gợi ý trước khi lưu.');
      return null;
    }

    setSavingSuggestion(true);
    setSaveState('saving');
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const result = await createSuggestion('human', suggestedText);
      const savedSuggestion = result.suggestion;
      const draftPatch: Partial<WorkspaceListItem> = {
        displayStatus: 'draft',
        hasSuggestions: true,
        humanDraftSuggestionId: savedSuggestion.id,
        humanDraftText: savedSuggestion.suggestedText,
        suggestionCount: Math.max(Number(detail.suggestionCount ?? 0), 1),
      };
      if (detail.translationId === null) {
        promoteSourceRowToTarget(selectedId, savedSuggestion.translationId, draftPatch);
      } else {
        updateSelectedItem(selectedId, draftPatch);
      }
      setSuccessMessage(result.created ? 'Đã lưu gợi ý.' : 'Gợi ý này đã có.');
      // Another row was opened meanwhile: the options, the detail and the editor on screen are not of this row.
      if (selectedIdRef.current !== selectedId) {
        setSaveState('idle');
        return savedSuggestion.translationId;
      }
      const savedOption = normalizeWorkspaceOption(savedSuggestion);
      setSuggestions((current) => [
        savedOption,
        ...current.filter((suggestion) => suggestion.id !== savedOption.id),
      ]);
	      setEditingSuggestionId(null);
      initialDraftTextRef.current = savedSuggestion.suggestedText;
      draftSyncStateRef.current.dirty = false;
	      setDetail((current) =>
        current
          ? {
              ...current,
              id: current.translationId === null ? `target:${savedSuggestion.translationId}` : current.id,
              translationId: savedSuggestion.translationId,
              humanDraftSuggestionId: savedSuggestion.id,
              humanDraftText: savedSuggestion.suggestedText,
              hasSuggestions: true,
              suggestionCount: Math.max(Number(current.suggestionCount ?? 0), 1),
              options: [
                savedOption,
                ...(current.options ?? []).filter((option) => option.id !== savedOption.id),
              ],
            }
          : current
      );
      setSaveState('saved');
      resetDraftHistory();
      window.setTimeout(() => {
        setSaveState((current) => (current === 'saved' ? 'idle' : current));
      }, 1000);
      return savedSuggestion.translationId;
    } catch (error) {
      setSaveState('error');
      setErrorMessage(error instanceof Error ? error.message : 'Không lưu được gợi ý');
      return null;
    } finally {
      setSavingSuggestion(false);
    }
  };

  const handleEvaluateSingleSuggestion = async (suggestionId: number, textToEvaluate: string) => {
    if (!detail || !selectedId || evaluatingSuggestionId !== null || detailMutationLocked) return;

    setEvaluatingSuggestionId(suggestionId);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const data = await workspaceApi.evaluateSuggestion({
        projectId: detail.projectId,
        englishText: detail.englishText,
        vietnameseText: textToEvaluate,
        ...(suggestionId !== -1 && detail.translationId
          ? {
              translationId: detail.translationId,
              optionKey: suggestionId < 0 ? `history:${Math.abs(suggestionId)}` : `suggestion:${suggestionId}`,
              ...(suggestionId > 0 ? { suggestionId } : {}),
            }
          : {}),
      });

      const evaluatedSuggestion = data.suggestion;
      if (evaluatedSuggestion) {
        const evaluatedOption = normalizeWorkspaceOption(evaluatedSuggestion);
        setSuggestions((current) =>
          current.map((suggestion) =>
            suggestion.id === evaluatedOption.id ? evaluatedOption : suggestion
          )
        );
        setDetail((current) =>
          current
            ? {
                ...current,
                options: (current.options ?? []).map((option) =>
                  option.id === evaluatedOption.id ? evaluatedOption : option
                ),
              }
            : current
        );
      }

      const scorePercent = Math.round(
        Math.max(0, Math.min(100, data.absoluteScore ?? data.scorePercent ?? data.score * 10))
      );
      setSuccessMessage(`Điểm chấm AI: ${scorePercent}/100. ${data.reasoning}`);
    } catch (err) {
      console.error(err);
      setErrorMessage(err instanceof Error ? err.message : 'Đã xảy ra lỗi khi chấm điểm');
    } finally {
      setEvaluatingSuggestionId(null);
    }
  };

  const handleClearEvaluationScores = async (option?: WorkspaceSuggestion) => {
    if (!detail?.translationId || clearingEvaluationKey !== null || detailMutationLocked) return;

    const optionKey = option ? getWorkspaceOptionKey(option) : undefined;
    const clearKey = optionKey ?? 'all';
    setClearingEvaluationKey(clearKey);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const data = await workspaceApi.clearEvaluationScores({
        translationId: detail.translationId,
        ...(optionKey ? { optionKey } : {}),
      });

      if (data.options) {
        const updatedOptions = data.options.map(normalizeWorkspaceOption);
        setSuggestions(updatedOptions);
        setDetail((current) =>
          current && current.translationId === data.translationId
            ? { ...current, options: updatedOptions }
            : current
        );
      } else if (data.option) {
        const updatedOption = normalizeWorkspaceOption(data.option);
        const updatedOptionKey = getWorkspaceOptionKey(updatedOption);
        setSuggestions((current) =>
          current.map((candidate) =>
            getWorkspaceOptionKey(candidate) === updatedOptionKey ? updatedOption : candidate
          )
        );
        setDetail((current) =>
          current && current.translationId === data.translationId
            ? {
                ...current,
                options: (current.options ?? []).map((candidate) =>
                  getWorkspaceOptionKey(candidate) === updatedOptionKey ? updatedOption : candidate
                ),
              }
            : current
        );
      }

      setSuccessMessage(
        data.clearedCount > 0
          ? optionKey
            ? 'Đã xóa điểm AI. Chạy Chấm điểm lại để chấm phương án này.'
            : `Đã xóa ${formatNumber(data.clearedCount)} điểm AI đã lưu. Chạy Chấm điểm phương án để chấm lại.`
          : 'Không có điểm AI nào được lưu cho lựa chọn này.'
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không xóa được điểm chấm AI');
    } finally {
      setClearingEvaluationKey(null);
    }
  };

  const handleEvaluateActiveOptions = async (
    options: {
      autoApprove?: boolean;
      forceApprove?: boolean;
      rowTimeoutMs?: number;
      evaluationMode?: CandidateScore['evaluationMode'];
    } = {}
  ) => {
    if (!detail || !selectedId || evaluatingSuggestionId !== null || detailMutationLocked) return;

    setEvaluatingSuggestionId(-1);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      let translationId = detail.translationId;
      const shouldSaveDirtyDraft = draftSyncStateRef.current.dirty && draftText.trim().length > 0;

      if (shouldSaveDirtyDraft) {
        translationId = (await handleSaveSuggestion()) ?? translationId;
      }

      if (!translationId) {
        setErrorMessage('Lưu một bản nháp tiếng Việt trước khi chấm điểm phương án cho dòng này.');
        return;
      }

      const result = await queueEvaluationJobs([translationId], options);
      if ((result.clearedEvaluationCount ?? 0) > 0) {
        refreshSuggestions();
      }
      setSuccessMessage(
        result.queuedCount > 0
          ? `${options.evaluationMode === 'deep' ? 'Đã xếp hàng chấm điểm sâu (chỉ chấm)' : options.autoApprove ? 'Đã xếp hàng chấm điểm AI + duyệt' : 'Đã xếp hàng chấm điểm AI'} cho ${formatNumber(result.eligibleCount)} bộ phương án. ${result.clearedEvaluationCount ? `Đã xóa ${formatNumber(result.clearedEvaluationCount)} điểm cũ trước.` : ''}`.trim()
          : result.clearedEvaluationCount
            ? `Đã xóa ${formatNumber(result.clearedEvaluationCount)} điểm cũ, nhưng không có tác vụ chấm điểm AI mới nào được xếp hàng.`
            : 'Không có tác vụ chấm điểm AI mới nào được xếp hàng cho dòng này.'
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không xếp hàng được việc chấm điểm AI');
    } finally {
      setEvaluatingSuggestionId(null);
    }
  };

  // Returns false without approving when the option has audit warnings and no reason yet: the reason dialog opens instead.
  const handleApproveSuggestion = async (
    optionOrId: WorkspaceSuggestion | number,
    approveOptions: { warningReason?: string; advance?: boolean } = {}
  ): Promise<boolean> => {
    if (!detail || !selectedId || approvingSuggestionId !== null || detailMutationLocked) return false;

    const requestedOption =
      typeof optionOrId === 'number'
        ? suggestionsRef.current.find((suggestion) => suggestion.id === optionOrId) ?? null
        : optionOrId;
    const requestedId = typeof optionOrId === 'number' ? optionOrId : optionOrId.id;

    if (requestedOption && !approveOptions.warningReason) {
      const warnings = getApprovalWarnings(
        buildTranslationReviewAudit({
          sourceText: detail.sourceText ?? detail.englishText ?? '',
          targetText: requestedOption.suggestedText ?? '',
          glossaryEntries: reviewGlossaryEntries,
          dismissedLintCodes: dismissedLintCodesFor(detail, requestedOption.suggestedText ?? ''),
        })
      );
      if (warnings.length > 0) {
        setErrorMessage(null);
        setWarningReason('');
        setWarningApproval({ option: requestedOption, warnings, advance: approveOptions.advance === true });
        return false;
      }
    }

    setApprovingSuggestionId(requestedId);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      let suggestionId = requestedId;

      if (requestedOption && (requestedOption.kind === 'history' || requestedOption.id < 0)) {
        const materialized = await createSuggestion('human', requestedOption.suggestedText ?? '');
        const materializedOption = normalizeWorkspaceOption(materialized.suggestion);
        suggestionId = materializedOption.id;
        const rowStillOpen = selectedIdRef.current === selectedId;
        if (rowStillOpen) setSuggestions((current) => [
          materializedOption,
          ...current.filter((suggestion) => getWorkspaceOptionKey(suggestion) !== getWorkspaceOptionKey(materializedOption)),
        ]);
        if (rowStillOpen) setDetail((current) =>
          current
            ? {
                ...current,
                options: [
                  materializedOption,
                  ...(current.options ?? []).filter(
                    (option) => getWorkspaceOptionKey(option) !== getWorkspaceOptionKey(materializedOption)
                  ),
                ],
              }
            : current
        );
      }

      const data = await workspaceApi.approveSuggestion(suggestionId, approveOptions.warningReason);

      applyWorkspaceRowSnapshot(data.workspaceRow);
      setSuccessMessage('Đã duyệt gợi ý và lập chỉ mục vào bộ nhớ ngữ nghĩa.');
      return true;
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không duyệt được gợi ý');
      return false;
    } finally {
      setApprovingSuggestionId(null);
    }
  };

  const handleDeleteSuggestion = async (suggestionId: number) => {
    if (!detail || deletingSuggestionId !== null || detailMutationLocked) return;

    setConfirmDialog({
      action: 'delete-suggestion',
      suggestionId,
      title: 'Xóa gợi ý này?',
      description: 'Bản nháp/gợi ý đã chọn sẽ bị xóa vĩnh viễn.',
      confirmLabel: 'Xóa gợi ý',
      tone: 'danger',
    });
  };

  const handleRunSingleAiEvaluation = async () => {
    if (!detail || !selectedId || singleEvaluating || detailMutationLocked) return;

    const originalSelectedId = selectedId;
    markProcessing([originalSelectedId]);
    setSingleEvaluating(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const data = await workspaceApi.generateAiSuggestion(selectedId, {
        projectId: selectedProjectId,
        fileId: selectedFileId,
      });

      const queuedSuggestion = normalizeWorkspaceOption(data.suggestion);
      const translationId = data.translationId ?? queuedSuggestion.translationId;
      const queuePatch: Partial<WorkspaceListItem> = {
        aiProcessing: true,
        aiProcessingSuggestionId: queuedSuggestion.id,
        hasSuggestions: true,
        displayStatus: detail.displayStatus === 'approved' ? detail.displayStatus : 'ai_suggested',
        suggestionCount: Math.max(Number(detail.suggestionCount ?? 0), 1),
      };

      if (detail.translationId === null) {
        promoteSourceRowToTarget(originalSelectedId, translationId, queuePatch);
      } else {
        updateSelectedItem(originalSelectedId, queuePatch);
      }
      clearProcessing([originalSelectedId]);
      markProcessing([`target:${translationId}`]);

      const rowStillOpen = selectedIdRef.current === originalSelectedId;
      if (rowStillOpen) setSuggestions((current) => [
        queuedSuggestion,
        ...current.filter((suggestion) => suggestion.optionKey !== queuedSuggestion.optionKey),
      ]);
      if (rowStillOpen) setDetail((current) =>
        current
          ? {
              ...current,
              id: current.translationId === null ? `target:${translationId}` : current.id,
              translationId,
              aiProcessing: true,
              aiProcessingSuggestionId: queuedSuggestion.id,
              hasSuggestions: true,
              displayStatus: current.displayStatus === 'approved' ? current.displayStatus : 'ai_suggested',
              suggestionCount: Math.max(Number(current.suggestionCount ?? 0), 1),
              options: [
                queuedSuggestion,
                ...(current.options ?? []).filter((option) => option.optionKey !== queuedSuggestion.optionKey),
              ],
            }
          : current
      );
      trackTranslationIds([translationId]);
      resumeQueuePolling();

      setSuccessMessage(
        data.created
          ? `Đã bắt đầu tạo gợi ý AI cho ${detail.stringKey || detail.instanceId}.`
          : 'Gợi ý AI này đang được tạo hoặc đã có.'
      );
    } catch (error) {
      clearProcessing([originalSelectedId]);
      setErrorMessage(error instanceof Error ? error.message : 'Không tạo được gợi ý AI');
    } finally {
      setSingleEvaluating(false);
    }
  };

  // The rewrite arrives as a new option of the row; the row's own text and status do not change.
  const handleRefineSuggestion = async (suggestionId: number) => {
    if (!detail?.translationId || !selectedId || refiningSuggestionId !== null || detailMutationLocked) return;

    const { translationId } = detail;
    setRefiningSuggestionId(suggestionId);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const data = await workspaceApi.refineSuggestion(`target:${translationId}`, suggestionId);
      const queuedSuggestion = normalizeWorkspaceOption(data.suggestion);
      const queuePatch = { aiProcessing: true, aiProcessingSuggestionId: queuedSuggestion.id };
      const withQueued = (options: WorkspaceSuggestion[]) => [
        queuedSuggestion,
        ...options.filter((option) => option.optionKey !== queuedSuggestion.optionKey),
      ];

      updateSelectedItem(selectedId, queuePatch);
      markProcessing([`target:${translationId}`]);
      if (selectedIdRef.current === selectedId) {
        setSuggestions(withQueued);
        setDetail((current) => (current ? { ...current, ...queuePatch, options: withQueued(current.options ?? []) } : current));
      }
      trackTranslationIds([translationId]);
      resumeQueuePolling();
      setSuccessMessage('Đã xếp hàng viết lại phương án theo lỗi AI nêu. Kết quả sẽ là một phương án mới.');
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không viết lại được phương án theo lỗi AI nêu');
    } finally {
      setRefiningSuggestionId(null);
    }
  };

  const handleApplyTranslationMemory = async (text: string, sourceLabel: string) => {
    if (!detail || detailMutationLocked) return;

    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const result = await createSuggestion('tm', text);
      refreshSuggestions();
      setSuccessMessage(
        result.created
          ? `Đã thêm gợi ý từ bộ nhớ dịch (${sourceLabel}).`
          : `Gợi ý từ bộ nhớ dịch (${sourceLabel}) đã có.`
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không thêm được gợi ý từ bộ nhớ dịch');
    }
  };

  // One click: add the memory text as a TM suggestion, then approve it through the normal approve flow.
  const handleApproveExactMemoryMatch = async (text: string, sourceLabel: string, matchKey: string) => {
    if (!detail || detailMutationLocked || approvingSuggestionId !== null || approvingExactMatchRef.current) return;
    if (!selectedId || suggestionsLoadedFor !== selectedId) {
      setErrorMessage('Phương án tiếng Việt của dòng này vẫn đang tải. Hãy thử lại khi chúng hiện ra.');
      return;
    }

    // Evaluation blockers live on the loaded options (deduplicated by text), so match by text before creating.
    const blockedMessage =
      'Bản dịch này đã có lỗi chặn khi chấm điểm hoặc không kiểm tra được. Hãy soát lại trong Phương án tiếng Việt trước khi duyệt.';
    const sameText = (suggestion: WorkspaceSuggestion) =>
      getWorkspaceOptionTextKey(suggestion.suggestedText ?? suggestion.text ?? '') === getWorkspaceOptionTextKey(text);
    if (suggestionsRef.current.some((suggestion) => sameText(suggestion) && hasBlockingEvaluationRisk(suggestion))) {
      setErrorMessage(blockedMessage);
      return;
    }

    approvingExactMatchRef.current = true;
    setApprovingExactMatchKey(matchKey);
    // 0 matches no option: it disables every other approve control (and the Enter shortcut) during creation.
    setApprovingSuggestionId(0);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const result = await createSuggestion('tm', text);
      const option = normalizeWorkspaceOption(result.suggestion);
      if (hasBlockingEvaluationRisk(option)) {
        refreshSuggestions();
        setErrorMessage(blockedMessage);
        return;
      }

      if (await handleApproveSuggestion(option)) {
        setSuccessMessage(`Đã duyệt kết quả khớp chính xác từ bộ nhớ dịch (${sourceLabel}).`);
      } else {
        refreshSuggestions();
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không duyệt được kết quả khớp từ bộ nhớ dịch');
    } finally {
      approvingExactMatchRef.current = false;
      setApprovingExactMatchKey(null);
      setApprovingSuggestionId(null);
    }
  };

  return {
    singleEvaluating,
    approvingSuggestionId,
    approvingExactMatchKey,
    deletingSuggestionId,
    setDeletingSuggestionId,
    evaluatingSuggestionId,
    clearingEvaluationKey,
    refiningSuggestionId,
    warningApproval,
    setWarningApproval,
    warningReason,
    setWarningReason,
    handleSaveSuggestion,
    handleEvaluateSingleSuggestion,
    handleClearEvaluationScores,
    handleEvaluateActiveOptions,
    handleApproveSuggestion,
    handleDeleteSuggestion,
    handleRunSingleAiEvaluation,
    handleRefineSuggestion,
    handleApplyTranslationMemory,
    handleApproveExactMemoryMatch,
  };
}
