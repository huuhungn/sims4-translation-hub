import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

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
  onChange: (nextValue: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [open]);

  const selectedOption = useMemo(
    () => props.options.find((option) => option.id === props.value) ?? null,
    [props.options, props.value]
  );

  return (
    <div ref={rootRef} className="relative min-w-[220px]">
      <button
        type="button"
        onClick={() => {
          if (!props.disabled) {
            setOpen((current) => !current);
          }
        }}
        disabled={props.disabled}
        className={cn(
          'flex w-full items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left transition-all duration-200',
          props.disabled
            ? 'cursor-not-allowed border-zinc-800 bg-zinc-950/50 text-zinc-500 opacity-70'
            : 'border-zinc-800 bg-zinc-950 text-zinc-100 hover:-translate-y-0.5 hover:border-zinc-700 hover:bg-zinc-900'
        )}
      >
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-zinc-800 bg-zinc-900/80 text-zinc-300">
            {selectedOption?.icon ?? props.leadingIcon}
          </div>
          <div className="min-w-0">
            <div className={cn('truncate text-sm font-semibold', !selectedOption && 'text-zinc-400')}>
              {selectedOption?.label ?? props.placeholder}
            </div>
            <div className="truncate text-xs text-zinc-500">
              {selectedOption?.description ?? 'Select workspace scope'}
            </div>
          </div>
        </div>
        <ChevronDown className={cn('h-4 w-4 shrink-0 text-zinc-500 transition-transform', open && 'rotate-180')} />
      </button>

      {open ? (
        <div className="absolute left-0 right-0 z-40 mt-2 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl shadow-black/40">
          <div className="max-h-80 overflow-y-auto p-2">
            {props.options.length === 0 ? (
              <div className="rounded-xl border border-dashed border-zinc-800 px-3 py-4 text-sm text-zinc-500">
                No options available.
              </div>
            ) : (
              props.options.map((option) => {
                const isSelected = option.id === props.value;

                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => {
                      props.onChange(option.id);
                      setOpen(false);
                    }}
                    className={cn(
                      'flex w-full items-center justify-between gap-3 rounded-xl px-3 py-3 text-left transition-all duration-150',
                      isSelected ? 'bg-blue-500/12 text-blue-100' : 'text-zinc-200 hover:bg-zinc-900'
                    )}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900/80 text-zinc-300">
                        {option.icon ?? props.leadingIcon}
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold">{option.label}</div>
                        <div className="truncate text-xs text-zinc-500">{option.description ?? 'Workspace option'}</div>
                      </div>
                    </div>
                    {isSelected ? <Check className="h-4 w-4 shrink-0 text-blue-300" /> : null}
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
