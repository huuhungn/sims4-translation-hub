'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getMenuFocusIndex } from '@/lib/workspace-shortcuts';

export type WorkspacePackMultiSelectOption = {
  id: string;
  label: string;
  description?: string | null;
  icon?: ReactNode;
};

export function WorkspacePackMultiSelect(props: {
  values: string[];
  options: WorkspacePackMultiSelectOption[];
  placeholder: string;
  leadingIcon?: ReactNode;
  disabled?: boolean;
  className?: string;
  onChange: (nextValues: string[]) => void;
  /** Called each time the menu opens, for example to refresh per-pack counts. */
  onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [menuGeometry, setMenuGeometry] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
  } | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const selectedSet = useMemo(() => new Set(props.values), [props.values]);
  const allSelected = props.options.length > 0 && props.values.length === props.options.length;
  const filteredOptions = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return props.options;

    return props.options.filter((option) =>
      `${option.label} ${option.description ?? ''}`.toLowerCase().includes(needle)
    );
  }, [props.options, query]);

  const updateMenuGeometry = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;

    const rect = root.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const gutter = 12;
    const gap = 8;
    const minHeight = 260;
    const preferredMaxHeight = 520;
    const desiredWidth = Math.max(rect.width, 360);
    const width = Math.min(desiredWidth, Math.max(220, viewportWidth - gutter * 2));
    const left = Math.min(Math.max(gutter, rect.left), Math.max(gutter, viewportWidth - width - gutter));
    const spaceBelow = Math.max(0, viewportHeight - rect.bottom - gutter - gap);
    const spaceAbove = Math.max(0, rect.top - gutter - gap);
    const openUp = spaceBelow < minHeight && spaceAbove > spaceBelow;
    const availableHeight = openUp ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(
      Math.min(minHeight, Math.max(140, availableHeight)),
      Math.min(preferredMaxHeight, availableHeight)
    );
    const top = openUp
      ? Math.max(gutter, rect.top - maxHeight - gap)
      : Math.min(rect.bottom + gap, viewportHeight - gutter - maxHeight);

    setMenuGeometry({ top, left, width, maxHeight });
  }, []);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        // Tells the page shortcuts that this Escape is used up.
        event.preventDefault();
        setOpen(false);
        // With the focus on nothing, the next Enter would approve a row.
        triggerRef.current?.focus();
      }
    };
    const handleViewportChange = () => updateMenuGeometry();

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, true);
    updateMenuGeometry();
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
    };
  }, [open, updateMenuGeometry]);

  const summary = useMemo(() => {
    if (props.values.length === 0) return 'Chưa chọn pack nào';
    if (allSelected) return 'Đã chọn mọi pack';
    if (props.values.length === 1) {
      return props.options.find((option) => option.id === props.values[0])?.label ?? props.placeholder;
    }
    return `Đã chọn ${props.values.length} pack`;
  }, [allSelected, props.options, props.placeholder, props.values]);

  const toggleValue = (id: string) => {
    const next = new Set(props.values);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    props.onChange(props.options.map((option) => option.id).filter((optionId) => next.has(optionId)));
  };

  // The menu is a portal at the end of the page, so arrow keys move inside it and must not reach the list of rows.
  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const options = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-menu-option]')];
    const next = getMenuFocusIndex(event.key, options.indexOf(document.activeElement as HTMLElement), options.length);
    if (next === null || (event.target instanceof HTMLInputElement && /^(Home|End)$/.test(event.key))) return;
    event.preventDefault();
    event.stopPropagation();
    options[next].focus();
  };

  return (
    <div ref={rootRef} className={cn('relative min-w-[200px]', props.className)}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          if (!props.disabled) {
            updateMenuGeometry();
            if (!open) props.onOpen?.();
            setOpen((current) => !current);
          }
        }}
        disabled={props.disabled}
        title={allSelected ? 'Nguồn: bản tiếng Anh trong Từ điển, mọi phạm vi pack' : `${props.values.length}/${props.options.length} đang bật`}
        aria-haspopup="true"
        aria-expanded={open}
        className={cn(
          'flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 text-left transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/60',
          props.disabled
            ? 'cursor-not-allowed border-border bg-background/50 text-muted-foreground opacity-70'
            : 'border-border bg-background text-foreground hover:border-blue-500/40 hover:bg-secondary'
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 text-blue-700">{props.leadingIcon}</span>
          <span className="truncate text-xs font-semibold">{summary}</span>
        </div>
        <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
      </button>

      {open && menuGeometry && typeof document !== 'undefined'
        ? createPortal(
        <div
          ref={menuRef}
          onKeyDown={handleMenuKeyDown}
          className="fixed z-[85] flex flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-2xl shadow-black/50"
          style={{
            top: menuGeometry.top,
            left: menuGeometry.left,
            width: menuGeometry.width,
            maxHeight: menuGeometry.maxHeight,
          }}
        >
          <div className="border-b border-border p-3">
            <label className="relative block">
              <span className="sr-only">Tìm pack</span>
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Tìm pack…"
                className="min-h-11 w-full rounded-xl border border-border bg-secondary px-9 py-2 text-sm text-foreground outline-none transition-colors duration-200 placeholder:text-muted-foreground focus:border-blue-500/50"
                autoFocus
              />
              {query ? (
                <button
                  type="button"
                  onClick={(event) => {
                    // This button goes away with the text.
                    event.currentTarget.closest('label')?.querySelector('input')?.focus();
                    setQuery('');
                  }}
                  className="absolute right-2 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  aria-label="Xóa tìm kiếm pack"
                >
                  <X className="h-4 w-4" />
                </button>
              ) : null}
            </label>

            <div className="mt-3 flex items-center gap-2">
              <button
                type="button"
                onClick={() => props.onChange(props.options.map((option) => option.id))}
                className="min-h-10 flex-1 cursor-pointer rounded-xl border border-blue-500/30 bg-blue-500/12 px-3 py-2 text-xs font-bold uppercase tracking-wide text-blue-700 transition-colors hover:bg-blue-500/20"
              >
                Chọn tất cả
              </button>
              <button
                type="button"
                onClick={() => props.onChange([])}
                className="min-h-10 flex-1 cursor-pointer rounded-xl border border-border bg-secondary px-3 py-2 text-xs font-bold uppercase tracking-wide text-foreground/80 transition-colors hover:bg-accent"
              >
                Bỏ chọn tất cả
              </button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {filteredOptions.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border px-3 py-5 text-center text-sm text-muted-foreground">
                Không có pack nào khớp tìm kiếm.
              </div>
            ) : (
              filteredOptions.map((option) => {
                const isSelected = selectedSet.has(option.id);

                return (
                  <button
                    key={option.id}
                    type="button"
                    data-menu-option
                    aria-pressed={isSelected}
                    onClick={() => toggleValue(option.id)}
                    className={cn(
                      'flex min-h-12 w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-3 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/60',
                      isSelected ? 'bg-blue-500/12 text-blue-700' : 'text-foreground/80 hover:bg-secondary'
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-foreground/70">
                        {option.icon}
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold">{option.label}</div>
                        <div className="truncate text-xs text-muted-foreground">{option.description ?? option.id}</div>
                      </div>
                    </div>
                    <span
                      className={cn(
                        'flex h-5 w-5 shrink-0 items-center justify-center rounded-md border',
                        isSelected ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background'
                      )}
                    >
                      {isSelected ? <Check className="h-3.5 w-3.5" /> : null}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>,
        document.body
          )
        : null}
    </div>
  );
}
