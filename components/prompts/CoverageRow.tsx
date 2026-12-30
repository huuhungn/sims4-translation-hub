import type { DictionaryIndexBreakdown } from '@/app/prompts/_lib/types';
import { cn } from '@/lib/utils';

export function CoverageRow({ row }: { row: DictionaryIndexBreakdown }) {
  return (
    <div>
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className="min-w-0 truncate font-bold text-foreground">{row.key}</span>
        <span className="shrink-0 font-mono font-semibold text-muted-foreground">
          {row.indexedSources.toLocaleString('vi-VN')} / {row.dictionaryRows.toLocaleString('vi-VN')} ({row.coveragePercent.toFixed(2)}%)
        </span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-background">
        <div
          className={cn('h-full rounded-full', row.missingSources === 0 ? 'bg-emerald-500' : 'bg-amber-500')}
          style={{ width: `${Math.max(0, Math.min(100, row.coveragePercent))}%` }}
        />
      </div>
    </div>
  );
}
