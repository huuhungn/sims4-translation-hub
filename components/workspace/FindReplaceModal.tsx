'use client';

import { useEffect, useRef } from 'react';
import { Loader2, Search, X } from 'lucide-react';

type FindReplaceModalProps = {
  isOpen: boolean;
  findWhat: string;
  replaceWith: string;
  matchCase: boolean;
  replacing: boolean;
  previewMatches: number;
  onFindWhatChange: (value: string) => void;
  onReplaceWithChange: (value: string) => void;
  onMatchCaseChange: (value: boolean) => void;
  onClose: () => void;
  onReplaceAll: () => void;
};

export function FindReplaceModal(props: FindReplaceModalProps) {
  const {
    isOpen,
    findWhat,
    replaceWith,
    matchCase,
    replacing,
    previewMatches,
    onFindWhatChange,
    onReplaceWithChange,
    onMatchCaseChange,
    onClose,
    onReplaceAll,
  } = props;

  const findInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const timeout = window.setTimeout(() => {
      findInputRef.current?.focus();
      findInputRef.current?.select();
    }, 30);

    return () => window.clearTimeout(timeout);
  }, [isOpen]);

  if (!isOpen) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 px-4 py-6"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="w-full max-w-xl rounded-2xl border border-zinc-800 bg-zinc-900 p-5 shadow-2xl shadow-black/50"
        data-find-replace-modal="true"
        role="dialog"
        aria-modal="true"
        aria-labelledby="workspace-find-replace-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 id="workspace-find-replace-title" className="text-xl font-black tracking-tight text-white">
              Find & Replace
            </h2>
            <p className="mt-1 text-sm text-zinc-400">
              Replace text across currently loaded workspace rows. This action is tracked as one undo step.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={replacing}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-700 bg-zinc-950 text-zinc-300 transition hover:border-zinc-600 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
            aria-label="Close find and replace modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4">
          <label className="space-y-2">
            <span className="text-xs font-semibold uppercase tracking-[0.12em] text-zinc-500">Find what</span>
            <input
              ref={findInputRef}
              value={findWhat}
              onChange={(event) => onFindWhatChange(event.target.value)}
              placeholder="Enter text to find"
              className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 outline-none placeholder:text-zinc-500 focus:border-blue-500/50"
            />
          </label>

          <label className="space-y-2">
            <span className="text-xs font-semibold uppercase tracking-[0.12em] text-zinc-500">Replace with</span>
            <input
              value={replaceWith}
              onChange={(event) => onReplaceWithChange(event.target.value)}
              placeholder="Replacement text"
              className="w-full rounded-xl border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm text-zinc-100 outline-none placeholder:text-zinc-500 focus:border-blue-500/50"
            />
          </label>

          <label className="inline-flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-sm text-zinc-300">
            <input
              type="checkbox"
              checked={matchCase}
              onChange={(event) => onMatchCaseChange(event.target.checked)}
              className="h-4 w-4 rounded border-zinc-700 bg-zinc-900 text-blue-400 focus:ring-blue-400"
            />
            Match case
          </label>

          <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 px-3 py-2 text-xs text-zinc-400">
            {previewMatches > 0
              ? `${previewMatches} match${previewMatches === 1 ? '' : 'es'} will be replaced in currently loaded rows.`
              : 'No matches found in currently loaded rows.'}
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={replacing}
              className="rounded-lg border border-zinc-700 bg-zinc-950 px-4 py-2 text-sm text-zinc-200 transition hover:border-zinc-600 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onReplaceAll}
              disabled={replacing || !findWhat.trim() || previewMatches === 0}
              className="inline-flex items-center gap-2 rounded-lg border border-blue-500/40 bg-blue-500/15 px-4 py-2 text-sm font-semibold text-blue-100 transition hover:border-blue-400/50 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
            >
              {replacing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
              {replacing ? 'Replacing...' : 'Replace All'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
