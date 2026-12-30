'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, Search } from 'lucide-react';
import { buildWorkspaceFocusHref } from '@/lib/workspace-url';

export function JobRowOpenMenu(props: { translationIds: number[] }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const uniqueIds = useMemo(() => [...new Set(props.translationIds)], [props.translationIds]);
  const closeMenu = useCallback(() => {
    setOpen(false);
    setQuery('');
  }, []);
  const filteredIds = useMemo(() => {
    const normalizedQuery = query.trim();
    const matches = normalizedQuery
      ? uniqueIds.filter((translationId) => String(translationId).includes(normalizedQuery))
      : uniqueIds;
    return matches.slice(0, 50);
  }, [query, uniqueIds]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && menuRef.current?.contains(target)) {
        return;
      }
      closeMenu();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeMenu();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [closeMenu, open]);

  if (uniqueIds.length === 0) return null;
  if (uniqueIds.length === 1) {
    return (
      <Link
        href={buildWorkspaceFocusHref({ translationId: uniqueIds[0] })}
        className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-border bg-secondary px-3 py-1.5 text-xs font-bold text-secondary-foreground transition hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ExternalLink className="h-3.5 w-3.5" />
        Không gian dịch
      </Link>
    );
  }

  return (
    <div ref={menuRef} className="relative inline-block text-left">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          if (open) {
            closeMenu();
          } else {
            setOpen(true);
          }
        }}
        className="inline-flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg border border-border bg-secondary px-3 py-1.5 text-xs font-bold text-secondary-foreground transition hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ExternalLink className="h-3.5 w-3.5" />
        Mở dòng…
        <span className="rounded-full border border-border bg-background px-1.5 py-0.5 text-[10px] font-black text-muted-foreground">
          {uniqueIds.length.toLocaleString('vi-VN')}
        </span>
      </button>
      {open ? (
        <div role="menu" className="absolute right-0 z-40 mt-2 w-72 rounded-xl border border-border bg-popover p-3 shadow-xl">
          <label className="flex min-h-10 items-center gap-2 rounded-lg border border-border bg-background px-3 text-xs font-semibold text-muted-foreground">
            <Search className="h-3.5 w-3.5" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Tìm ID bản dịch"
              className="min-w-0 flex-1 bg-transparent py-2 text-foreground outline-none placeholder:text-muted-foreground"
            />
          </label>
          <div className="mt-2 max-h-80 space-y-1 overflow-y-auto pr-1">
            {filteredIds.length > 0 ? (
              filteredIds.map((translationId) => (
                <Link
                  key={translationId}
                  href={buildWorkspaceFocusHref({ translationId })}
                  onClick={closeMenu}
                  className="flex min-h-9 items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs font-bold text-foreground transition hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="font-mono">#{translationId}</span>
                  <ExternalLink className="h-3 w-3 text-muted-foreground" />
                </Link>
              ))
            ) : (
              <div className="rounded-lg border border-border bg-muted px-3 py-3 text-xs font-semibold text-muted-foreground">
                Không có ID dòng nào khớp.
              </div>
            )}
          </div>
          {uniqueIds.length > 50 && !query.trim() ? (
            <div className="mt-2 text-[11px] font-semibold text-muted-foreground">
              Đang hiện 50 dòng đầu. Tìm theo ID để thu hẹp lô.
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
