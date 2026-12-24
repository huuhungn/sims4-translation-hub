import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getMenuFocusIndex } from '@/lib/workspace-shortcuts';

export type WorkspaceScopeOption = {
  id: string;
  label: string;
  description?: string | null;
  icon?: ReactNode;
};

export function WorkspaceScopeSelect(props: {
  value: string | null;
  options: WorkspaceScopeOption[];
  placeholder: string;
  leadingIcon?: ReactNode;
  disabled?: boolean;
  className?: string;
  onChange: (nextValue: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [menuGeometry, setMenuGeometry] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
  } | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const hasDescriptions = props.options.some((option) => option.description);
  const updateMenuGeometry = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;

    const rect = root.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const gutter = 12;
    const gap = 8;
    const minHeight = 160;
    const preferredMaxHeight = 320;
    // The trigger shows only the label; the menu still has room for the descriptions.
    const desiredWidth = Math.max(rect.width, hasDescriptions ? 420 : 240);
    const width = Math.min(desiredWidth, Math.max(160, viewportWidth - gutter * 2));
    const left = Math.min(Math.max(gutter, rect.left), Math.max(gutter, viewportWidth - width - gutter));
    const spaceBelow = Math.max(0, viewportHeight - rect.bottom - gutter - gap);
    const spaceAbove = Math.max(0, rect.top - gutter - gap);
    const openUp = spaceBelow < minHeight && spaceAbove > spaceBelow;
    const availableHeight = openUp ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(
      Math.min(minHeight, Math.max(96, availableHeight)),
      Math.min(preferredMaxHeight, availableHeight)
    );
    const top = openUp
      ? Math.max(gutter, rect.top - maxHeight - gap)
      : Math.min(rect.bottom + gap, viewportHeight - gutter - maxHeight);

    setMenuGeometry({ top, left, width, maxHeight });
  }, [hasDescriptions]);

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
    const menu = menuRef.current;
    (menu?.querySelector<HTMLElement>('[aria-current]') ?? menu?.querySelector<HTMLElement>('[data-menu-option]'))?.focus();
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
    };
  }, [open, updateMenuGeometry]);

  const selectedOption = useMemo(
    () => props.options.find((option) => option.id === props.value) ?? null,
    [props.options, props.value]
  );

  // The menu is a portal at the end of the page, so arrow keys move inside it and must not reach the list of rows.
  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const options = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-menu-option]')];
    const next = getMenuFocusIndex(event.key, options.indexOf(document.activeElement as HTMLElement), options.length);
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    options[next].focus();
  };

  return (
    <div ref={rootRef} className={cn('relative min-w-[180px]', props.className)}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          if (!props.disabled) {
            updateMenuGeometry();
            setOpen((current) => !current);
          }
        }}
        disabled={props.disabled}
        title={selectedOption?.description ?? undefined}
        aria-haspopup="true"
        aria-expanded={open}
        className={cn(
          'flex h-9 w-full items-center justify-between gap-2 rounded-xl border px-3 py-0 text-left transition-all duration-200',
          props.disabled
            ? 'cursor-not-allowed border-border bg-background/50 text-muted-foreground opacity-70'
            : 'border-border bg-background text-foreground hover:-translate-y-0.5 hover:border-border hover:bg-secondary'
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-foreground/70">
            {selectedOption?.icon ?? props.leadingIcon}
          </div>
          <div className="min-w-0">
            <div className={cn('truncate text-xs font-semibold', !selectedOption && 'text-muted-foreground')}>
              {selectedOption?.label ?? props.placeholder}
            </div>
          </div>
        </div>
        <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
      </button>

      {open && menuGeometry && typeof document !== 'undefined'
        ? createPortal(
        <div
          ref={menuRef}
          onKeyDown={handleMenuKeyDown}
          className="fixed z-[85] overflow-hidden rounded-2xl border border-border bg-background shadow-2xl shadow-foreground/10"
          style={{
            top: menuGeometry.top,
            left: menuGeometry.left,
            width: menuGeometry.width,
            maxHeight: menuGeometry.maxHeight,
          }}
        >
          <div className="overflow-y-auto p-2" style={{ maxHeight: menuGeometry.maxHeight }}>
            {props.options.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border px-3 py-4 text-sm text-muted-foreground">
                Không có lựa chọn nào.
              </div>
            ) : (
              props.options.map((option) => {
                const isSelected = option.id === props.value;

                return (
                  <button
                    key={option.id}
                    type="button"
                    data-menu-option
                    aria-current={isSelected || undefined}
                    onClick={() => {
                      props.onChange(option.id);
                      setOpen(false);
                      triggerRef.current?.focus();
                    }}
                    className={cn(
                      'flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition-all duration-150',
                      isSelected ? 'bg-blue-500/12 text-blue-700' : 'text-foreground/80 hover:bg-secondary'
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-foreground/70">
                        {option.icon ?? props.leadingIcon}
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold">{option.label}</div>
                        {option.description ? (
                          <div className="truncate text-xs text-muted-foreground">{option.description}</div>
                        ) : null}
                      </div>
                    </div>
                    {isSelected ? <Check className="h-4 w-4 shrink-0 text-blue-700" /> : null}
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
