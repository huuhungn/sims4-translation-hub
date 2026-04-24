import type { ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { AdminEmptyState } from './AdminEmptyState';

export function AdminTableShell(props: {
  title: string;
  subtitle?: string;
  countLabel?: string;
  countValue?: string | number;
  loading?: boolean;
  empty?: boolean;
  emptyState?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-zinc-800 bg-zinc-900/80 shadow-2xl shadow-black/20">
      <div className="border-b border-zinc-800 px-5 py-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-bold uppercase tracking-[0.22em] text-zinc-500">{props.title}</div>
            {props.subtitle ? <div className="mt-1 text-sm font-semibold text-zinc-200">{props.subtitle}</div> : null}
          </div>
          {props.countLabel ? (
            <div className="rounded-full border border-zinc-800 bg-zinc-950 px-3 py-1 text-xs font-semibold text-zinc-400">
              {props.countValue} {props.countLabel}
            </div>
          ) : null}
        </div>
      </div>

      {props.loading ? (
        <div className="px-5 py-10 text-center text-zinc-400">
          <span className="inline-flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading...
          </span>
        </div>
      ) : props.empty ? (
        <div className="p-5">{props.emptyState ?? <AdminEmptyState title="No results" description="No records match the current filters." />}</div>
      ) : (
        <>
          {props.children}
          {props.footer}
        </>
      )}
    </section>
  );
}
