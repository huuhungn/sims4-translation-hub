import type { WorkspaceFilter, WorkspaceSourceFilter } from '@/hooks/workspace/useWorkspaceScope';

export const EDITOR_ID = 'admin@sims4.local';
export const quickFilterOptions: WorkspaceFilter[] = ['all', 'not_translated', 'draft', 'ai_suggested', 'needs_review', 'approved'];
export const sourceFilterOptions: WorkspaceSourceFilter[] = [
  'all',
  'changed',
  'missing',
  'new',
  'target_changed',
  'target_candidate_added',
  'target_new',
];
export const EDIT_HISTORY_LIMIT = 500;
export const WORKSPACE_LIST_INCREASE_VIEWPORT_BY = { top: 600, bottom: 1200 };
export const WORKSPACE_LIST_OVERSCAN = { main: 600, reverse: 200 };
export const DRAFT_HISTORY_LIMIT = 100;
export const DRAFT_TYPING_COALESCE_MS = 800;
export const APPROVED_WARNING_EVALUATION_CHUNK_SIZE = 1;
export const APPROVED_WARNING_EVALUATION_ROW_TIMEOUT_MS = 600_000;

export const actionButtonBase =
  'inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-bold transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-50';
export const compactActionButtonBase =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-bold uppercase tracking-wide transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-50';
export const actionButtonVariants = {
  primary:
    'border-emerald-400/40 bg-emerald-500/90 text-white shadow-sm shadow-emerald-950/30 hover:-translate-y-0.5 hover:bg-emerald-400',
  secondary:
    'border-blue-400/30 bg-blue-500/10 text-blue-700 hover:border-blue-300/45 hover:bg-blue-500/18',
  ai:
    'border-indigo-400/35 bg-indigo-500/12 text-indigo-700 hover:border-indigo-300/50 hover:bg-indigo-500/20',
  outline:
    'border-border bg-card text-muted-foreground hover:border-border hover:text-foreground',
  warning:
    'border-amber-400/35 bg-amber-500/12 text-amber-800 hover:bg-amber-500/18',
  destructive:
    'border-rose-500/30 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20',
} as const;
