'use client';

import { useState } from 'react';
import { Loader2, RefreshCcw } from 'lucide-react';
import { WorkspaceConfirmDialog } from '@/components/workspace/WorkspaceConfirmDialog';
import {
  appendDismissalId,
  approvedConsistencyDismissalId,
  listWithDismissalReset,
  parseDismissalIds,
  type ApprovedConsistencyCheck,
  type ApprovedConsistencyGroup,
} from '@/lib/approved-consistency';

type ApiEnvelope<T> = { success: boolean; data?: T; error?: { message?: string } };

type ConsistencyListing = {
  groups: ApprovedConsistencyGroup[];
  dismissedGroups: ApprovedConsistencyGroup[];
  visibleTotal: number;
  dismissedTotal: number;
};

type PendingApply = { group: ApprovedConsistencyGroup; vietnameseText: string; count: number };

const MAX_PACKS_SHOWN = 4;
const FOCUS_RING =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400/60 focus-visible:ring-offset-1';

// Each check has its own storage key, so the dismissals of one never touch the other.
const CHECKS = {
  inconsistent: {
    tab: 'Một bản gốc, nhiều bản dịch',
    dismissedKey: 'sims4hub-approved-consistency-dismissed',
    run: 'Kiểm tra nhất quán giữa các pack',
    found: 'bản tiếng Anh bị xung đột',
    dismissedFound: 'bản tiếng Anh xung đột đã bỏ qua',
    none: 'Không có xung đột: mỗi bản tiếng Anh chỉ có một bản dịch tiếng Việt đã duyệt.',
    allDismissed: 'Mọi xung đột đã được bỏ qua.',
    dismiss: 'Bỏ qua xung đột cho',
    restore: 'Khôi phục xung đột đã bỏ qua cho',
  },
  reused: {
    tab: 'Một bản dịch, nhiều bản gốc',
    dismissedKey: 'sims4hub-approved-reused-dismissed',
    run: 'Tìm bản dịch dùng cho nhiều bản tiếng Anh',
    found: 'bản dịch dùng cho nhiều bản tiếng Anh',
    dismissedFound: 'bản dịch dùng lại đã bỏ qua',
    none: 'Không có bản dịch nào từ 3 từ trở lên dùng cho nhiều bản tiếng Anh khác nhau.',
    allDismissed: 'Mọi bản dịch dùng lại đã được bỏ qua.',
    dismiss: 'Bỏ qua bản dịch dùng lại',
    restore: 'Khôi phục bản dịch dùng lại đã bỏ qua',
  },
} as const satisfies Record<ApprovedConsistencyCheck, Record<string, string>>;

/** Dismissal ids (newest last) live in this browser only; anything that is not an array of valid ids is dropped. */
function readDismissed(storageKey: string): string[] {
  try {
    return parseDismissalIds(JSON.parse(localStorage.getItem(storageKey) ?? '[]'));
  } catch {
    return [];
  }
}

function writeDismissed(storageKey: string, dismissed: string[]) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(dismissed));
  } catch {
    // Storage blocked or full: the dismissal still applies until the page reloads.
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...init });
  const payload = (await response.json().catch(() => null)) as ApiEnvelope<T> | null;
  if (!response.ok || !payload?.success || payload.data === undefined) {
    throw Object.assign(new Error(payload?.error?.message ?? `Yêu cầu thất bại (${response.status}).`), {
      status: response.status,
    });
  }
  return payload.data;
}

function formatPacks(packs: string[]): string {
  const shown = packs.slice(0, MAX_PACKS_SHOWN).join(', ');
  return packs.length > MAX_PACKS_SHOWN ? `${shown} +${packs.length - MAX_PACKS_SHOWN}` : shown;
}

