import { formatAge, formatMetricPercent, getMetricNumber } from './metrics';
import type { PreflightChecklistItem, RagHealthReport } from './types';

export function summarizeScoreFreshness(preflight: RagHealthReport | null) {
  const scoreFreshness = preflight?.scoreFreshness ?? null;
  const staleScoreCount = scoreFreshness?.staleCandidateScores ?? 0;
  const scoredCandidateCount = scoreFreshness?.candidateScores ?? 0;
  const scoreFreshnessDetail = staleScoreCount > 0
    ? `${staleScoreCount.toLocaleString('vi-VN')} phương án đã chấm cần chấm lại`
    : `${scoredCandidateCount.toLocaleString('vi-VN')} phương án đã chấm còn mới`;
  const scoreFreshnessDescription = staleScoreCount > 0
    ? 'Điểm được tạo bằng prompt chấm điểm, phiên bản hoặc mô hình cũ hơn. Việc này không ảnh hưởng vector từ điển/RAG, nhưng hãy chấm điểm lại phương án trước khi tin vào phương án đề xuất hoặc tự động duyệt.'
    : 'Điểm khớp với prompt chấm điểm, phiên bản bộ chấm và mô hình chat hiện tại.';

  return {
    scoreFreshness,
    staleScoreCount,
    scoreFreshnessDetail,
    scoreFreshnessDescription,
  };
}

export function summarizeRagQuality(preflight: RagHealthReport | null) {
  const ragQuality = preflight?.ragQuality ?? null;
  const ragQualityEvalActionText = ragQuality
    ? ragQuality.evaluationCases.total > 0
      ? 'Chạy các chỉ số chất lượng bằng chứng có giới hạn và lưu lượt chấm/trace mới nhất cho Tình trạng RAG.'
      : 'Hãy duyệt bản dịch và bổ sung bộ nhớ đã duyệt, rồi chạy chấm điểm chất lượng.'
    : 'Chạy Kiểm tra trước để tải trạng thái chất lượng RAG.';
  const memoryTrustState = preflight?.memoryTrustState ?? 'bootstrap';
  const memoryTrustReasons = preflight?.memoryTrustReasons ?? [];
  const recommendedNextActions = preflight?.recommendedNextActions ?? [];
  const latestRagMetrics = ragQuality?.latestMetrics?.metrics ?? null;
  const recallAtSelected = latestRagMetrics ? getMetricNumber(latestRagMetrics, 'recallAtSelected') : null;
  const approvedEvidenceCoverage = latestRagMetrics ? getMetricNumber(latestRagMetrics, 'approvedEvidenceCoverage') : null;
  const warningRate = latestRagMetrics ? getMetricNumber(latestRagMetrics, 'warningRate') : null;
  const qualityWarningRate = latestRagMetrics
    ? getMetricNumber(latestRagMetrics, 'qualityWarningRate') ?? warningRate
    : null;
  const operationalWarningRate = latestRagMetrics
    ? getMetricNumber(latestRagMetrics, 'operationalWarningRate') ?? getMetricNumber(latestRagMetrics, 'rerankFallbackRate')
    : null;
  const rerankFallbackRate = latestRagMetrics ? getMetricNumber(latestRagMetrics, 'rerankFallbackRate') : null;

  return {
    ragQuality,
    ragQualityEvalActionText,
    memoryTrustState,
    memoryTrustReasons,
    recommendedNextActions,
    recallAtSelected,
    approvedEvidenceCoverage,
    qualityWarningRate,
    operationalWarningRate,
    rerankFallbackRate,
  };
}

