import Link from 'next/link';
import type { ReactNode } from 'react';
import { FileText } from 'lucide-react';

interface WorkspaceEmptyAction {
  label: string;
  href?: string;
  onClick?: () => void;
  loading?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  tone?: 'primary' | 'secondary';
}

export function WorkspaceEmptyState(props: {
  title: string;
  description: string;
  icon?: ReactNode;
  detailCard?: ReactNode;
  actions?: WorkspaceEmptyAction[];
}) {
  return (
    <div className="rounded-2xl border border-border bg-card p-10 shadow-2xl shadow-foreground/5">
      <div className="mx-auto flex max-w-2xl flex-col items-center justify-center gap-5 text-center">
        <div className="flex h-20 w-20 items-center justify-center rounded-3xl border border-border bg-card shadow-inner shadow-black/30">
          {props.icon ?? <FileText className="h-10 w-10 text-muted-foreground" />}
        </div>
        <div className="space-y-2">
          <h2 className="text-2xl font-black tracking-tight text-foreground">{props.title}</h2>
          <p className="max-w-xl text-sm leading-relaxed text-muted-foreground">{props.description}</p>
        </div>
        {props.detailCard}
        {props.actions && props.actions.length > 0 ? (
          <div className="flex flex-wrap items-center justify-center gap-3">
            {props.actions.map((action) =>
              action.href ? (
                <Link
                  key={`${action.label}:${action.href}`}
                  href={action.href}
                  className={
                    action.tone === 'secondary'
                      ? 'inline-flex min-h-12 items-center gap-2 rounded-xl border border-border bg-background px-5 py-3 text-sm font-bold text-foreground transition-all duration-200 hover:-translate-y-0.5 hover:border-ring/30 hover:bg-secondary'
                      : 'inline-flex min-h-12 items-center gap-2 rounded-xl border border-badge-blue-border bg-badge-blue px-5 py-3 text-sm font-bold text-badge-blue-foreground transition-all duration-200 hover:-translate-y-0.5 hover:bg-badge-blue/20'
                  }
                >
                  {action.icon}
                  {action.label}
                </Link>
              ) : (
                <button
                  key={action.label}
                  type="button"
                  onClick={action.onClick}
                  disabled={action.disabled || action.loading}
                  className={
                    action.tone === 'secondary'
                      ? 'inline-flex min-h-12 items-center gap-2 rounded-xl border border-border bg-background px-5 py-3 text-sm font-bold text-foreground transition-all duration-200 hover:-translate-y-0.5 hover:border-ring/30 hover:bg-secondary disabled:opacity-50'
                      : 'inline-flex min-h-12 items-center gap-2 rounded-xl border border-badge-blue-border bg-badge-blue px-5 py-3 text-sm font-bold text-badge-blue-foreground transition-all duration-200 hover:-translate-y-0.5 hover:bg-badge-blue/20 disabled:opacity-50'
                  }
                >
                  {action.icon}
                  {action.label}
                </button>
              )
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
