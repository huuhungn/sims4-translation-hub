'use client';

import { formatDetailValue } from '../_lib/job-format';

export function JobDetailPanel(props: { title: string; value: unknown }) {
  return (
    <div className="rounded-lg border border-border bg-background p-3">
      <div className="text-xs font-black uppercase tracking-[0.16em] text-muted-foreground">{props.title}</div>
      <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-words text-xs leading-5 text-foreground/80">
        {formatDetailValue(props.value)}
      </pre>
    </div>
  );
}
