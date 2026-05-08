import type { ReactNode } from 'react';

export function AdminEmptyState(props: {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-border bg-muted/50 px-6 py-12 text-center">
      <div className="mx-auto flex max-w-2xl flex-col items-center gap-4">
        {props.icon ? <div className="text-muted-foreground">{props.icon}</div> : null}
        <div>
          <h2 className="text-xl font-bold text-foreground">{props.title}</h2>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{props.description}</p>
        </div>
        {props.action}
      </div>
    </div>
  );
}