/** Both checks of approved rows. The hidden tab stays mounted, so its result is still there on return. */
export function ApprovedConsistencyPanel(props: { onApplied?: () => void; onOpenRow: (translationId: number) => void }) {
  const [active, setActive] = useState<ApprovedConsistencyCheck>('inconsistent');
  const checks = ['inconsistent', 'reused'] as const;
  // An apply rewrites approved texts, so a listing of the reused check is out of date: the new key clears it.
  const [applied, setApplied] = useState(0);
  const onApplied = () => {
    setApplied((count) => count + 1);
    props.onApplied?.();
  };

  return (
    <div className="mt-2 rounded-lg border border-amber-200 bg-white/80 p-2">
      <div className="mb-2 flex flex-wrap gap-1.5" role="tablist" aria-label="Kiểu kiểm tra bản đã duyệt">
        {checks.map((check) => (
          <button
            key={check}
            type="button"
            role="tab"
            id={`approved-${check}-tab`}
            aria-selected={active === check}
            aria-controls={`approved-${check}-panel`}
            onClick={() => setActive(check)}
            className={`rounded-md border border-amber-300 bg-white px-2 py-0.5 font-bold text-amber-950 transition hover:bg-amber-100 aria-selected:border-amber-600 aria-selected:bg-amber-100 ${FOCUS_RING}`}
          >
            {CHECKS[check].tab}
          </button>
        ))}
      </div>
      {checks.map((check) => (
        <div key={check} role="tabpanel" id={`approved-${check}-panel`} aria-labelledby={`approved-${check}-tab`} hidden={active !== check}>
          <ConsistencyCheck
            key={check === 'reused' ? applied : undefined}
            check={check}
            onApplied={onApplied}
            onOpenRow={props.onOpenRow}
          />
        </div>
      ))}
    </div>
  );
}

