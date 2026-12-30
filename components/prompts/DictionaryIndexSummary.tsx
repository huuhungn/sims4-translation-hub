import { Ban, CheckCircle2, Database, ExternalLink, Loader2, Play, RotateCcw } from 'lucide-react';
import type { DictionaryIndexView } from '@/app/prompts/_lib/dictionary-index-view';
import type { useDictionaryIndex } from '@/app/prompts/_lib/useDictionaryIndex';
import { DictionaryMetricTile } from '@/components/prompts/DictionaryMetricTile';
import { actionButtonClass } from '@/components/prompts/tone-classes';
import { cn } from '@/lib/utils';

export function DictionaryIndexSummary({
  dictionary,
  dictionaryView,
}: {
  dictionary: ReturnType<typeof useDictionaryIndex>;
  dictionaryView: DictionaryIndexView;
}) {
  const {
    dictionaryIndex,
    indexLoading,
    ragHealthLoading,
    reindexing,
    stoppingRun,
    loadDictionaryIndexStatus,
    loadRagHealth,
    queueDictionaryReindex,
    stopDictionaryRun,
  } = dictionary;
  const {
    dictionaryQueueHealth,
    dictionaryDelayedJobs,
    latestDictionaryJob,
    currentDictionaryRun,
    displayDictionaryRun,
    resumableDictionaryRun,
    dictionaryEffectiveProgress,
    currentIndexedSources,
    staleIndexedSources,
    currentSanitizerVersion,
    dictionaryVectorLocaleLabel,
    staleStopRequestedActiveJobs,
    blockingActiveDictionaryJobs,
    hasDictionaryIndexWork,
    canQueueByPreflight,
    promptDiagnosticsBusyReason,
    dictionaryQueueDisabledReason,
    dictionaryPendingSources,
    dictionaryQuarantinedSources,
    dictionarySkippedSources,
    dictionarySkipDescription,
    dictionaryQueueState,
    dictionaryQueueTone,
    hasStoppableDictionaryRun,
    dictionaryRunState,
    dictionaryRunTone,
  } = dictionaryView;

  return (
    <>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-start gap-3">
          <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700">
            {hasDictionaryIndexWork ? <Loader2 className="h-5 w-5 animate-spin" /> : <Database className="h-5 w-5" />}
          </div>
          <div>
            <div className="text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">Chỉ mục vector từ điển</div>
            <div className="mt-1 text-sm font-bold text-foreground">
              {indexLoading || !dictionaryIndex
                ? 'Đang kiểm tra trạng thái chỉ mục…'
                : `${currentIndexedSources.toLocaleString('vi-VN')} embedding hiện hành | ${staleIndexedSources.toLocaleString('vi-VN')} đã cũ | ${(dictionaryEffectiveProgress?.pendingSources ?? dictionaryIndex.missingSources).toLocaleString('vi-VN')} đang chờ`}
            </div>
            {dictionaryIndex && (
              <div className="mt-1 text-xs font-medium text-muted-foreground">
                {dictionaryIndex.coveragePercent.toFixed(2)}% độ phủ vector hiện hành | {dictionaryIndex.embeddingModel} | {currentSanitizerVersion} | Ngôn ngữ vector: {dictionaryVectorLocaleLabel}
              </div>
            )}
            <p className="mt-2 max-w-2xl text-xs leading-5 text-muted-foreground">
              Lập chỉ mục lại sẽ tạo embedding vector cho các ngôn ngữ đã chọn trong Dictionary Explorer để bước tạo bản dịch/chấm điểm lấy được ngữ cảnh tham khảo theo ngữ nghĩa. Tham khảo từ điển khớp chính xác trong cùng instance vẫn dùng mọi dòng từ điển, không cần embedding vector.
              {dictionaryIndex?.totalDictionaryRows && dictionaryIndex.totalDictionaryRows !== dictionaryIndex.dictionaryRows
                ? ` ${dictionaryIndex.dictionaryRows.toLocaleString('vi-VN')}/${dictionaryIndex.totalDictionaryRows.toLocaleString('vi-VN')} dòng từ điển lập chỉ mục vector được theo phạm vi ngôn ngữ hiện tại.`
                : ''}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadDictionaryIndexStatus()}
            disabled={indexLoading || ragHealthLoading}
            title={
              ragHealthLoading
                ? 'Kiểm tra trước đang chạy. Chờ xong rồi mới làm mới trạng thái.'
                : 'Làm mới trạng thái chỉ mục vector từ điển.'
            }
            className={actionButtonClass('neutral')}
          >
            <RotateCcw className="h-4 w-4" />
            Làm mới trạng thái
          </button>
          <button
            type="button"
            onClick={() => void loadRagHealth()}
            disabled={Boolean(promptDiagnosticsBusyReason)}
            title={promptDiagnosticsBusyReason ?? 'Chạy kiểm tra trước cho Ollama, hàng đợi, vector từ điển, chất lượng RAG và độ sẵn sàng của bộ nhớ.'}
            className={actionButtonClass('blue')}
          >
            {ragHealthLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
            {ragHealthLoading ? 'Đang kiểm tra trước…' : 'Kiểm tra trước'}
          </button>
          <button
            type="button"
            onClick={() => void queueDictionaryReindex('new')}
            disabled={
              reindexing ||
              hasDictionaryIndexWork ||
              !dictionaryIndex ||
              dictionaryIndex.dictionaryRows === 0 ||
              !canQueueByPreflight ||
              Boolean(dictionaryQueueDisabledReason)
            }
            title={dictionaryQueueDisabledReason ?? 'Xếp hàng một tác vụ lập chỉ mục lại vector từ điển có lưu bền.'}
            className={actionButtonClass('emerald')}
          >
            {reindexing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            {hasDictionaryIndexWork ? 'Đang lập chỉ mục lại' : reindexing ? 'Đang xếp hàng…' : 'Xếp hàng lập chỉ mục lại từ điển'}
          </button>
          {resumableDictionaryRun ? (
            <button
              type="button"
              onClick={() => void queueDictionaryReindex('resume', resumableDictionaryRun.runId)}
              disabled={reindexing || hasDictionaryIndexWork || !canQueueByPreflight || Boolean(dictionaryQueueDisabledReason)}
              title={dictionaryQueueDisabledReason ?? 'Tiếp tục lượt lập chỉ mục lại từ điển đã dừng.'}
              className={actionButtonClass('amber')}
            >
              {reindexing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
              Tiếp tục
            </button>
          ) : null}
          {dictionaryIndex && staleIndexedSources > 0 ? (
            <button
              type="button"
              onClick={() => void queueDictionaryReindex('stale')}
              disabled={reindexing || hasDictionaryIndexWork || !canQueueByPreflight || Boolean(dictionaryQueueDisabledReason)}
              title={dictionaryQueueDisabledReason ?? 'Chỉ làm mới các vector từ điển đã cũ.'}
              className={actionButtonClass('blue')}
            >
              {reindexing ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
              Chỉ làm mới phần đã cũ
            </button>
          ) : null}
          {hasStoppableDictionaryRun && currentDictionaryRun ? (
            <button
              type="button"
              onClick={() => void stopDictionaryRun(currentDictionaryRun.runId)}
              disabled={stoppingRun || currentDictionaryRun.status === 'stopping'}
              className={actionButtonClass('rose')}
            >
              {stoppingRun ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />}
              Dừng lượt chạy
            </button>
          ) : null}
          <a
            href={latestDictionaryJob?.id ? `/ai-tasks?kind=dictionary_reference_index&jobId=${encodeURIComponent(latestDictionaryJob.id)}` : '/ai-tasks?kind=dictionary_reference_index'}
            className={actionButtonClass('blue')}
          >
            <ExternalLink className="h-4 w-4" />
            Tác vụ AI
          </a>
        </div>
      </div>
      <div className="mt-3 rounded-xl border border-border bg-muted/30 px-4 py-3 text-xs font-semibold leading-5 text-muted-foreground">
        Dùng Tiếp tục khi một lượt chạy đã dừng hoặc bị treo: lượt chạy tiếp từ vị trí đã lưu và không dựng lại các vector đã có. Xếp hàng lập chỉ mục lại từ điển sẽ bắt đầu một lượt chạy mới cho các dòng nguồn còn lại mà không cần Đặt lại toàn bộ.
      </div>
      {staleStopRequestedActiveJobs > 0 ? (
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-900">
          {staleStopRequestedActiveJobs.toLocaleString('vi-VN')} bản ghi tác vụ BullMQ đang chạy đã được yêu cầu dừng vẫn còn, nhưng lượt chạy từ điển đã dừng. Tiếp tục/Lập chỉ mục lại không còn bị chặn; tác vụ cũ vẫn giữ khóa hủy và sẽ được dọn sau khi worker phục hồi hoặc đối soát tác vụ treo.
        </div>
      ) : null}
      {dictionaryQueueDisabledReason ? (
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-900">
          {dictionaryQueueDisabledReason}
        </div>
      ) : null}
      {dictionaryIndex && (
        <div className="mt-4 h-2 overflow-hidden rounded-full bg-muted">
          <div
            className={cn(
              'h-full rounded-full transition-all duration-500',
              dictionaryIndex.isVectorReady ? 'bg-emerald-500' : 'bg-amber-500'
            )}
            style={{ width: `${Math.max(0, Math.min(100, dictionaryIndex.coveragePercent))}%` }}
          />
        </div>
      )}
      <div className="mt-5 grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
        <DictionaryMetricTile
          label="Embedding hiện hành"
          value={indexLoading || !dictionaryIndex ? 'Đang kiểm tra…' : currentIndexedSources.toLocaleString('vi-VN')}
          description={dictionaryIndex ? `${dictionaryIndex.coveragePercent.toFixed(2)}% độ phủ` : 'Đang tải trạng thái chỉ mục…'}
          tone="emerald"
        />
        <DictionaryMetricTile
          label="Đang chờ"
          value={dictionaryPendingSources.toLocaleString('vi-VN')}
          description="Chưa lập chỉ mục vector"
          tone={dictionaryPendingSources > 0 ? 'amber' : 'emerald'}
        />
        <DictionaryMetricTile
          label="Hàng đợi"
          value={dictionaryQueueState}
          description={`${blockingActiveDictionaryJobs.toLocaleString('vi-VN')} đang chạy gây chặn / ${(dictionaryQueueHealth.waiting + dictionaryDelayedJobs).toLocaleString('vi-VN')} đang chờ${staleStopRequestedActiveJobs > 0 ? ` / ${staleStopRequestedActiveJobs.toLocaleString('vi-VN')} lệnh dừng đã cũ` : ''}`}
          tone={dictionaryQueueTone}
        />
        <DictionaryMetricTile
          label="Lượt chạy"
          value={dictionaryRunState}
          description={displayDictionaryRun ? `Cập nhật ${new Date(displayDictionaryRun.updatedAt).toLocaleString('vi-VN')}` : 'Chưa có lượt chạy nào được lưu'}
          tone={dictionaryRunTone}
        />
        <DictionaryMetricTile
          label="Dòng không có vector"
          value={`${dictionaryQuarantinedSources.toLocaleString('vi-VN')} bị cách ly / ${dictionarySkippedSources.toLocaleString('vi-VN')} bỏ qua`}
          description={dictionarySkipDescription}
          tone={dictionaryQuarantinedSources > 0 ? 'rose' : 'slate'}
        />
      </div>
      {dictionarySkippedSources > 0 || dictionaryQuarantinedSources > 0 ? (
        <div className="mt-3 rounded-xl border border-border bg-muted/30 px-4 py-3 text-xs font-semibold leading-5 text-muted-foreground">
          Dòng không có vector được theo dõi riêng, ngoài các vector truy xuất. Dòng bị cách ly là dòng không qua được kiểm tra vector nên không được ghi; dòng bỏ qua là dòng được bỏ qua có chủ đích, thường vì chỉ chứa placeholder/tag hoặc lượt chạy đã xử lý.
        </div>
      ) : null}

    </>
  );
}
