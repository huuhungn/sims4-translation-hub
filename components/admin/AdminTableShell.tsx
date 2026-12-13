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
    <section className="rounded-2xl border border-border bg-card shadow-sm">
      <div className="border-b border-border px-5 py-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">{props.title}</div>
            {props.subtitle ? <div className="mt-1 text-sm font-semibold text-card-foreground">{props.subtitle}</div> : null}
          </div>
          {props.countLabel ? (
            <div className="rounded-full border border-border bg-muted px-3 py-1 text-xs font-semibold text-muted-foreground">
              {props.countValue} {props.countLabel}
            </div>
          ) : null}
        </div>
      </div>

      {props.loading ? (
        <div className="px-5 py-10 text-center text-muted-foreground">
          <span className="inline-flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            Đang tải…
          </span>
        </div>
      ) : props.empty ? (
        <div className="p-5">{props.emptyState ?? <AdminEmptyState title="Không có kết quả" description="Không có mục nào khớp bộ lọc hiện tại." />}</div>
      ) : (
        <>
          {props.children}
          {props.footer}
        </>
      )}
    </section>
  );
}
