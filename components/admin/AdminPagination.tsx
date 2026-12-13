export function AdminPagination(props: {
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
}) {
  return (
    <div className="flex items-center justify-between border-t border-border px-5 py-4 text-sm text-muted-foreground">
      <button
        type="button"
        onClick={() => props.onPageChange(Math.max(1, props.page - 1))}
        disabled={props.page <= 1}
        className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
      >
        Trước
      </button>
      <span>
        Trang {props.page} / {props.totalPages}
      </span>
      <button
        type="button"
        onClick={() => props.onPageChange(Math.min(props.totalPages, props.page + 1))}
        disabled={props.page >= props.totalPages}
        className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
      >
        Tiếp
      </button>
    </div>
  );
}
