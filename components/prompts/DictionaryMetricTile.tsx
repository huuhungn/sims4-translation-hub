import type React from 'react';
import type { DictionaryMetricTone } from '@/app/prompts/_lib/types';
import { metricToneTextClass } from '@/components/prompts/tone-classes';
import { cn } from '@/lib/utils';

export function DictionaryMetricTile({
  label,
  value,
  description,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  description: string;
  tone: DictionaryMetricTone;
}) {
  return (
    <div className="min-w-0 rounded-xl border border-border bg-muted/25 px-3 py-3">
      <div className={cn('text-[10px] font-black uppercase tracking-[0.14em]', metricToneTextClass(tone))}>
        {label}
      </div>
      <div className="mt-1 break-words text-lg font-black leading-tight text-foreground">{value}</div>
      <div className="mt-1 break-words text-[11px] font-semibold leading-5 text-muted-foreground">{description}</div>
    </div>
  );
}
