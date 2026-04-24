'use client';

import React from 'react';
import { motion } from 'framer-motion';
import { Copy, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getPackDisplayName } from '@/lib/sims-reference';
import type { TranslationStatus } from '@/types';
import { StatusIcon } from './StatusIcon';

type WorkspaceRowItem = {
  id: string;
  translationId: number | null;
  sourceText: string;
  translatedText: string;
  instanceId: string;
  dlcTag: string;
  stringKey: string | null;
  englishText: string;
  vietnameseText: string;
  aiSuggestion: string | null;
  status: TranslationStatus;
  version: number;
};

type WorkspaceListRowProps = {
  item: WorkspaceRowItem;
  index: number;
  isActive: boolean;
  isSelected: boolean;
  isProcessing: boolean;
  hasSuggestions: boolean;
  isUnsaved: boolean;
  onRowSelect: (event: React.MouseEvent<HTMLElement>, id: string, index: number) => void;
  onRowToggleSelect: (id: string, index: number) => void;
  onCopyInstanceId: (instanceId: string) => void;
};

export const WorkspaceListRow = React.memo(function WorkspaceListRow(props: WorkspaceListRowProps) {
  const {
    item,
    index,
    isActive,
    isSelected,
    isProcessing,
    hasSuggestions,
    isUnsaved,
    onRowSelect,
    onRowToggleSelect,
    onCopyInstanceId,
  } = props;
  const packLabel = getPackDisplayName(item.dlcTag) || item.dlcTag || 'BASE_GAME';
  const accentClassName =
    item.status === 'approved'
      ? 'bg-emerald-300'
      : isProcessing
        ? 'bg-fuchsia-300'
        : hasSuggestions || item.status === 'ai_translated'
          ? 'bg-sky-300'
          : item.status === 'human_edited'
            ? 'bg-amber-300'
            : 'bg-zinc-600';

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.18, ease: 'easeOut' }}
    >
      <motion.button
        layout
        type="button"
        onClick={(event) => onRowSelect(event, item.id, index)}
        className={cn(
          'relative w-full overflow-hidden rounded-2xl border px-3 py-3 text-left transition-all duration-200',
          isActive
            ? 'border-blue-400/60 bg-blue-500/16 shadow-xl shadow-blue-500/15 ring-1 ring-blue-400/35'
            : 'border-zinc-800 bg-zinc-950/80 hover:border-zinc-700 hover:bg-zinc-900',
          isProcessing && 'opacity-85'
        )}
      >
        <span
          className={cn(
            'absolute inset-y-1 left-0 w-1 rounded-r-full transition-all duration-200',
            isActive ? 'bg-blue-300/90' : accentClassName
          )}
        />

        {isProcessing ? (
          <div className="pointer-events-none absolute inset-x-0 top-0 h-1 overflow-hidden bg-white/5">
            <motion.div
              className="h-full bg-gradient-to-r from-fuchsia-400 via-sky-400 to-emerald-400"
              animate={{ x: ['-110%', '110%'] }}
              transition={{ duration: 1.4, repeat: Infinity, ease: 'linear' }}
            />
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <label
              className={cn('mt-1', isProcessing && 'cursor-not-allowed opacity-60')}
              onClick={(event) => {
                event.stopPropagation();
              }}
            >
              <input
                type="checkbox"
                checked={isSelected}
                disabled={isProcessing}
                onChange={() => onRowToggleSelect(item.id, index)}
                className="h-4 w-4 cursor-pointer rounded border-zinc-700 bg-zinc-900 text-blue-400 focus:ring-blue-400 disabled:cursor-not-allowed disabled:opacity-60"
              />
            </label>
            <StatusIcon status={item.status ?? 'pending'} className="mt-0.5 shrink-0" />
            <div className="min-w-0">
              <div className="group/instance flex items-center gap-2 truncate font-mono text-xs text-zinc-500">
                <span className="truncate">{item.stringKey || item.instanceId}</span>
                <span className="rounded-full border border-zinc-700 bg-zinc-900 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-zinc-300">
                  {packLabel}
                </span>
                <button
                  type="button"
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    onCopyInstanceId(item.instanceId);
                  }}
                  className="copy-trigger opacity-0 transition-opacity group-hover/instance:opacity-100 text-zinc-400 hover:text-zinc-100"
                  aria-label={`Copy instance id ${item.instanceId}`}
                  title="Copy Instance ID"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="mt-1 line-clamp-2 text-sm font-semibold text-zinc-100">
                {item.sourceText || item.englishText || ''}
              </div>
            </div>
          </div>
          <motion.span
            layout
            className="inline-flex items-center gap-2 rounded-full border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-zinc-300"
          >
            {isProcessing ? (
              <motion.span
                className="inline-flex items-center gap-1.5 rounded-full border border-fuchsia-300/40 bg-fuchsia-300/15 px-2 py-0.5 text-[10px] text-fuchsia-100"
                animate={{ scale: [1, 1.08, 1] }}
                transition={{ duration: 1.35, repeat: Infinity, ease: 'easeInOut' }}
              >
                <Loader2 className="h-3 w-3 animate-spin" />
                Translating...
              </motion.span>
            ) : null}
            {!isProcessing && hasSuggestions ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-300/40 bg-sky-300/15 px-2 py-0.5 text-[10px] text-sky-100">
                Has Suggestions
              </span>
            ) : null}
            {isUnsaved ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/40 bg-amber-300/15 px-2 py-0.5 text-[10px] text-amber-100">
                Unsaved
              </span>
            ) : null}
            {item.status || 'pending'}
          </motion.span>
        </div>

        <div className="mt-3 flex items-center justify-between gap-3 text-xs text-zinc-500">
          <span className="truncate">{item.translatedText || item.vietnameseText || item.aiSuggestion || 'No translation yet'}</span>
          <span>v{item.version}</span>
        </div>
      </motion.button>
    </motion.div>
  );
});
