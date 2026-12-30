import { useState } from 'react';
import {
  GLOSSARY_IMPACT_BATCH_SIZE,
  getGlossaryImpactQueueStorageKey,
  getGlossaryImpactBatchStorageKey,
  getGlossaryImpactTranslateStorageKey,
  collectGlossaryImpactBatchRows,
  isGlossaryImpactTranslateCandidate,
  getGlossaryImpactFilterLabel,
} from './glossary-impact';
import type { GlossaryImpactAuditResult, GlossaryImpactFilter, SetPromptsPageMessage } from './types';

export function useGlossaryImpact(setMessage: SetPromptsPageMessage) {
  const [glossaryImpactAudit, setGlossaryImpactAudit] = useState<GlossaryImpactAuditResult | null>(null);
  const [loadingGlossaryImpact, setLoadingGlossaryImpact] = useState(false);
  const [selectedGlossaryImpactRows, setSelectedGlossaryImpactRows] = useState<number[]>([]);
  const [glossaryImpactFilter, setGlossaryImpactFilter] = useState<GlossaryImpactFilter>('all');
  const [deepEvaluatingGlossaryRows, setDeepEvaluatingGlossaryRows] = useState(false);
  const [translatingGlossaryRows, setTranslatingGlossaryRows] = useState(false);

  const loadGlossaryImpactAudit = async () => {
    setLoadingGlossaryImpact(true);
    try {
      const response = await fetch('/api/glossary/impact-audit?sampleLimit=20&includeEvidence=true');
      const data = await response.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Không tải được báo cáo ảnh hưởng của bảng thuật ngữ.' });
        return;
      }
      setGlossaryImpactAudit(data.data);
      setSelectedGlossaryImpactRows([]);
      const approvedRows = Number(data.data?.totals?.approvedReview ?? 0);
      const needsReviewRows = Number(data.data?.totals?.needsReview ?? 0);
      setMessage({
        type: 'success',
        text: `Đã tải báo cáo ảnh hưởng của bảng thuật ngữ: ${approvedRows.toLocaleString('vi-VN')} dòng đã duyệt, ${needsReviewRows.toLocaleString('vi-VN')} dòng chưa duyệt cần soát.`,
      });
    } catch {
      setMessage({ type: 'error', text: 'Không tải được báo cáo ảnh hưởng của bảng thuật ngữ.' });
    } finally {
      setLoadingGlossaryImpact(false);
    }
  };

  const toggleGlossaryImpactRow = (translationId: number) => {
    setSelectedGlossaryImpactRows((current) =>
      current.includes(translationId)
        ? current.filter((id) => id !== translationId)
        : [...current, translationId]
    );
  };

  const selectGlossaryImpactRows = (translationIds: number[]) => {
    setSelectedGlossaryImpactRows([...new Set(translationIds)].slice(0, 50));
  };

  const openNextGlossaryImpactIssue = () => {
    if (filteredGlossaryImpactRows.length === 0) {
      setMessage({ type: 'error', text: 'Không có vấn đề thuật ngữ nào hiển thị với bộ lọc hiện tại.' });
      return;
    }

    const storageKey = getGlossaryImpactQueueStorageKey(glossaryImpactFilter);
    const rawIndex = window.sessionStorage.getItem(storageKey);
    const previousIndex = rawIndex === null ? -1 : Number(rawIndex);
    const nextIndex = Number.isFinite(previousIndex)
      ? (Math.floor(previousIndex) + 1) % filteredGlossaryImpactRows.length
      : 0;
    const nextRow = filteredGlossaryImpactRows[nextIndex] ?? filteredGlossaryImpactRows[0];
    window.sessionStorage.setItem(storageKey, String(nextIndex));
    window.location.assign(nextRow.workspaceHref);
  };

  const copyVisibleGlossaryImpactRowIds = async () => {
    if (filteredGlossaryImpactRows.length === 0) {
      setMessage({ type: 'error', text: 'Không có ID dòng thuật ngữ nào hiển thị để sao chép với bộ lọc hiện tại.' });
      return;
    }

    const rowIds = filteredGlossaryImpactRows.map((row) => row.id).join(',');
    try {
      await navigator.clipboard.writeText(rowIds);
      setMessage({
        type: 'success',
        text: `Đã sao chép ${filteredGlossaryImpactRows.length.toLocaleString('vi-VN')} ID dòng thuật ngữ đang hiển thị cho bộ lọc ${glossaryImpactFilter.replace(/_/g, ' ')}.`,
      });
    } catch {
      setMessage({ type: 'error', text: 'Không sao chép được ID dòng thuật ngữ đang hiển thị.' });
    }
  };

  const queueGlossaryImpactDeepEvaluate = async (translationIds: number[], label: string) => {
    const uniqueTranslationIds = [...new Set(translationIds)].slice(0, 50);
    if (uniqueTranslationIds.length === 0) {
      setMessage({ type: 'error', text: 'Chọn ít nhất một dòng thuật ngữ trước khi chấm điểm sâu.' });
      return false;
    }

    setDeepEvaluatingGlossaryRows(true);
    try {
      const response = await fetch('/api/workspace/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          translationIds: uniqueTranslationIds,
          autoApprove: false,
          forceApprove: false,
          evaluationMode: 'deep',
          chunkSize: 1,
          rowTimeoutMs: 600000,
        }),
      });
      const data = await response.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Không xếp hàng được chấm điểm sâu.' });
        return false;
      }
      setMessage({
        type: 'success',
        text: `Đã xếp hàng chấm điểm sâu cho ${uniqueTranslationIds.length.toLocaleString('vi-VN')} dòng (${label}). Tác vụ chỉ chấm điểm, không duyệt dòng nào.`,
      });
      return true;
    } catch {
      setMessage({ type: 'error', text: 'Không xếp hàng được chấm điểm sâu.' });
      return false;
    } finally {
      setDeepEvaluatingGlossaryRows(false);
    }
  };

  const deepEvaluateSelectedGlossaryRows = async () => {
    const queued = await queueGlossaryImpactDeepEvaluate(selectedGlossaryImpactRows, 'thuật ngữ đã chọn');
    if (queued) {
      setSelectedGlossaryImpactRows([]);
    }
  };

  const deepEvaluateNextGlossaryImpactBatch = async () => {
    if (filteredGlossaryImpactRows.length === 0) {
      setMessage({ type: 'error', text: 'Không có vấn đề thuật ngữ nào hiển thị với bộ lọc hiện tại.' });
      return;
    }

    const storageKey = getGlossaryImpactBatchStorageKey(glossaryImpactFilter);
    const rawIndex = window.sessionStorage.getItem(storageKey);
    const previousIndex = rawIndex === null ? -1 : Number(rawIndex);
    const startIndex = Number.isFinite(previousIndex)
      ? (Math.floor(previousIndex) + 1) % filteredGlossaryImpactRows.length
      : 0;
    const batchRows = collectGlossaryImpactBatchRows(
      filteredGlossaryImpactRows,
      startIndex,
      GLOSSARY_IMPACT_BATCH_SIZE
    );
    const queued = await queueGlossaryImpactDeepEvaluate(
      batchRows.map((row) => row.id),
      `lô xử lý ${getGlossaryImpactFilterLabel(glossaryImpactFilter).toLowerCase()}`
    );
    if (queued) {
      const lastBatchRow = batchRows.at(-1);
      const lastIndex = lastBatchRow
        ? filteredGlossaryImpactRows.findIndex((row) => row.id === lastBatchRow.id)
        : startIndex;
      window.sessionStorage.setItem(storageKey, String(Math.max(0, lastIndex)));
    }
  };

  const queueGlossaryImpactAiTranslate = async (translationIds: number[], label: string) => {
    const uniqueTranslationIds = [...new Set(translationIds)].slice(0, 50);
    if (uniqueTranslationIds.length === 0) {
      setMessage({ type: 'error', text: 'Không có dòng thuật ngữ nào đang hiển thị cần dịch bằng AI trước khi soát.' });
      return false;
    }

    setTranslatingGlossaryRows(true);
    try {
      const response = await fetch('/api/workspace/batch-translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ translationIds: uniqueTranslationIds }),
      });
      const data = await response.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Không xếp hàng được dịch bằng AI.' });
        return false;
      }
      const acceptedCount = Number(data.data?.acceptedCount ?? uniqueTranslationIds.length);
      const skippedCount = Number(data.data?.skippedCount ?? 0);
      setMessage({
        type: 'success',
        text: `Đã xếp hàng dịch bằng AI cho ${acceptedCount.toLocaleString('vi-VN')} dòng (${label}); ${skippedCount.toLocaleString('vi-VN')} dòng đã có trong hàng đợi hoặc bị bỏ qua. Hãy chấm điểm sâu sau khi có gợi ý.`,
      });
      return true;
    } catch {
      setMessage({ type: 'error', text: 'Không xếp hàng được dịch bằng AI.' });
      return false;
    } finally {
      setTranslatingGlossaryRows(false);
    }
  };

  const translateNextGlossaryImpactBatch = async () => {
    const translateRows = filteredGlossaryImpactRows.filter(isGlossaryImpactTranslateCandidate);
    if (translateRows.length === 0) {
      setMessage({
        type: 'error',
        text: 'Không có dòng thuật ngữ nào đang hiển thị cần dịch bằng AI. Dùng chấm điểm sâu cho các dòng đã có phương án.',
      });
      return;
    }

    const storageKey = getGlossaryImpactTranslateStorageKey(glossaryImpactFilter);
    const rawIndex = window.sessionStorage.getItem(storageKey);
    const previousIndex = rawIndex === null ? -1 : Number(rawIndex);
    const startIndex = Number.isFinite(previousIndex)
      ? (Math.floor(previousIndex) + 1) % translateRows.length
      : 0;
    const batchRows = collectGlossaryImpactBatchRows(translateRows, startIndex, GLOSSARY_IMPACT_BATCH_SIZE);
    const queued = await queueGlossaryImpactAiTranslate(
      batchRows.map((row) => row.id),
      `${getGlossaryImpactFilterLabel(glossaryImpactFilter).toLowerCase()}`
    );
    if (queued) {
      const lastBatchRow = batchRows.at(-1);
      const lastIndex = lastBatchRow
        ? translateRows.findIndex((row) => row.id === lastBatchRow.id)
        : startIndex;
      window.sessionStorage.setItem(storageKey, String(Math.max(0, lastIndex)));
    }
  };

  const glossaryImpactRows = glossaryImpactAudit?.terms.flatMap((term) =>
    term.samples.map((sample) => ({ ...sample, englishTerm: term.englishTerm, canonicalVietnamese: term.canonicalVietnamese }))
  ) ?? [];
  const filteredGlossaryImpactRows = glossaryImpactRows.filter((row) => {
    const evidence = row.evaluationEvidence;
    if (glossaryImpactFilter === 'approved_issues') return row.severity === 'approved_review';
    if (glossaryImpactFilter === 'needs_canonical') return row.severity !== 'ok';
    if (glossaryImpactFilter === 'not_scored') return evidence?.scoreState === 'not_scored' || evidence?.scoreState === 'missing';
    if (glossaryImpactFilter === 'operational_timeout') {
      return Boolean(evidence?.timedOutSources.length || evidence?.skippedOptionalSources.length);
    }
    return true;
  });
  const glossaryImpactFilterCounts: Record<GlossaryImpactFilter, number> = {
    all: glossaryImpactRows.length,
    approved_issues: glossaryImpactRows.filter((row) => row.severity === 'approved_review').length,
    needs_canonical: glossaryImpactRows.filter((row) => row.severity !== 'ok').length,
    not_scored: glossaryImpactRows.filter((row) => row.evaluationEvidence?.scoreState === 'not_scored' || row.evaluationEvidence?.scoreState === 'missing').length,
    operational_timeout: glossaryImpactRows.filter((row) =>
      Boolean(row.evaluationEvidence?.timedOutSources.length || row.evaluationEvidence?.skippedOptionalSources.length)
    ).length,
  };
  const approvedGlossaryImpactRowIds = glossaryImpactRows
    .filter((row) => row.severity === 'approved_review')
    .map((row) => row.id);
  const sampleGlossaryImpactRowIds = glossaryImpactAudit?.terms.flatMap((term) =>
    term.samples.slice(0, 5).map((sample) => sample.id)
  ) ?? [];
  const selectedGlossaryImpactCount = selectedGlossaryImpactRows.length;
  const visibleGlossaryTranslateRows = filteredGlossaryImpactRows.filter(isGlossaryImpactTranslateCandidate);
  const visibleGlossaryTranslateCount = visibleGlossaryTranslateRows.length;

  return {
    loadingGlossaryImpact,
    loadGlossaryImpactAudit,
    glossaryImpactAudit,
    selectedGlossaryImpactRows,
    selectedGlossaryImpactCount,
    glossaryImpactFilter,
    setGlossaryImpactFilter,
    glossaryImpactFilterCounts,
    filteredGlossaryImpactRows,
    approvedGlossaryImpactRowIds,
    sampleGlossaryImpactRowIds,
    visibleGlossaryTranslateCount,
    deepEvaluatingGlossaryRows,
    translatingGlossaryRows,
    toggleGlossaryImpactRow,
    selectGlossaryImpactRows,
    openNextGlossaryImpactIssue,
    copyVisibleGlossaryImpactRowIds,
    deepEvaluateSelectedGlossaryRows,
    deepEvaluateNextGlossaryImpactBatch,
    translateNextGlossaryImpactBatch,
  };
}
