import type { ReactNode } from 'react';

export function AdminBulkActionBar(props: {
  count: number;
  children: ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-700/80 bg-zinc-950/80 px-4 py-3 shadow-lg shadow-black/20">
      <div className="rounded-full border border-zinc-700 bg-zinc-900 px-3 py-1 text-sm font-semibold text-zinc-100">
        {props.count} selected
      </div>
      <div className="flex flex-wrap items-center gap-2">{props.children}</div>
    </div>
  );
}
