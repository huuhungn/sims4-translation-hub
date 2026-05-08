import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, ShieldAlert, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

type AdminInfoCalloutTone = 'blue' | 'emerald' | 'amber' | 'rose' | 'slate';

const toneClasses: Record<AdminInfoCalloutTone, string> = {
  blue: 'border-blue-500/25 bg-blue-500/10 text-blue-700',
  emerald: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700',
  amber: 'border-amber-500/25 bg-amber-500/10 text-amber-800',
  rose: 'border-rose-500/25 bg-rose-500/10 text-rose-700',
  slate: 'border-border bg-muted/45 text-muted-foreground',
};

const iconToneClasses: Record<AdminInfoCalloutTone, string> = {
  blue: 'text-blue-700',
  emerald: 'text-emerald-700',
  amber: 'text-amber-800',
  rose: 'text-rose-700',
  slate: 'text-muted-foreground',
};

const defaultIcons: Record<AdminInfoCalloutTone, LucideIcon> = {
  blue: Info,
  emerald: CheckCircle2,
  amber: AlertTriangle,
  rose: ShieldAlert,
  slate: Info,
};

export function AdminInfoCallout(props: {
  title: string;
  children: ReactNode;
  tone?: AdminInfoCalloutTone;
  className?: string;
  icon?: LucideIcon;
}) {
  const tone = props.tone ?? 'blue';
  const Icon = props.icon ?? defaultIcons[tone];

  return (
    <section className={cn('rounded-2xl border px-4 py-3 text-sm shadow-sm', toneClasses[tone], props.className)}>
      <div className="flex items-start gap-3">
        <Icon className={cn('mt-0.5 h-5 w-5 shrink-0', iconToneClasses[tone])} />
        <div className="min-w-0">
          <div className="text-xs font-black uppercase tracking-[0.16em] text-current">{props.title}</div>
          <div className="mt-1 text-sm font-medium leading-6 text-current/85">{props.children}</div>
        </div>
      </div>
    </section>
  );
}
