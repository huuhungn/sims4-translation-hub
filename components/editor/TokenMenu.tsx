'use client';

import React from 'react';
import type { TokenSuggestion } from '@/lib/tokens';
import { cn } from '@/lib/utils';

type TokenMenuProps = {
  items: TokenSuggestion[];
  selectedIndex: number;
  onSelect: (item: TokenSuggestion) => void;
};

export function TokenMenu({ items, selectedIndex, onSelect }: TokenMenuProps) {
  if (items.length === 0) {
    return null;
  }

  return (
    <div className="absolute left-0 right-0 top-full z-30 mt-3 max-h-72 overflow-y-auto rounded-2xl border border-border bg-background/95 p-2 shadow-2xl shadow-foreground/10 backdrop-blur">
      <div className="mb-2 px-2 text-[11px] font-bold uppercase tracking-[0.22em] text-muted-foreground">
        Sims 4 Token Assistant
      </div>
      <div className="space-y-1">
        {items.map((item, index) => (
          <button
            key={item.key}
            type="button"
            onMouseDown={(event) => {
              event.preventDefault();
              onSelect(item);
            }}
            className={cn(
              'flex w-full items-start justify-between gap-3 rounded-xl px-3 py-2 text-left transition',
              index === selectedIndex
                ? 'border border-blue-500/30 bg-blue-500/10 text-blue-700'
                : 'border border-transparent text-foreground/80 hover:bg-secondary'
            )}
          >
            <div className="min-w-0">
              <div className="text-sm font-semibold">{item.label}</div>
              {item.hint ? <div className="mt-1 text-xs text-muted-foreground">{item.hint}</div> : null}
              {item.group ? <div className="mt-1 text-[11px] uppercase tracking-wide text-muted-foreground">{item.group}</div> : null}
            </div>
            <div className="shrink-0 rounded-lg border border-border bg-secondary px-2 py-1 font-mono text-xs text-emerald-700">
              {item.preview}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
