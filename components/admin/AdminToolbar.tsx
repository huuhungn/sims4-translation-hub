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
    <div className={cn('rounded-2xl border border-border bg-card px-5 py-4 shadow-sm', props.className)}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 flex-1 basis-full md:basis-96">
          {props.eyebrow ? (
            <div className="text-xs font-bold uppercase tracking-[0.24em] text-muted-foreground">{props.eyebrow}</div>
          ) : null}
          <h1 className="mt-2 text-3xl font-black tracking-tight text-foreground">{props.title}</h1>
          {props.description ? <p className="mt-2 max-w-3xl text-sm text-muted-foreground">{props.description}</p> : null}
        </div>
        <div className="flex w-full min-w-0 flex-col gap-3 md:w-auto md:flex-row md:flex-wrap md:items-center">
          {props.searchSlot}
          {props.actionsSlot}
        </div>
      </div>
    </div>
  );
}
