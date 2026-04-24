export function AdminPagination(props: {
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
}) {
  return (
    <div className="flex items-center justify-between border-t border-zinc-800 px-5 py-4 text-sm text-zinc-400">
      <button
        type="button"
        onClick={() => props.onPageChange(Math.max(1, props.page - 1))}
        disabled={props.page <= 1}
        className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-zinc-800 px-3 py-2 transition hover:bg-zinc-950 disabled:cursor-not-allowed disabled:opacity-40"
      >
        Prev
      </button>
      <span>
        Page {props.page} / {props.totalPages}
      </span>
      <button
        type="button"
        onClick={() => props.onPageChange(Math.min(props.totalPages, props.page + 1))}
        disabled={props.page >= props.totalPages}
        className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-zinc-800 px-3 py-2 transition hover:bg-zinc-950 disabled:cursor-not-allowed disabled:opacity-40"
      >
        Next
      </button>
    </div>
  );
}
