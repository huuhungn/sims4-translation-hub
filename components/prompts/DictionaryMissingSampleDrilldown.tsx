import type {
  DictionaryMissingDiagnosticsSample,
  DictionaryMissingDiagnosticsSamples,
} from '@/app/prompts/_lib/types';

export function DictionaryMissingSampleDrilldown({ samples }: { samples: DictionaryMissingDiagnosticsSamples | undefined }) {
  if (!samples) return null;

  const groups: Array<{ label: string; rows: DictionaryMissingDiagnosticsSample[] | undefined }> = [
    { label: 'Chờ lập chỉ mục', rows: samples.pendingIndexable },
    { label: 'Lỗi có thể thử lại', rows: samples.retryableFailures },
    { label: 'Lỗi bị cách ly', rows: samples.quarantinedFailures },
    { label: 'Phiên bản đã cũ', rows: samples.staleVersion },
    { label: 'Bỏ qua vì ít thông tin', rows: samples.lowInformationSkipped },
  ];
  const visibleGroups = groups.filter((group) => (group.rows?.length ?? 0) > 0);
  if (visibleGroups.length === 0) return null;

  return (
    <details className="mt-3 rounded-lg border border-amber-200 bg-background/70 px-3 py-2">
      <summary className="cursor-pointer text-[11px] font-black uppercase tracking-[0.12em] text-amber-900">
        Dòng mẫu
      </summary>
      <div className="mt-3 space-y-3">
        {visibleGroups.map((group) => (
          <div key={group.label}>
            <div className="text-[10px] font-black uppercase tracking-[0.12em] text-amber-700">{group.label}</div>
            <div className="mt-1 space-y-1">
              {group.rows!.slice(0, 5).map((sample) => (
                <div key={`${group.label}:${sample.sourceId}`} className="rounded-lg border border-amber-100 bg-white/70 px-2 py-2 text-[11px] leading-5 text-amber-950">
                  <div className="font-mono font-black">
                    {sample.instanceId} · {sample.pack} · {sample.locale}
                  </div>
                  <div className="font-semibold text-amber-900">{sample.reason}</div>
                  {sample.errorCode ? (
                    <div className="font-mono text-amber-700">
                      {sample.errorCode}{sample.retryable === null || sample.retryable === undefined ? '' : ` · retryable=${sample.retryable}`}
                    </div>
                  ) : null}
                  <div className="line-clamp-2 text-amber-800">{sample.sourceTextPreview || '(không có nội dung xem trước)'}</div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </details>
  );
}
