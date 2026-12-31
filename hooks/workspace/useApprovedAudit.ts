import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import {
  APPROVED_WARNING_EVALUATION_CHUNK_SIZE,
  APPROVED_WARNING_EVALUATION_ROW_TIMEOUT_MS,
} from '@/app/workspace/_lib/constants';
import * as workspaceApi from '@/app/workspace/_lib/workspace-api';
import type { ApprovedQualityAuditResponse } from '@/contracts/workspace';
import type { useWorkspaceBulkActions } from '@/hooks/workspace/useWorkspaceBulkActions';
import type { QueueStatusItem } from '@/hooks/workspace/useWorkspaceQueueState';
import type { WorkspaceFilter } from '@/hooks/workspace/useWorkspaceScope';
import { formatNumber } from '@/lib/format-number';

/** The audit of approved rows with warnings: loading it, scoring those rows again and following that work. */
export function useApprovedAudit({
  statusFilter,
  queueItemsByTranslationId,
  trackTranslationIds,
  queueEvaluationJobs,
  setErrorMessage,
  setSuccessMessage,
}: {
  statusFilter: WorkspaceFilter;
  queueItemsByTranslationId: Map<number, QueueStatusItem>;
  trackTranslationIds: (ids: number[]) => void;
  queueEvaluationJobs: ReturnType<typeof useWorkspaceBulkActions>['queueEvaluationJobs'];
  setErrorMessage: Dispatch<SetStateAction<string | null>>;
  setSuccessMessage: Dispatch<SetStateAction<string | null>>;
}) {
  const [approvedAuditLoading, setApprovedAuditLoading] = useState(false);
  const [approvedAuditEvaluating, setApprovedAuditEvaluating] = useState(false);
  const [approvedAudit, setApprovedAudit] = useState<ApprovedQualityAuditResponse['data'] | null>(null);
  const [approvedAuditError, setApprovedAuditError] = useState<string | null>(null);
  const [approvedAuditReason, setApprovedAuditReason] = useState<string | null>(null);
  const [approvedQualityActionsOpen, setApprovedQualityActionsOpen] = useState(false);

  const approvedWarningIds = useMemo(
    () =>
      approvedAudit?.findings
        .filter((finding) => finding.severity === 'warning')
        .map((finding) => finding.translationId) ?? [],
    [approvedAudit]
  );
  const approvedWarningQueueProgress = useMemo(() => {
    const progress = {
      total: approvedWarningIds.length,
      completed: 0,
      running: 0,
      queued: 0,
      failed: 0,
      known: 0,
    };

    for (const translationId of approvedWarningIds) {
      const item = queueItemsByTranslationId.get(translationId);
      if (!item || item.taskKind !== 'evaluation') continue;
      progress.known += 1;
      if (item.state === 'completed') progress.completed += 1;
      if (item.state === 'generating') progress.running += 1;
      if (item.state === 'queued') progress.queued += 1;
      if (item.state === 'failed') progress.failed += 1;
    }

    return progress;
  }, [approvedWarningIds, queueItemsByTranslationId]);
  const approvedWarningProgressText =
    approvedWarningQueueProgress.total > 0 && approvedWarningQueueProgress.known > 0
      ? `Chấm lại: ${approvedWarningQueueProgress.completed}/${approvedWarningQueueProgress.total} xong${
          approvedWarningQueueProgress.running > 0 ? `, ${approvedWarningQueueProgress.running} đang chạy` : ''
        }${approvedWarningQueueProgress.queued > 0 ? `, ${approvedWarningQueueProgress.queued} đang chờ` : ''}${
          approvedWarningQueueProgress.failed > 0 ? `, ${approvedWarningQueueProgress.failed} thất bại` : ''
        }`
      : approvedAudit?.warningCount
        ? 'Chấm lại: chưa xếp hàng'
        : 'Chấm lại: không có việc';
  useEffect(() => {
    if (statusFilter !== 'approved' || approvedWarningIds.length === 0) return;
    trackTranslationIds(approvedWarningIds);
  }, [approvedWarningIds, statusFilter, trackTranslationIds]);

  const loadApprovedQualityAudit = async () => {
    setApprovedAuditLoading(true);
    setApprovedAuditError(null);
    try {
      setApprovedAudit(await workspaceApi.fetchApprovedQualityAudit());
    } catch (error) {
      setApprovedAuditError(error instanceof Error ? error.message : 'Không tải được kết quả kiểm tra chất lượng dòng đã duyệt');
    } finally {
      setApprovedAuditLoading(false);
    }
  };

  const handleEvaluateApprovedWarnings = async () => {
    if (!approvedAudit || approvedAuditEvaluating) return;
    // Only the rows whose warning a new score can clear: the others would be queued again after every scan.
    const warningIds = approvedAudit.findings
      .filter((finding) => finding.severity === 'warning'
        && finding.reasons.some((reason) => reason === 'missing_candidate_score' || reason === 'stale_candidate_score'))
      .map((finding) => finding.translationId);

    if (warningIds.length === 0) {
      setSuccessMessage('Không có dòng đã duyệt nào có cảnh báo cần chấm điểm.');
      return;
    }

    setApprovedAuditEvaluating(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const result = await queueEvaluationJobs(warningIds, {
        autoApprove: false,
        forceApprove: false,
        evaluationMode: 'quality',
        chunkSize: APPROVED_WARNING_EVALUATION_CHUNK_SIZE,
        rowTimeoutMs: APPROVED_WARNING_EVALUATION_ROW_TIMEOUT_MS,
        runCircuitKey: `approved-warning-review-${Date.now()}`,
      });
      setSuccessMessage(
        result.queuedCount > 0
          ? `Đã xếp hàng chấm điểm chất lượng (chỉ chấm, không duyệt) cho ${formatNumber(result.queuedCount)} dòng đã duyệt có cảnh báo, mỗi dòng một tác vụ. Hãy soát điểm trước khi duyệt lại.`
          : 'Không có dòng đã duyệt có cảnh báo nào được xếp hàng chấm điểm.'
      );
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Không xếp hàng được việc chấm điểm các dòng đã duyệt có cảnh báo');
    } finally {
      setApprovedAuditEvaluating(false);
    }
  };

  return {
    approvedAudit,
    approvedAuditLoading,
    approvedAuditEvaluating,
    approvedAuditError,
    approvedAuditReason,
    setApprovedAuditReason,
    approvedQualityActionsOpen,
    setApprovedQualityActionsOpen,
    approvedWarningProgressText,
    loadApprovedQualityAudit,
    handleEvaluateApprovedWarnings,
  };
}
