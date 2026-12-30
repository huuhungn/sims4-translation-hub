import type { PromptDiffPreview } from '@/lib/prompt-diagnostics';
import { cn } from '@/lib/utils';

export function PromptDiffCard({ label, diff }: { label: string; diff: PromptDiffPreview }) {
  return (
    <div className="rounded-xl border border-border bg-background px-3 py-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="font-black text-foreground">{label}</div>
        <span className={cn(
          'rounded-full border px-2 py-0.5 text-[10px] font-black uppercase tracking-[0.12em]',
          diff.matchesRecommended
            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
            : 'border-amber-200 bg-amber-50 text-amber-800'
        )}>
          {diff.matchesRecommended ? 'Đề xuất' : 'Tùy chỉnh'}
        </span>
      </div>
      <div className="mt-2 font-mono text-[11px] font-semibold leading-5 text-muted-foreground">
        Hiện tại {diff.currentLength.toLocaleString('vi-VN')} ký tự / Đề xuất {diff.recommendedLength.toLocaleString('vi-VN')} ký tự
        {diff.firstDifferenceIndex !== null ? ` / khác biệt đầu tiên tại ${diff.firstDifferenceIndex.toLocaleString('vi-VN')}` : ''}
      </div>
      {!diff.matchesRecommended ? (
        <div className="mt-2 grid gap-2">
          <div className="rounded-lg border border-amber-100 bg-amber-50/70 px-2 py-2">
            <div className="font-black uppercase tracking-[0.12em] text-amber-700">Trích đoạn hiện tại</div>
            <div className="mt-1 line-clamp-3 text-amber-950">{diff.currentExcerpt || '(trống)'}</div>
          </div>
          <div className="rounded-lg border border-blue-100 bg-blue-50/70 px-2 py-2">
            <div className="font-black uppercase tracking-[0.12em] text-blue-700">Trích đoạn đề xuất</div>
            <div className="mt-1 line-clamp-3 text-blue-950">{diff.recommendedExcerpt || '(trống)'}</div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
