import { AlertCircle, RefreshCcw } from 'lucide-react';
import { AdminEmptyState } from './AdminEmptyState';

/** Shown instead of an empty state when the list could not be loaded: nobody knows yet whether it is empty. */
export function AdminLoadFailedState(props: { title: string; onRetry: () => void }) {
  return (
    <AdminEmptyState
      icon={<AlertCircle className="h-8 w-8" />}
      title={props.title}
      description="Chưa biết danh sách có dữ liệu hay không. Hãy thử tải lại."
      action={
        <button
          type="button"
          onClick={props.onRetry}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-4 text-sm font-semibold text-foreground transition-colors hover:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <RefreshCcw className="h-4 w-4" />
          Tải lại
        </button>
      }
    />
  );
}
