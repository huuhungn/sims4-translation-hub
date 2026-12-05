'use client';

import { useState } from 'react';
import { Loader2, RefreshCcw } from 'lucide-react';
import { WorkspaceConfirmDialog } from '@/components/workspace/WorkspaceConfirmDialog';
import type { ApprovedConsistencyGroup } from '@/lib/approved-consistency';

type ApiEnvelope<T> = { success: boolean; data?: T; error?: { message?: string } };

type PendingApply = { group: ApprovedConsistencyGroup; vietnameseText: string; count: number };

const MAX_PACKS_SHOWN = 4;

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...init });
  const payload = (await response.json().catch(() => null)) as ApiEnvelope<T> | null;
  if (!response.ok || !payload?.success || payload.data === undefined) {
    throw new Error(payload?.error?.message ?? `Request failed (${response.status}).`);
  }
  return payload.data;
}

function formatPacks(packs: string[]): string {
  const shown = packs.slice(0, MAX_PACKS_SHOWN).join(', ');
  return packs.length > MAX_PACKS_SHOWN ? `${shown} +${packs.length - MAX_PACKS_SHOWN}` : shown;
}

export function ApprovedConsistencyPanel({ onApplied }: { onApplied?: () => void }) {
  const [groups, setGroups] = useState<ApprovedConsistencyGroup[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingApply | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await requestJson<{ groups: ApprovedConsistencyGroup[] }>('/api/workspace/approved-consistency');
      setGroups(data.groups);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Failed to check consistency.');
    } finally {
      setLoading(false);
    }
  };

  const apply = async () => {
    if (!pending) return;
    setApplying(true);
    setError(null);
    setNotice(null);
    try {
      const result = await requestJson<{ changedCount: number }>('/api/workspace/approved-consistency', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key: pending.group.key, vietnameseText: pending.vietnameseText }),
      });
      setNotice(`Updated ${result.changedCount} approved row${result.changedCount === 1 ? '' : 's'}.`);
      setPending(null);
      if (result.changedCount > 0) onApplied?.();
      await load();
    } catch (applyError) {
      setPending(null);
      // Rows are applied one by one, so a failure can leave earlier rows already changed.
      onApplied?.();
      await load();
      setError(applyError instanceof Error ? applyError.message : 'Failed to apply the chosen text.');
    } finally {
      setApplying(false);
    }
  };

  return (
    <div className="mt-2 rounded-lg border border-amber-200 bg-white/80 p-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading || applying}
          className="inline-flex items-center gap-1 rounded-md border border-amber-500 bg-white px-2.5 py-1 font-bold text-amber-900 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCcw className="h-3.5 w-3.5" />}
          Check cross-pack consistency
        </button>
        {groups ? (
          <span className="rounded-full border border-amber-300 bg-white px-2 py-0.5 font-bold">
            {groups.length} conflicting English text{groups.length === 1 ? '' : 's'}
          </span>
        ) : null}
        {notice ? <span className="font-bold text-emerald-800">{notice}</span> : null}
      </div>
      {error ? (
        <div className="mt-2 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 font-semibold text-rose-700">{error}</div>
      ) : null}
      {groups && groups.length === 0 ? (
        <div className="mt-2 text-amber-900/80">
          No conflicts: every English text has a single approved Vietnamese translation.
        </div>
      ) : null}
      {groups && groups.length > 0 ? (
        <ul className="mt-2 max-h-72 space-y-2 overflow-y-auto pr-1">
          {groups.map((group) => (
            <li key={group.key} className="rounded-md border border-amber-200 bg-white p-2">
              <div className="truncate font-black text-foreground" title={group.englishText}>
                {group.englishText}
              </div>
              <ul className="mt-1 space-y-1">
                {group.variants.map((variant) => (
                  <li key={variant.vietnameseText} className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="break-words text-foreground">{variant.vietnameseText}</div>
                      <div className="text-[10px] text-muted-foreground">
                        {variant.count} row{variant.count === 1 ? '' : 's'} · {formatPacks(variant.packs)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setPending({ group, vietnameseText: variant.vietnameseText, count: group.totalCount - variant.count })
                      }
                      disabled={applying || loading}
                      className="shrink-0 rounded-md border border-amber-600 bg-amber-600 px-2 py-0.5 font-bold text-white transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      Use for all
                    </button>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      ) : null}
      <WorkspaceConfirmDialog
        isOpen={pending !== null}
        title="Use this translation for all?"
        description={
          pending
            ? `${pending.count} approved row${pending.count === 1 ? '' : 's'} with the same English text will be changed to "${pending.vietnameseText}". Each change is recorded in the version history.`
            : ''
        }
        confirmLabel="Use for all"
        confirming={applying}
        tone="warning"
        onCancel={() => setPending(null)}
        onConfirm={() => void apply()}
      />
    </div>
  );
}