function ConsistencyCheck({
  check,
  onApplied,
  onOpenRow,
}: {
  check: ApprovedConsistencyCheck;
  onApplied?: () => void;
  onOpenRow: (translationId: number) => void;
}) {
  const text = CHECKS[check];
  const [result, setResult] = useState<ConsistencyListing | null>(null);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingApply | null>(null);
  const [dismissedIds, setDismissedIds] = useState<string[]>(() => readDismissed(text.dismissedKey));
  const [showDismissed, setShowDismissed] = useState(false);

  const dismissedKeys = new Set(result?.dismissedGroups.map((group) => group.key));
  const listed = result ? (showDismissed ? [...result.groups, ...result.dismissedGroups] : result.groups) : [];

  const fetchListing = (dismissals: string[]) =>
    requestJson<ConsistencyListing>('/api/workspace/approved-consistency/list', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(check === 'reused' ? { dismissed: dismissals, check } : { dismissed: dismissals }),
    });

  const load = async (dismissals: string[] = dismissedIds) => {
    setLoading(true);
    setError(null);
    try {
      // The server drops dismissed groups before its cap, so they never hide later conflicts.
      setResult(
        await listWithDismissalReset(dismissals, fetchListing, () => {
          setDismissedIds([]);
          writeDismissed(text.dismissedKey, []);
        })
      );
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Không kiểm tra được độ nhất quán.');
    } finally {
      setLoading(false);
    }
  };

  const updateDismissed = (next: string[]) => {
    setDismissedIds(next);
    writeDismissed(text.dismissedKey, next);
    void load(next);
  };

  const dismiss = (group: ApprovedConsistencyGroup) => {
    updateDismissed(appendDismissalId(dismissedIds, approvedConsistencyDismissalId(group)));
  };

  const restore = (group: ApprovedConsistencyGroup) => {
    const id = approvedConsistencyDismissalId(group);
    updateDismissed(dismissedIds.filter((existing) => existing !== id));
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
      setNotice(`Đã cập nhật ${result.changedCount} dòng đã duyệt.`);
      setPending(null);
      if (result.changedCount > 0) onApplied?.();
      await load();
    } catch (applyError) {
      setPending(null);
      // Rows are applied one by one, so a failure can leave earlier rows already changed.
      onApplied?.();
      await load();
      setError(applyError instanceof Error ? applyError.message : 'Không áp dụng được bản dịch đã chọn.');
    } finally {
      setApplying(false);
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading || applying}
          className="inline-flex items-center gap-1 rounded-md border border-amber-500 bg-white px-2.5 py-1 font-bold text-amber-900 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCcw className="h-3.5 w-3.5" />}
          {text.run}
        </button>
        {result ? (
          <span className="rounded-full border border-amber-300 bg-white px-2 py-0.5 font-bold">
            {result.visibleTotal > result.groups.length
              ? `Đang hiện ${result.groups.length} / ${result.visibleTotal}`
              : `${result.visibleTotal} ${text.found}`}
          </span>
        ) : null}
        {result && result.dismissedTotal > 0 ? (
          <button
            type="button"
            onClick={() => setShowDismissed((value) => !value)}
            aria-pressed={showDismissed}
            aria-label={`${showDismissed ? 'Ẩn' : 'Hiện'} ${result.dismissedTotal} ${text.dismissedFound}`}
            className={`rounded-full border border-amber-300 bg-white px-2 py-0.5 font-bold text-amber-900 transition hover:bg-amber-100 ${FOCUS_RING}`}
          >
            {result.dismissedTotal} đã bỏ qua · {showDismissed ? 'Ẩn' : 'Hiện'}
          </button>
        ) : null}
        {notice ? <span className="font-bold text-emerald-800">{notice}</span> : null}
      </div>
      {error ? (
        <div className="mt-2 rounded-md border border-rose-200 bg-rose-50 px-2 py-1 font-semibold text-rose-700">{error}</div>
      ) : null}
      {result && result.visibleTotal === 0 && result.dismissedTotal === 0 ? (
        <div className="mt-2 text-amber-900/80">{text.none}</div>
      ) : null}
      {result && result.visibleTotal === 0 && result.dismissedTotal > 0 && !showDismissed ? (
        <div className="mt-2 text-amber-900/80">{text.allDismissed}</div>
      ) : null}
      {listed.length > 0 ? (
        <ul className="mt-2 max-h-72 space-y-2 overflow-y-auto pr-1">
          {listed.map((group) => (
            <li
              key={group.key}
              className={`rounded-md border border-amber-200 bg-white p-2 ${dismissedKeys.has(group.key) ? 'opacity-70' : ''}`}
            >
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1 truncate font-black text-foreground" title={group.englishText}>
                  {group.englishText}
                </div>
                {dismissedKeys.has(group.key) ? (
                  <button
                    type="button"
                    onClick={() => restore(group)}
                    disabled={applying || loading}
                    aria-label={`${text.restore} ${group.englishText}`}
                    className={`shrink-0 rounded-md border border-amber-500 bg-white px-2 py-0.5 font-bold text-amber-900 transition hover:bg-amber-100 ${FOCUS_RING}`}
                  >
                    Khôi phục
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => dismiss(group)}
                    disabled={applying || loading}
                    aria-label={`${text.dismiss} ${group.englishText}`}
                    className={`shrink-0 rounded-md border border-amber-500 bg-white px-2 py-0.5 font-bold text-amber-900 transition hover:bg-amber-100 ${FOCUS_RING}`}
                  >
                    Bỏ qua
                  </button>
                )}
              </div>
              <ul className="mt-1 space-y-1">
                {group.variants.map((variant) => (
                  <li key={variant.vietnameseText} className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="break-words text-foreground">{variant.vietnameseText}</div>
                      <div className="text-[10px] text-muted-foreground">
                        {variant.count} dòng · {formatPacks(variant.packs)}
                      </div>
                      {check === 'reused' ? (
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          {variant.translationIds.map((id) => (
                            <button
                              key={id}
                              type="button"
                              onClick={() => onOpenRow(id)}
                              aria-label={`Mở dòng ${id}`}
                              className={`rounded border border-amber-300 bg-white px-1.5 py-0.5 font-bold text-amber-950 transition hover:bg-amber-100 ${FOCUS_RING}`}
                            >
                              #{id}
                            </button>
                          ))}
                          {variant.count > variant.translationIds.length ? (
                            <span>+{variant.count - variant.translationIds.length} dòng</span>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                    {/* The reused check is for review only: rewriting approved text needs its own decision. */}
                    {check === 'inconsistent' ? (
                      <button
                        type="button"
                        onClick={() =>
                          setPending({ group, vietnameseText: variant.vietnameseText, count: group.totalCount - variant.count })
                        }
                        disabled={applying || loading}
                        className="shrink-0 rounded-md border border-amber-600 bg-amber-600 px-2 py-0.5 font-bold text-white transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        Dùng cho tất cả
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      ) : null}
      <WorkspaceConfirmDialog
        isOpen={pending !== null}
        title="Dùng bản dịch này cho tất cả?"
        description={
          pending
            ? `${pending.count} dòng đã duyệt có cùng bản tiếng Anh sẽ được đổi thành "${pending.vietnameseText}". Mỗi thay đổi đều được ghi vào lịch sử phiên bản.`
            : ''
        }
        confirmLabel="Dùng cho tất cả"
        confirming={applying}
        tone="warning"
        onCancel={() => setPending(null)}
        onConfirm={() => void apply()}
      />
    </>
  );
}
