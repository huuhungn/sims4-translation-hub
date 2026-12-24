import type { LucideIcon } from 'lucide-react';

export function AdminStatCard(props: {
  title: string;
  value: string | number;
  icon: LucideIcon;
  accentClassName?: string;
  hint?: string;
}) {
  const Icon = props.icon;
  return (
    <div className="relative overflow-hidden rounded-2xl border border-border bg-card p-5 shadow-sm transition-colors duration-200 hover:border-ring/30 hover:bg-muted/20">
      <div className="flex flex-col gap-4">
        <div className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-border bg-muted shadow-inner">
          <Icon className={`h-5 w-5 ${props.accentClassName ?? 'text-muted-foreground'}`} strokeWidth={2} />
        </div>
        <div>
          <h2 className="mb-1.5 text-3xl font-black tracking-tight text-foreground">
            {typeof props.value === 'number' ? props.value.toLocaleString('vi-VN') : props.value}
          </h2>
          <p className="text-xs font-bold uppercase tracking-widest text-muted-foreground">{props.title}</p>
          {props.hint ? <p className="mt-1 text-xs tabular-nums text-muted-foreground">{props.hint}</p> : null}
        </div>
      </div>
    </div>
  );
}
