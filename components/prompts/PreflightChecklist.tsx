import { CheckCircle2, XCircle } from 'lucide-react';
import type { PreflightChecklistItem } from '@/app/prompts/_lib/types';
import { cn } from '@/lib/utils';

export function PreflightChecklist({
  checkedAt,
  canQueue,
  blockers,
  recommendations,
  items,
}: {
  checkedAt: string;
  canQueue: boolean;
  blockers: string[];
  recommendations: string[];
  items: PreflightChecklistItem[];
}) {
  return (
    <section className="rounded-2xl border border-border bg-background p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="text-[11px] font-black uppercase tracking-[0.18em] text-muted-foreground">Kiểm tra trước khi lập chỉ mục lại</div>
          <div className="mt-1 text-sm font-bold text-foreground">
            {canQueue ? 'Sẵn sàng xếp hàng an toàn' : 'Bị chặn cho đến khi đạt điều kiện tiên quyết'}
          </div>
        </div>
        <span className="text-xs font-semibold text-muted-foreground">
          Kiểm tra lúc {new Date(checkedAt).toLocaleString('vi-VN')}
        </span>
      </div>
      <div className="mt-4 divide-y divide-border overflow-hidden rounded-xl border border-border bg-muted/20">
        {items.map((item) => (
          <div key={item.label} className="grid gap-2 px-3 py-2.5 text-xs sm:grid-cols-[minmax(12rem,0.35fr)_minmax(0,1fr)]">
            <div className={cn('flex items-center gap-2 font-black uppercase tracking-[0.12em]', item.ok ? 'text-emerald-600' : 'text-rose-600')}>
              {item.ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
              {item.label}
            </div>
            <div className="font-semibold leading-5 text-muted-foreground">
              <span className="text-foreground">{item.detail}</span>
              {item.description ? <span className="ml-2">{item.description}</span> : null}
            </div>
          </div>
        ))}
      </div>
      {blockers.length > 0 ? (
        <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold leading-5 text-rose-800">
          {blockers.map((blocker) => (
            <div key={blocker}>{blocker}</div>
          ))}
        </div>
      ) : null}
      {recommendations.length > 0 ? (
        <div className="mt-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs font-semibold leading-5 text-blue-800">
          {recommendations.map((recommendation) => (
            <div key={recommendation}>{recommendation}</div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
