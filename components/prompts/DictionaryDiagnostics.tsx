import { Clipboard, Loader2, RotateCcw } from 'lucide-react';
import type { DictionaryIndexView } from '@/app/prompts/_lib/dictionary-index-view';
import { buildPreflightItems } from '@/app/prompts/_lib/rag-health';
import type { useDictionaryIndex } from '@/app/prompts/_lib/useDictionaryIndex';
import { CoverageRow } from '@/components/prompts/CoverageRow';
import { PreflightChecklist } from '@/components/prompts/PreflightChecklist';
import { cn } from '@/lib/utils';

export function DictionaryDiagnostics({
  dictionary,
  dictionaryView,
}: {
  dictionary: ReturnType<typeof useDictionaryIndex>;
  dictionaryView: DictionaryIndexView;
}) {
  const {
    dictionaryIndex,
    retryingDictionaryFailures,
    copyDictionaryFailureIds,
    copyDictionaryFailureJson,
    retryDictionaryNanFailures,
  } = dictionary;
  const {
    dictionaryQueueHealth,
    dictionaryDelayedJobs,
    currentDictionaryRun,
    displayDictionaryRun,
    dictionaryFailureSummary,
    dictionaryEffectiveProgress,
    currentIndexedSources,
    staleIndexedSources,
    currentSanitizerVersion,
    dictionaryVectorLocaleLabel,
    dictionaryReferenceOnlyLocaleRows,
    dictionaryResetAvailability,
    dictionaryFailurePanelClass,
    dictionaryFailureHeadingClass,
    dictionaryFailureButtonClass,
    preflight,
    hasStaleQueuedDictionaryRunRecord,
    dictionaryDiagnosticsShouldOpen,
  } = dictionaryView;
  const describeDictionaryFailure = (errorCode: string): string => {
    if (errorCode === 'embedding_non_finite') {
      return 'Ollama/mô hình trả về NaN sau mọi đầu vào dự phòng; nguồn này bị cách ly và không ghi vector nào.';
    }
    if (errorCode === 'skipped_low_information') {
      return 'Nguồn này chỉ chứa tag, placeholder hoặc token định dạng nên được bỏ qua có chủ đích khi tìm kiếm vector.';
    }
    return 'Nguồn này được theo dõi riêng để lượt lập chỉ mục lại tiếp tục mà không làm hỏng dữ liệu vector.';
  };
  const preflightItems = buildPreflightItems(preflight);

  return (
    <details
      className="mt-5 rounded-2xl border border-border bg-muted/20 p-4"
      open={dictionaryDiagnosticsShouldOpen}
    >
      <summary className="cursor-pointer list-none text-[11px] font-black uppercase tracking-[0.18em] text-muted-foreground outline-none transition hover:text-foreground focus-visible:ring-4 focus-visible:ring-ring/15">
        Chẩn đoán
        <span className="ml-3 rounded-full border border-border bg-background px-2 py-0.5 text-[10px] text-muted-foreground">
          kiểm tra trước, lỗi, độ phủ, phiên bản
        </span>
      </summary>
      <div className="mt-4 space-y-4">
  {preflight ? (
    <PreflightChecklist
      checkedAt={preflight.checkedAt}
      canQueue={preflight.canQueueDictionaryReindex}
      blockers={preflight.blockers}
      recommendations={preflight.recommendations}
      items={preflightItems}
    />
  ) : null}
  {dictionaryResetAvailability && !dictionaryResetAvailability.canReset ? (
    <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-800">
      {dictionaryResetAvailability.blockers.map((blocker) => (
        <div key={blocker}>{blocker}</div>
      ))}
    </div>
  ) : null}
  <div className="mt-4 grid gap-2 sm:grid-cols-4">
    {[
      ['Đang chạy', dictionaryQueueHealth.active, 'text-blue-700 bg-blue-50 border-blue-200'],
      ['Đang chờ', dictionaryQueueHealth.waiting + dictionaryDelayedJobs, 'text-amber-700 bg-amber-50 border-amber-200'],
      ['Hoàn tất', dictionaryQueueHealth.completed, 'text-emerald-700 bg-emerald-50 border-emerald-200'],
      ['Thất bại', dictionaryQueueHealth.failed, 'text-rose-700 bg-rose-50 border-rose-200'],
    ].map(([label, value, className]) => (
      <div key={String(label)} className={cn('rounded-xl border px-3 py-2', String(className))}>
        <div className="text-[11px] font-black uppercase tracking-[0.14em]">{label}</div>
        <div className="mt-1 text-lg font-black">{Number(value).toLocaleString('vi-VN')}</div>
      </div>
    ))}
  </div>
  {dictionaryEffectiveProgress ? (
    <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
      {[
        ['Embedding hiện hành', currentIndexedSources, 'text-emerald-700 bg-emerald-50 border-emerald-200'],
        ['Embedding đã cũ', staleIndexedSources, 'text-sky-700 bg-sky-50 border-sky-200'],
        ['Bị cách ly', dictionaryEffectiveProgress.quarantinedSources, 'text-rose-700 bg-rose-50 border-rose-200'],
        ['Dòng bỏ qua', dictionaryEffectiveProgress.lowInformationSources + dictionaryEffectiveProgress.skippedRunSources, 'text-slate-700 bg-slate-50 border-slate-200'],
        ['Đang chờ lập chỉ mục', dictionaryEffectiveProgress.pendingSources, 'text-amber-700 bg-amber-50 border-amber-200'],
        ['Đã xử lý thực tế', dictionaryEffectiveProgress.processedEffective, 'text-blue-700 bg-blue-50 border-blue-200'],
      ].map(([label, value, className]) => (
        <div key={String(label)} className={cn('rounded-xl border px-3 py-2', String(className))}>
          <div className="text-[11px] font-black uppercase tracking-[0.14em]">{label}</div>
          <div className="mt-1 text-lg font-black">{Number(value).toLocaleString('vi-VN')}</div>
        </div>
      ))}
    </div>
  ) : null}
  {displayDictionaryRun ? (
    <div className="mt-4 rounded-2xl border border-border bg-muted/50 p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="text-[11px] font-black uppercase tracking-[0.18em] text-muted-foreground">
            Lượt lập chỉ mục lại đã lưu
          </div>
          <div className="mt-1 text-sm font-black text-foreground">
            {hasStaleQueuedDictionaryRunRecord
              ? 'Bản ghi chờ đã cũ'
              : currentDictionaryRun
                ? 'Lượt chạy hiện tại'
                : 'Lượt chạy gần nhất'}: {displayDictionaryRun.status.toUpperCase()}
          </div>
        </div>
        <span className="font-mono text-xs font-semibold text-muted-foreground">{displayDictionaryRun.runId}</span>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-background">
        <div
          className={cn(
            'h-full rounded-full transition-all duration-500',
            displayDictionaryRun.status === 'completed'
              ? 'bg-emerald-500'
              : displayDictionaryRun.status === 'paused' || displayDictionaryRun.status === 'stopping'
                ? 'bg-amber-500'
                : displayDictionaryRun.status === 'failed'
                  ? 'bg-rose-500'
                  : 'bg-blue-500'
          )}
          style={{ width: `${Math.max(0, Math.min(100, displayDictionaryRun.progressPercent))}%` }}
        />
      </div>
      <div className="mt-3 grid gap-2 text-xs font-semibold text-muted-foreground sm:grid-cols-3">
        <div>Phạm vi ngôn ngữ: {displayDictionaryRun.localeScope}</div>
        <div>Đã xử lý: {displayDictionaryRun.processed.toLocaleString('vi-VN')} / {displayDictionaryRun.totalSources.toLocaleString('vi-VN')}</div>
        <div>Đã lập chỉ mục: {displayDictionaryRun.indexed.toLocaleString('vi-VN')} | Bỏ qua: {displayDictionaryRun.skipped.toLocaleString('vi-VN')} | Thất bại: {displayDictionaryRun.failed.toLocaleString('vi-VN')}</div>
        <div>Vị trí: <span className="font-mono">{displayDictionaryRun.cursor ?? 'không có'}</span></div>
        <div>Cập nhật: {new Date(displayDictionaryRun.updatedAt).toLocaleString('vi-VN')}</div>
        <div>Kích thước lô: {displayDictionaryRun.batchSize.toLocaleString('vi-VN')}</div>
      </div>
      {displayDictionaryRun.skipped > 0 ? (
        <div className="mt-3 rounded-xl border border-border bg-background px-4 py-3 text-xs font-semibold leading-5 text-muted-foreground">
          Dòng bỏ qua không phải bản dịch lỗi. Chúng được theo dõi riêng với các lần ghi vector, thường vì nguồn ít thông tin, không lập chỉ mục được cho tìm kiếm ngữ nghĩa, hoặc đã an toàn để bỏ qua trong lượt chạy hiện tại.
        </div>
      ) : null}
      {displayDictionaryRun.stoppedReason ? (
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-800">
          {displayDictionaryRun.stoppedReason}
        </div>
      ) : null}
    </div>
  ) : null}
  {dictionaryFailureSummary && dictionaryFailureSummary.totalFailures > 0 ? (
    <div className={cn('mt-4 rounded-2xl border p-4 text-xs font-semibold', dictionaryFailurePanelClass)}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className={cn('text-[11px] font-black uppercase tracking-[0.18em]', dictionaryFailureHeadingClass)}>
          Mẫu nguồn bị cách ly
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void retryDictionaryNanFailures()}
            disabled={retryingDictionaryFailures || dictionaryFailureSummary.quarantinedFailures === 0}
            className={cn('inline-flex min-h-11 items-center gap-2 rounded-lg border bg-background px-3 py-1.5 text-[11px] font-black uppercase tracking-[0.14em] shadow-sm transition disabled:cursor-not-allowed disabled:opacity-50', dictionaryFailureButtonClass)}
          >
            {retryingDictionaryFailures ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
            Thử lại NaN
          </button>
          <button
            type="button"
            onClick={copyDictionaryFailureIds}
            className={cn('inline-flex min-h-11 items-center gap-2 rounded-lg border bg-background px-3 py-1.5 text-[11px] font-black uppercase tracking-[0.14em] shadow-sm transition', dictionaryFailureButtonClass)}
          >
            <Clipboard className="h-3.5 w-3.5" />
            Sao chép ID nguồn
          </button>
          <button
            type="button"
            onClick={copyDictionaryFailureJson}
            className={cn('inline-flex min-h-11 items-center gap-2 rounded-lg border bg-background px-3 py-1.5 text-[11px] font-black uppercase tracking-[0.14em] shadow-sm transition', dictionaryFailureButtonClass)}
          >
            <Clipboard className="h-3.5 w-3.5" />
            Sao chép JSON lỗi
          </button>
        </div>
      </div>
      <div className="mt-2 leading-5">
        {dictionaryFailureSummary.totalFailures.toLocaleString('vi-VN')} lỗi theo nguồn đang theo dõi, {dictionaryFailureSummary.quarantinedFailures.toLocaleString('vi-VN')} nguồn bị cách ly không thể thử lại.
        {' '}
        Một lô lập chỉ mục lại vẫn có thể hoàn tất khi bỏ qua các dòng này; nhờ vậy lượt chạy tiếp tục thay vì làm hỏng cả hàng đợi.
      </div>
      <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-semibold leading-5 text-amber-900">
        Các mẫu này không làm bẩn cơ sở dữ liệu vector. Embedding chỉ được ghi sau khi vector hữu hạn qua được kiểm tra, nên lỗi NaN bị cách ly và các dòng ít thông tin được bỏ qua có chủ đích.
      </div>
      <div className="mt-3 space-y-2">
        {dictionaryFailureSummary.recentFailures.slice(0, 5).map((failure) => (
          <div key={`${failure.sourceId}-${failure.lastSeenAt}`} className="rounded-xl border border-rose-200 bg-background px-3 py-2">
            <div className="font-mono text-[11px] text-foreground">{failure.sourceId}</div>
            <div className="mt-1">
              {failure.errorCode} | {failure.locale} | {failure.pack} | số lần thử {failure.attempts}
            </div>
            <div className="mt-1 text-muted-foreground">{describeDictionaryFailure(failure.errorCode)}</div>
            <div className="mt-1 text-rose-700">Phiên bản: {failure.embeddingInputVersion ?? 'cũ/không rõ'}</div>
            {failure.embeddingTextPreview ? (
              <div className="mt-1 text-rose-700">Đầu vào embedding: {failure.embeddingTextPreview}</div>
            ) : null}
            {failure.sourceTextPreview ? (
              <div className="mt-1 text-muted-foreground">Nguồn thô: {failure.sourceTextPreview}</div>
            ) : null}
            {failure.sanitizerWarnings?.length ? (
              <div className="mt-1 text-muted-foreground">Bộ làm sạch: {failure.sanitizerWarnings.join(', ')}</div>
            ) : null}
            <div className="mt-1 text-rose-700">{failure.errorMessage}</div>
          </div>
        ))}
      </div>
    </div>
  ) : null}
  {dictionaryIndex?.byVersion?.length ? (
    <div className="mt-4 rounded-2xl border border-border bg-muted/50 p-4">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
        <div className="text-[11px] font-black uppercase tracking-[0.18em] text-muted-foreground">Phiên bản đầu vào embedding</div>
        <div className="font-mono text-[11px] font-semibold text-muted-foreground">{currentSanitizerVersion}</div>
      </div>
      <div className="mt-3 space-y-2">
        {dictionaryIndex.byVersion.slice(0, 6).map((row) => (
          <div key={row.key} className="flex items-center justify-between gap-3 text-xs">
            <span className={cn('min-w-0 truncate font-bold', row.isCurrent ? 'text-emerald-700' : 'text-sky-700')}>
              {row.isCurrent ? 'Hiện hành' : 'Đã cũ'}: {row.key}
            </span>
            <span className="shrink-0 font-mono font-semibold text-muted-foreground">
              {row.indexedSources.toLocaleString('vi-VN')} nguồn / {row.embeddingRows.toLocaleString('vi-VN')} dòng
            </span>
          </div>
        ))}
      </div>
    </div>
  ) : null}
  {dictionaryIndex ? (
    <div className="mt-4 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs font-semibold leading-5 text-sky-900">
      <div className="text-[11px] font-black uppercase tracking-[0.18em] text-sky-700">Chiến lược ngôn ngữ từ điển</div>
      <div className="mt-2">
        Phạm vi chỉ mục vector: <span className="font-mono font-black">{dictionaryVectorLocaleLabel}</span>. Các ngôn ngữ khác trong từ điển vẫn dùng được, nhưng chỉ làm tham khảo chéo ngôn ngữ trong cùng instance.
      </div>
      <div className="mt-1">
        Dòng ngôn ngữ chỉ để tham khảo: <span className="font-mono font-black">{dictionaryReferenceOnlyLocaleRows.toLocaleString('vi-VN')}</span>. Các dòng này giúp làm rõ giọng văn, Simlish hoặc ý đồ bản địa hóa chính thức, nhưng không thể tăng độ tin cậy tự động duyệt nếu không có bộ nhớ tiếng Việt đã duyệt.
      </div>
    </div>
  ) : null}
  {dictionaryIndex?.byLocale?.length || dictionaryIndex?.byPack?.length ? (
    <div className="mt-4 grid gap-4 lg:grid-cols-2">
      <div className="rounded-2xl border border-border bg-muted/50 p-4">
        <div className="text-[11px] font-black uppercase tracking-[0.18em] text-muted-foreground">Độ phủ vector theo ngôn ngữ</div>
        <div className="mt-3 space-y-2">
          {(dictionaryIndex.byLocale ?? []).slice(0, 8).map((row) => (
            <CoverageRow key={row.key} row={row} />
          ))}
        </div>
      </div>
      <div className="rounded-2xl border border-border bg-muted/50 p-4">
        <div className="text-[11px] font-black uppercase tracking-[0.18em] text-muted-foreground">Độ phủ theo pack</div>
        <div className="mt-3 space-y-2">
          {(dictionaryIndex.byPack ?? []).slice(0, 8).map((row) => (
            <CoverageRow key={row.key} row={row} />
          ))}
        </div>
      </div>
    </div>
  ) : null}
      </div>
    </details>
  );
}
