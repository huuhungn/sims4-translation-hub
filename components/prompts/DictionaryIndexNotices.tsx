import type { DictionaryIndexView } from '@/app/prompts/_lib/dictionary-index-view';
import type { useDictionaryIndex } from '@/app/prompts/_lib/useDictionaryIndex';
import { DictionaryMissingSampleDrilldown } from '@/components/prompts/DictionaryMissingSampleDrilldown';
import { cn } from '@/lib/utils';

export function DictionaryIndexNotices({
  dictionary,
  dictionaryView,
}: {
  dictionary: ReturnType<typeof useDictionaryIndex>;
  dictionaryView: DictionaryIndexView;
}) {
  const { dictionaryIndex, lastReindexJob } = dictionary;
  const {
    latestDictionaryJob,
    hasDictionaryIndexWork,
    latestDictionaryProgress,
    latestDictionaryJobCompletedWithQuarantines,
    dictionaryRawMissingSources,
    dictionaryPendingSources,
    dictionaryMissingDiagnostics,
    currentDictionaryRunLooksActive,
    hasStaleQueuedDictionaryRunRecord,
    dictionaryMissingActionHint,
  } = dictionaryView;

  return (
    <>
      {lastReindexJob ? (
        <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-semibold text-blue-800">
          Đã xếp hàng yêu cầu lập chỉ mục lại lúc {new Date(lastReindexJob.queuedAt).toLocaleString('vi-VN')}
          {lastReindexJob.id ? ` | Tác vụ: ${lastReindexJob.id}` : ''}
          {' | '}
          Kích thước lô: {lastReindexJob.batchLimit.toLocaleString('vi-VN')}
        </div>
      ) : null}
      {latestDictionaryJob ? (
        <div className="mt-3 rounded-xl border border-border bg-muted px-4 py-3 text-xs font-semibold text-muted-foreground">
          Tác vụ lập chỉ mục gần nhất: <span className="font-mono text-foreground">{latestDictionaryJob.id}</span> | Trạng thái: {latestDictionaryJobCompletedWithQuarantines ? 'hoàn tất, có mục bị cách ly' : latestDictionaryJob.status}
          {latestDictionaryJob.attemptsMade !== undefined ? ` | Số lần thử: ${latestDictionaryJob.attemptsMade}` : ''}
          {latestDictionaryProgress?.fetched !== undefined
            ? ` | Lô: đã xử lý ${(latestDictionaryProgress.processed ?? 0).toLocaleString('vi-VN')} / ${latestDictionaryProgress.fetched.toLocaleString('vi-VN')}`
            : ''}
          {latestDictionaryProgress?.failed ? ` | Lỗi trong lô: ${latestDictionaryProgress.failed.toLocaleString('vi-VN')}` : ''}
          {latestDictionaryProgress?.stoppedEarly ? ' | Tạm dừng sớm' : ''}
          {latestDictionaryProgress?.currentSourceId ? ` | Nguồn hiện tại: ${latestDictionaryProgress.currentSourceId}` : ''}
        </div>
      ) : null}
      {latestDictionaryJobCompletedWithQuarantines ? (
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-800">
          Tác vụ này được đánh dấu hoàn tất vì lô đã chạy xong và cách ly các dòng embedding lỗi theo nguồn thay vì dừng cả lượt lập chỉ mục lại. Hãy xem các mẫu bị cách ly bên dưới, rồi chỉ xóa/thử lại sau khi đã đổi mô hình embedding hoặc bộ làm sạch.
        </div>
      ) : null}
      {latestDictionaryProgress?.stoppedEarly ? (
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold leading-5 text-amber-800">
          Lập chỉ mục lại tạm dừng: {latestDictionaryProgress.stoppedReason ?? 'Một lô gặp lỗi embedding lặp lại.'}
        </div>
      ) : null}
      {latestDictionaryJob?.status === 'failed' ? (
        <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold leading-5 text-rose-800">
          Lần lập chỉ mục lại gần nhất thất bại: {latestDictionaryJob.failedReason ?? latestDictionaryJob.previousAttemptError ?? 'Không có chi tiết lỗi.'}
        </div>
      ) : null}
      {dictionaryIndex && dictionaryRawMissingSources > 0 && (
        <div
          className={cn(
            'mt-4 rounded-xl border px-4 py-3 text-xs font-semibold',
            dictionaryPendingSources > 0
              ? 'border-amber-200 bg-amber-50 text-amber-800'
              : 'border-slate-200 bg-slate-50 text-slate-800'
          )}
        >
          <div className="font-black uppercase tracking-[0.14em]">
            {dictionaryPendingSources > 0 ? 'Vì sao còn chờ' : 'Phân tích dòng thiếu thô'}
          </div>
          <div className="mt-2">
            {dictionaryPendingSources > 0
              ? `${dictionaryPendingSources.toLocaleString('vi-VN')} dòng nguồn từ điển vẫn cần lập chỉ mục vector. Độ phủ thô cũng báo ${dictionaryRawMissingSources.toLocaleString('vi-VN')} dòng chưa được phủ.`
              : `${dictionaryRawMissingSources.toLocaleString('vi-VN')} dòng từ điển thô nằm ngoài độ phủ vector hiện tại, nhưng số đang chờ thực tế là 0. Các dòng này đã được bỏ qua, ít thông tin, bị cách ly, chỉ đã cũ, hoặc không cần xử lý trong luồng lập chỉ mục lại hiện tại.`}
          </div>
          {dictionaryMissingActionHint ? (
            <div className="mt-2 rounded-lg border border-current/20 bg-background/70 px-3 py-2 text-[11px] font-black uppercase tracking-[0.1em]">
              {dictionaryMissingActionHint}
            </div>
          ) : null}
          {dictionaryMissingDiagnostics ? (
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {[
                ['Chờ lập chỉ mục', dictionaryMissingDiagnostics.pendingIndexableSources],
                ['Bỏ qua vì ít thông tin', dictionaryMissingDiagnostics.lowInformationSources],
                ['Bị cách ly', dictionaryMissingDiagnostics.quarantinedSources],
                ['Lỗi có thể thử lại', dictionaryMissingDiagnostics.retryableFailureSources],
                ['Phiên bản đã cũ', dictionaryMissingDiagnostics.staleVersionSources],
                ['Bỏ qua khi lập chỉ mục', dictionaryMissingDiagnostics.skippedRunSources],
                ['Lượt chạy đang hoạt động', currentDictionaryRunLooksActive ? 1 : 0],
                ['Lượt chạy hiện tại', dictionaryMissingDiagnostics.currentRunStatus ? 1 : 0],
                ['Bản ghi chờ đã cũ', hasStaleQueuedDictionaryRunRecord ? 1 : 0],
              ].map(([label, value]) => (
                <div key={String(label)} className="rounded-lg border border-current/20 bg-background/70 px-3 py-2">
                  <div className="text-[10px] font-black uppercase tracking-[0.12em] opacity-80">{label}</div>
                  <div className="mt-1 font-mono text-sm font-black">
                    {label === 'Lượt chạy hiện tại'
                      ? (dictionaryMissingDiagnostics.currentRunStatus ?? 'không có')
                      : Number(value).toLocaleString('vi-VN')}
                  </div>
                </div>
              ))}
            </div>
          ) : null}
          <DictionaryMissingSampleDrilldown samples={dictionaryMissingDiagnostics?.samples} />
        </div>
      )}
      {dictionaryIndex && dictionaryPendingSources === 0 && dictionaryIndex.dictionaryRows > 0 && !hasDictionaryIndexWork ? (
        <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800">
          Việc lập vector từ điển đã cập nhật đầy đủ. Bước tạo bản dịch/chấm điểm có thể tự dùng các tham khảo vector từ điển hiện có.
          {dictionaryRawMissingSources > 0
            ? ` Độ phủ thô vẫn liệt kê ${dictionaryRawMissingSources.toLocaleString('vi-VN')} dòng không cần xử lý, nhưng không còn việc lập chỉ mục lại nào cho các nguồn đang dùng.`
            : ''}
        </div>
      ) : null}
    </>
  );
}
