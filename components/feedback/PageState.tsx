import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

type PageStateTone = 'neutral' | 'danger';

const toneClassNames: Record<PageStateTone, { icon: string; card: string }> = {
  neutral: { icon: 'border-border bg-secondary text-primary', card: 'border-border bg-card' },
  danger: { icon: 'border-rose-400/40 bg-rose-500/10 text-rose-700', card: 'border-rose-400/30 bg-card' },
};

/** Full-page empty, error or not-found message: an icon, a title, one line of help and the next action. */
export function PageState({
  icon: Icon,
  title,
  description,
  tone = 'neutral',
  role,
  children,
}: {
  icon: LucideIcon;
  title: string;
  description: ReactNode;
  tone?: PageStateTone;
  role?: 'alert' | 'status';
  children?: ReactNode;
}) {
  const classes = toneClassNames[tone];
  return (
    <div className="flex min-h-full items-center justify-center p-6" lang="vi">
      <section
        role={role}
        className={cn('w-full max-w-md rounded-2xl border p-8 text-center shadow-sm', classes.card)}
      >
        <div className={cn('mx-auto flex h-14 w-14 items-center justify-center rounded-2xl border', classes.icon)}>
          <Icon className="h-7 w-7" aria-hidden="true" />
        </div>
        <h1 className="mt-4 text-lg font-bold tracking-tight text-foreground">{title}</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{description}</p>
        {children ? <div className="mt-6 flex flex-wrap items-center justify-center gap-3">{children}</div> : null}
      </section>
    </div>
  );
}

export const pageStatePrimaryActionClassName =
  'inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';

export const pageStateSecondaryActionClassName =
  'inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-border bg-card px-4 text-sm font-semibold text-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background';
