import type { ReactNode } from 'react';

export function AdminEmptyState(props: {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/50 px-6 py-12 text-center">
      <div className="mx-auto flex max-w-2xl flex-col items-center gap-4">
        {props.icon ? <div className="text-zinc-500">{props.icon}</div> : null}
        <div>
          <h2 className="text-xl font-bold text-zinc-100">{props.title}</h2>
          <p className="mt-2 text-sm leading-relaxed text-zinc-500">{props.description}</p>
        </div>
        {props.action}
      </div>
    </div>
  );
}
