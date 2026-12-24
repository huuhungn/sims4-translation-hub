import { Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';

export function AdminSearchInput(props: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  className?: string;
}) {
  return (
    <label
      className={cn(
        props.className ?? 'flex min-w-[320px] items-center gap-3 rounded-xl border border-border bg-background px-4 py-3 text-sm text-foreground',
        'focus-within:border-ring focus-within:ring-2 focus-within:ring-ring'
      )}
    >
      <Search className="h-4 w-4 text-muted-foreground" />
      <input
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
        placeholder={props.placeholder}
        className="w-full bg-transparent text-sm font-semibold text-foreground outline-none placeholder:text-muted-foreground"
      />
      {props.value ? (
        <button
          type="button"
          onClick={() => props.onChange('')}
          className="cursor-pointer rounded-lg p-1 text-muted-foreground transition hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          aria-label="Xóa tìm kiếm"
        >
          <X className="h-4 w-4" />
        </button>
      ) : null}
    </label>
  );
}
