import type { ReactNode } from 'react';

export function AdminBulkActionBar(props: {
  count: number;
  children: ReactNode;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-muted px-4 py-3 shadow-sm">
      <div className="rounded-full border border-border bg-card px-3 py-1 text-sm font-semibold text-foreground">
        {props.count} selected
      </div>
      <div className="flex flex-wrap items-center gap-2">{props.children}</div>
    </div>
  );
}