export function buildPreflightItems(preflight: RagHealthReport | null): PreflightChecklistItem[] {
  const { staleScoreCount, scoreFreshnessDetail, scoreFreshnessDescription } = summarizeScoreFreshness(preflight);
  const {
    ragQuality,
    memoryTrustState,
    memoryTrustReasons,
    qualityWarningRate,
    operationalWarningRate,
    rerankFallbackRate,
  } = summarizeRagQuality(preflight);
  const ollamaBusyWarning = preflight?.warnings?.find((warning) =>
    warning.startsWith('Ollama busy due to AI Tasks')
  );
  const preflightItems: PreflightChecklistItem[] = preflight
    ? [
        {
          label: 'Embedding Ollama',
          ok: preflight.ollama.ok,
          detail: preflight.ollama.ok
            ? `${preflight.ollama.embeddingModel} sẵn sàng${
                preflight.ollama.observedEmbeddingDimensions
                  ? ` (${preflight.ollama.observedEmbeddingDimensions.toLocaleString('vi-VN')}d)`
                  : ''
              }${preflight.ollama.embeddingSmokeTest === false ? (ollamaBusyWarning ? ', bỏ qua kiểm tra nhanh vì Tác vụ AI đang bận' : ', kiểm tra nhanh thất bại') : ''}`
            : preflight.ollama.error ?? 'Mô hình embedding chưa sẵn sàng',
          description: preflight.ollama.expectedEmbeddingDimensions
            ? `Số chiều vector mong đợi: ${preflight.ollama.expectedEmbeddingDimensions.toLocaleString('vi-VN')}.`
            : undefined,
        },
        {
          label: 'Worker từ điển Docker',
          ok: preflight.dictionaryWorker.ok,
          detail: preflight.dictionaryWorker.ok
            ? `Tín hiệu gần nhất: ${formatAge(preflight.dictionaryWorker.ageMs)}`
            : preflight.dictionaryWorker.error ?? 'Không có tín hiệu từ worker',
        },
        {
          label: 'Hàng đợi từ điển rảnh',
          ok:
            Math.max(
              0,
              preflight.dictionaryQueue.queueHealth.active -
                (preflight.dictionaryIndexRuns?.resetAvailability?.staleActiveJobs ?? 0)
            ) +
              preflight.dictionaryQueue.queueHealth.waiting +
              (preflight.dictionaryQueue.queueHealth.delayed ?? 0) ===
            0,
          detail:
            `${Math.max(
              0,
              preflight.dictionaryQueue.queueHealth.active -
                (preflight.dictionaryIndexRuns?.resetAvailability?.staleActiveJobs ?? 0)
            )} đang chạy gây chặn, ` +
            `${(preflight.dictionaryQueue.queueHealth.waiting + (preflight.dictionaryQueue.queueHealth.delayed ?? 0)).toLocaleString('vi-VN')} đang chờ` +
            `${preflight.dictionaryIndexRuns?.resetAvailability?.staleActiveJobs ? `, ${preflight.dictionaryIndexRuns.resetAvailability.staleActiveJobs.toLocaleString('vi-VN')} bản ghi dừng đã cũ` : ''}`,
          description: preflight.dictionaryIndexRuns?.resetAvailability?.staleActiveJobs
            ? 'Các dòng BullMQ đang chạy đã được yêu cầu dừng mà không có lượt chạy lưu bền hiện tại sẽ bị bỏ qua khi Tiếp tục/Lập chỉ mục lại.'
            : undefined,
        },
        {
          label: 'Bảng thuật ngữ',
          ok: preflight.glossary.totalEntries > 0,
          detail:
            `${preflight.glossary.totalEntries.toLocaleString('vi-VN')} thuật ngữ, ${preflight.glossary.lockedEntries.toLocaleString('vi-VN')} bị khóa` +
            `${preflight.glossary.excludedEntries ? `, ${preflight.glossary.excludedEntries.toLocaleString('vi-VN')} bị loại trừ` : ''}`,
          description: preflight.glossary.recentExcludedTerms?.length
            ? `Thuật ngữ bị loại trừ vẫn được lưu lại nhưng không bao giờ được áp dụng. Mới loại trừ gần đây: ${preflight.glossary.recentExcludedTerms.join(', ')}.`
            : undefined,
        },
        {
          label: 'Bộ nhớ đã duyệt',
          ok: preflight.semanticMemory.semanticMemoryRows > 0 || preflight.semanticMemory.approvedTranslations === 0,
          detail: `${preflight.semanticMemory.semanticMemoryRows.toLocaleString('vi-VN')} dòng bộ nhớ, ${preflight.semanticMemory.approvedTranslations.toLocaleString('vi-VN')} chuỗi đã duyệt`,
        },
        {
          label: 'Độ tin cậy bộ nhớ',
          ok: memoryTrustState === 'trusted',
          detail:
            memoryTrustState === 'trusted'
              ? 'Cổng RAG tin cậy đang bật'
              : 'Chế độ khởi động: tự động duyệt theo điểm đang được kiểm tra, cổng bằng chứng nghiêm ngặt chưa bật',
          description:
            memoryTrustState === 'trusted'
              ? 'Tự động duyệt cần bằng chứng mạnh từ bộ nhớ đã duyệt.'
              : memoryTrustReasons[0] ?? 'Chất lượng bằng chứng, độ phủ bộ nhớ đã duyệt hoặc chỉ số chất lượng đã lưu vẫn cần xem lại.',
        },
        {
          label: 'Độ mới của điểm',
          ok: staleScoreCount === 0,
          detail: scoreFreshnessDetail,
          description: scoreFreshnessDescription,
        },
        {
          label: 'Chất lượng RAG',
          ok: (ragQuality?.evaluationCases.total ?? 0) > 0,
          detail: ragQuality
            ? ragQuality.latestMetrics
              ? `${ragQuality.retrievalVersion} | ${ragQuality.traces.total.toLocaleString('vi-VN')} trace | ${ragQuality.evaluationCases.total.toLocaleString('vi-VN')} trường hợp chấm | lượt chạy mới nhất #${ragQuality.latestMetrics.runId}`
              : `${ragQuality.retrievalVersion} | ${ragQuality.traces.total.toLocaleString('vi-VN')} trace | ${ragQuality.evaluationCases.total.toLocaleString('vi-VN')} trường hợp chấm | chưa có lượt chấm được lưu`
            : 'Không có số liệu chất lượng RAG',
          description: ragQuality
            ? ragQuality.latestMetrics
              ? `Đã lưu chỉ số lúc ${new Date(ragQuality.latestMetrics.createdAt).toLocaleString('vi-VN')}. Cảnh báo chất lượng ${formatMetricPercent(qualityWarningRate)}, cảnh báo vận hành ${formatMetricPercent(operationalWarningRate)}, rerank dự phòng ${formatMetricPercent(rerankFallbackRate)}.`
              : `Chưa có trường hợp/lượt chấm, cần xử lý. Rerank: ${ragQuality.rerank.strategy}, giới hạn thời gian ${ragQuality.rerank.timeoutMs.toLocaleString('vi-VN')}ms.`
            : undefined,
        },
      ]
    : [];

  return preflightItems;
}
