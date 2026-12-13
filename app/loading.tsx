import { Loader2 } from 'lucide-react';

export default function RouteLoading() {
  return (
    <div className="flex min-h-full items-center justify-center p-6" role="status" lang="vi">
      <span className="inline-flex items-center gap-2 text-sm font-medium text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" />
        Đang tải…
      </span>
    </div>
  );
}
