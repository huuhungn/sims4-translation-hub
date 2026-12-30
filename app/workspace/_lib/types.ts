import type { WorkspaceFilter } from '@/hooks/workspace/useWorkspaceScope';

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';
export type InsightTab = 'glossary' | 'memory';
export type ProgressToastState = {
  visible: boolean;
  total: number;
  completed: number;
  active: number;
  pending: number;
  failed: number;
  trackedIds: string[];
  hasSeenQueue: boolean;
};

export type QueueCompletionTask = {
  translationId: number;
  taskKind: 'generation' | 'evaluation' | 'batch_translate' | 'unknown';
  state: 'queued' | 'generating' | 'failed' | 'completed';
  suggestionId: number | null;
  jobId: string | null;
};

export type WorkspaceBulkDeleteScope = {
  scope: 'all';
  filters: { fileId?: string; status?: WorkspaceFilter; search?: string };
};

export type WorkspaceConfirmDialogState =
  | {
      action: 'delete-suggestion';
      suggestionId: number;
      title: string;
      description: string;
      confirmLabel: string;
      tone?: 'danger' | 'warning';
    }
  | {
      action: 'delete-translation';
      rowId: string;
      translationId: number | null;
      /** The server refuses to delete a protected row, so the dialog only explains it. */
      refused: boolean;
      title: string;
      description: string;
      confirmLabel: string;
      tone?: 'danger' | 'warning';
    }
  | {
      action: 'cancel-remaining';
      title: string;
      description: string;
      confirmLabel: string;
      tone?: 'danger' | 'warning';
    }
  | {
      action: 'bulk-delete';
      /** What the person confirms: listed rows, or a whole scope with the token the server issued for it. */
      request: { ids: number[] } | (WorkspaceBulkDeleteScope & { confirmationToken: string });
      title: string;
      description: string;
      confirmLabel: string;
      tone?: 'danger' | 'warning';
    }
  | {
      action: 'bulk-ai';
      operation: 'batch_translate' | 'evaluate' | 'evaluate_approve';
      title: string;
      description: string;
      confirmLabel: string;
      tone?: 'danger' | 'warning';
    }
  | null;

export type WorkspaceTextChange = {
  id: string;
  previous: string;
  next: string;
};

export type WorkspaceEditOperation = {
  label: 'edit' | 'candidate' | 'bulk_replace';
  changes: WorkspaceTextChange[];
};

export type DraftSelectionRange = {
  start: number;
  end: number;
};

export type DraftHistoryEntry = {
  previous: string;
  next: string;
  previousSelection: DraftSelectionRange;
  nextSelection: DraftSelectionRange;
  reason: 'typing' | 'insert' | 'clear' | 'paste' | 'replace' | 'sync';
  timestamp: number;
};
