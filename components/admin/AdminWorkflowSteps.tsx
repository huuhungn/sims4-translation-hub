import { CheckCircle2, Circle, CircleDot, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

export type AdminWorkflowStepState = 'done' | 'current' | 'pending' | 'blocked';

export type AdminWorkflowStep = {
  label: string;
  description?: string;
  state?: AdminWorkflowStepState;
};

const stepClasses: Record<AdminWorkflowStepState, string> = {
  done: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700',
  current: 'border-blue-500/35 bg-blue-500/12 text-blue-700 ring-1 ring-blue-500/20',
  pending: 'border-border bg-muted/45 text-muted-foreground',
  blocked: 'border-rose-500/25 bg-rose-500/10 text-rose-700',
};

function StepIcon({ state }: { state: AdminWorkflowStepState }) {
  if (state === 'done') return <CheckCircle2 className="h-4 w-4" />;
  if (state === 'current') return <CircleDot className="h-4 w-4" />;
  if (state === 'blocked') return <XCircle className="h-4 w-4" />;
  return <Circle className="h-4 w-4" />;
}

export function AdminWorkflowSteps(props: {
  steps: AdminWorkflowStep[];
  className?: string;
}) {
  return (
    <div className={cn('grid gap-2 sm:grid-cols-2 xl:grid-cols-4', props.className)}>
      {props.steps.map((step, index) => {
        const state = step.state ?? 'pending';
        return (
          <div key={`${step.label}-${index}`} className={cn('rounded-xl border px-3 py-3', stepClasses[state])}>
            <div className="flex items-center gap-2 text-xs font-black uppercase tracking-[0.14em]">
              <StepIcon state={state} />
              <span>{index + 1}. {step.label}</span>
            </div>
            {step.description ? (
              <p className="mt-2 text-xs font-medium leading-5 text-current/75">{step.description}</p>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
