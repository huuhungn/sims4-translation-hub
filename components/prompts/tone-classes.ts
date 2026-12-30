import type { ActionTone, DictionaryMetricTone } from '@/app/prompts/_lib/types';
import { cn } from '@/lib/utils';

export function metricToneTextClass(tone: DictionaryMetricTone): string {
  switch (tone) {
    case 'emerald':
      return 'text-emerald-600';
    case 'amber':
      return 'text-amber-600';
    case 'rose':
      return 'text-rose-600';
    case 'blue':
      return 'text-blue-600';
    case 'sky':
      return 'text-sky-600';
    case 'slate':
    default:
      return 'text-muted-foreground';
  }
}

export function actionButtonClass(tone: ActionTone = 'neutral'): string {
  const base =
    'inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-black uppercase tracking-[0.12em] shadow-sm transition disabled:cursor-not-allowed disabled:opacity-50';

  switch (tone) {
    case 'blue':
      return cn(base, 'border-blue-500/30 bg-blue-500/10 text-blue-700 hover:bg-blue-500/15');
    case 'emerald':
      return cn(base, 'border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700');
    case 'amber':
      return cn(base, 'border-amber-500/30 bg-amber-500/10 text-amber-800 hover:bg-amber-500/15');
    case 'rose':
      return cn(base, 'border-rose-600 bg-rose-600 text-white hover:bg-rose-700');
    case 'purple':
      return cn(base, 'border-purple-500/30 bg-purple-500/10 text-purple-700 hover:bg-purple-500/15');
    case 'cyan':
      return cn(base, 'border-cyan-500/30 bg-cyan-500/10 text-cyan-800 hover:bg-cyan-500/15');
    case 'orange':
      return cn(base, 'border-orange-500/30 bg-orange-500/10 text-orange-800 hover:bg-orange-500/15');
    case 'neutral':
    default:
      return cn(base, 'border-border bg-card text-foreground hover:bg-muted');
  }
}
