import type { LucideIcon } from 'lucide-react';

export function AdminStatCard(props: {
  title: string;
  value: string | number;
  icon: LucideIcon;
  accentClassName?: string;
}) {
  const Icon = props.icon;
  return (
    <div className="relative overflow-hidden rounded-2xl border border-zinc-200/80 bg-white p-6 shadow-sm transition-all duration-300 hover:-translate-y-1">
      <div className="flex flex-col gap-5">
        <div className="inline-flex h-12 w-12 items-center justify-center rounded-xl border border-zinc-100 bg-zinc-50 shadow-inner">
          <Icon className={`h-6 w-6 ${props.accentClassName ?? 'text-zinc-700'}`} strokeWidth={2} />
        </div>
        <div>
          <h2 className="mb-1.5 text-4xl font-black tracking-tighter text-zinc-900">
            {typeof props.value === 'number' ? props.value.toLocaleString() : props.value}
          </h2>
          <p className="text-xs font-bold uppercase tracking-widest text-zinc-500">{props.title}</p>
        </div>
      </div>
    </div>
  );
}
