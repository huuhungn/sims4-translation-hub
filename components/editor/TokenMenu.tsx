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
    <div className="absolute left-0 right-0 top-full z-30 mt-3 max-h-72 overflow-y-auto rounded-2xl border border-zinc-800 bg-zinc-950/95 p-2 shadow-2xl shadow-black/40 backdrop-blur">
      <div className="mb-2 px-2 text-[11px] font-bold uppercase tracking-[0.22em] text-zinc-500">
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
                ? 'border border-blue-500/30 bg-blue-500/10 text-blue-100'
                : 'border border-transparent text-zinc-200 hover:bg-zinc-900'
            )}
          >
            <div className="min-w-0">
              <div className="text-sm font-semibold">{item.label}</div>
              {item.hint ? <div className="mt-1 text-xs text-zinc-400">{item.hint}</div> : null}
              {item.group ? <div className="mt-1 text-[11px] uppercase tracking-wide text-zinc-500">{item.group}</div> : null}
            </div>
            <div className="shrink-0 rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 font-mono text-xs text-emerald-300">
              {item.preview}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}
