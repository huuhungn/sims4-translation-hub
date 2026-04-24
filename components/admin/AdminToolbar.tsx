import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export function AdminToolbar(props: {
  eyebrow?: string;
  title: string;
  description?: string;
  searchSlot?: ReactNode;
  actionsSlot?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('rounded-2xl border border-zinc-800 bg-zinc-900/80 px-5 py-4 shadow-2xl shadow-black/20', props.className)}>
      <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
        <div>
          {props.eyebrow ? (
            <div className="text-xs font-bold uppercase tracking-[0.24em] text-zinc-500">{props.eyebrow}</div>
          ) : null}
          <h1 className="mt-2 text-3xl font-black tracking-tight text-white">{props.title}</h1>
          {props.description ? <p className="mt-2 max-w-3xl text-sm text-zinc-400">{props.description}</p> : null}
        </div>
        <div className="flex flex-col gap-3 md:flex-row md:items-center">
          {props.searchSlot}
          {props.actionsSlot}
        </div>
      </div>
    </div>
  );
}
