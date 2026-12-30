import { useState } from 'react';
import { Loader2, Play } from 'lucide-react';
import { formatMetricPercent } from '@/app/prompts/_lib/metrics';
import { summarizeRagQuality } from '@/app/prompts/_lib/rag-health';
import type { LoadRagHealth, RagHealthReport, SetPromptsPageMessage } from '@/app/prompts/_lib/types';
import { actionButtonClass } from '@/components/prompts/tone-classes';
import { cn } from '@/lib/utils';

export function RagQualityPanel({
  preflight,
  qualityEvalDisabledReason,
  loadRagHealth,
  setMessage,
}: {
  preflight: RagHealthReport | null;
  qualityEvalDisabledReason: string | null;
  loadRagHealth: LoadRagHealth;
  setMessage: SetPromptsPageMessage;
}) {
  const [runningQualityEval, setRunningQualityEval] = useState(false);
  const {
    ragQuality,
    ragQualityEvalActionText,
    memoryTrustState,
    memoryTrustReasons,
    recommendedNextActions,
    recallAtSelected,
    approvedEvidenceCoverage,
    qualityWarningRate,
    operationalWarningRate,
  } = summarizeRagQuality(preflight);

  const runRagQualityEval = async () => {
    setRunningQualityEval(true);
    try {
      const response = await fetch('/api/ai/rag-quality', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ limit: 50, persist: true }),
      });
      const data = await response.json();
      if (!data.success) {
        setMessage({ type: 'error', text: data.error?.message ?? 'Không chạy được chấm điểm chất lượng RAG.' });
        return;
      }

      const evaluatedCases = Number(data.data?.evaluatedCases ?? 0);
      const seededCases = Number(data.data?.seededCases ?? 0);
      const latestRunId = data.data?.latestRun?.id;
      setMessage({
        type: evaluatedCases > 0 ? 'success' : 'error',
        text: evaluatedCases > 0
          ? `Đã chấm điểm chất lượng RAG xong: ${evaluatedCases.toLocaleString('vi-VN')} trường hợp, ${seededCases.toLocaleString('vi-VN')} trường hợp khởi tạo${latestRunId ? `, lượt chạy #${latestRunId}` : ''}.`
          : 'Đã chấm điểm chất lượng RAG xong nhưng không có trường hợp nào để chấm. Hãy duyệt bản dịch và bổ sung bộ nhớ đã duyệt, rồi chạy lại chấm điểm chất lượng.',
      });
      void loadRagHealth({ silent: true });
    } catch {
      setMessage({ type: 'error', text: 'Không chạy được chấm điểm chất lượng RAG.' });
    } finally {
      setRunningQualityEval(false);
    }
  };

  return (
    <div className="mt-5 rounded-2xl border border-blue-500/20 bg-blue-500/5 p-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="text-[11px] font-black uppercase tracking-[0.18em] text-blue-700">Chất lượng RAG</div>
          <div className="mt-1 text-sm font-bold text-foreground">
            Chỉ số chấm điểm tách riêng khỏi Kiểm tra trước
          </div>
          <p className="mt-2 max-w-3xl text-xs font-semibold leading-5 text-muted-foreground">
            {ragQualityEvalActionText}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void runRagQualityEval()}
          disabled={runningQualityEval || Boolean(qualityEvalDisabledReason)}
          aria-label="Chạy chấm điểm chất lượng RAG"
          title={qualityEvalDisabledReason ?? 'Gọi POST /api/ai/rag-quality với giới hạn 50 và lưu lượt chấm cùng các trace.'}
          className={actionButtonClass('blue')}
        >
          {runningQualityEval ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
          {runningQualityEval ? 'Đang chấm điểm…' : 'Chấm điểm chất lượng'}
        </button>
      </div>
      {qualityEvalDisabledReason ? (
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-900">
          {qualityEvalDisabledReason}
        </div>
      ) : null}
      {preflight ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 2xl:grid-cols-4">
          <div className="rounded-xl border border-border bg-background/80 px-4 py-3">
            <div className="text-[10px] font-black uppercase tracking-[0.16em] text-muted-foreground">Độ tin cậy bộ nhớ</div>
            <div
              className={cn(
                'mt-1 text-sm font-black uppercase tracking-[0.12em]',
                memoryTrustState === 'trusted' ? 'text-emerald-700' : 'text-amber-700'
              )}
            >
              {memoryTrustState}
            </div>
          </div>
          <div className="rounded-xl border border-border bg-background/80 px-4 py-3">
            <div className="text-[10px] font-black uppercase tracking-[0.16em] text-muted-foreground">Bộ nhớ đã duyệt</div>
            <div className="mt-1 text-sm font-bold text-foreground">
              {preflight.semanticMemory.semanticMemoryRows.toLocaleString('vi-VN')} / {preflight.semanticMemory.approvedTranslations.toLocaleString('vi-VN')}
            </div>
          </div>
          <div className="rounded-xl border border-border bg-background/80 px-4 py-3">
            <div className="text-[10px] font-black uppercase tracking-[0.16em] text-muted-foreground">Trường hợp chấm</div>
            <div className="mt-1 text-sm font-bold text-foreground">
              {(ragQuality?.evaluationCases.total ?? 0).toLocaleString('vi-VN')}
            </div>
          </div>
          <div className="rounded-xl border border-border bg-background/80 px-4 py-3">
            <div className="text-[10px] font-black uppercase tracking-[0.16em] text-muted-foreground">Chỉ số mới nhất</div>
            <div className="mt-1 text-sm font-bold text-foreground">
              R {formatMetricPercent(recallAtSelected)} / C {formatMetricPercent(approvedEvidenceCoverage)} / QW {formatMetricPercent(qualityWarningRate)} / OW {formatMetricPercent(operationalWarningRate)}
            </div>
          </div>
        </div>
      ) : null}
      {memoryTrustState === 'bootstrap' && (memoryTrustReasons.length > 0 || recommendedNextActions.length > 0) ? (
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-900">
          <div className="font-black uppercase tracking-[0.14em]">Mức sẵn sàng khởi động</div>
          {memoryTrustReasons.slice(0, 3).map((reason) => (
            <div key={reason} className="mt-1">{reason}</div>
          ))}
          {recommendedNextActions.slice(0, 3).map((action) => (
            <div key={action} className="mt-1 text-amber-800">Tiếp theo: {action}</div>
          ))}
        </div>
      ) : null}
      {ragQuality?.latestMetrics ? (
        <div className="mt-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-semibold leading-5 text-blue-800">
          Lượt chạy mới nhất #{ragQuality.latestMetrics.runId}: {ragQuality.latestMetrics.evaluatedCases.toLocaleString('vi-VN')} trường hợp, lưu lúc {new Date(ragQuality.latestMetrics.createdAt).toLocaleString('vi-VN')}.
        </div>
      ) : null}
    </div>
  );
}
