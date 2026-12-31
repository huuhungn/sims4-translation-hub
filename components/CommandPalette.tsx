'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { FileText, LoaderCircle, Search } from 'lucide-react';
import { ModalDialog } from '@/components/admin/ModalDialog';
import { navItems } from '@/components/nav-items';
import type { WorkspaceListItemOf } from '@/contracts/workspace';
import { BEFORE_PALETTE_OPEN_EVENT, matchesQuery, moveHighlight } from '@/lib/command-palette';
import { cn } from '@/lib/utils';
import { buildWorkspaceFocusHref } from '@/lib/workspace-url';

const MIN_SEARCH_LENGTH = 3;
const SEARCH_DELAY_MS = 250;
const MAX_ROWS = 8;

type StringRow = Pick<
  WorkspaceListItemOf<string>,
  'id' | 'translationId' | 'instanceId' | 'sourceText' | 'vietnameseText' | 'sourceScopeKind' | 'sourceScopeKey'
>;
type SearchState = { text: string; rows: StringRow[]; failed: boolean };

/** Ctrl+K: go to a page, or find a string and open it in the workspace. */
export function CommandPalette({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const pathname = usePathname();
  const id = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState('');
  const [highlight, setHighlight] = useState(0);
  const [found, setFound] = useState<SearchState>({ text: '', rows: [], failed: false });

  const text = query.trim();
  const searchable = text.length >= MIN_SEARCH_LENGTH;
  const searching = searchable && found.text !== text;

  useEffect(() => {
    if (!searchable) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ search: text, limit: String(MAX_ROWS), deferCounts: '1' });
        // In the workspace, search the project that is open there; elsewhere the hub searches the game's strings.
        const scope = new URLSearchParams(pathname === '/workspace' ? window.location.search : '');
        for (const key of ['projectId', 'fileId']) {
          const value = scope.get(key);
          if (value) params.set(key, value);
        }
        const response = await fetch(`/api/workspace/strings?${params}`, { signal: controller.signal });
        const body = (await response.json()) as { success: boolean; data?: StringRow[] };
        setFound({ text, rows: body.data ?? [], failed: !response.ok || !body.success });
      } catch {
        if (!controller.signal.aborted) setFound({ text, rows: [], failed: true });
      }
    }, SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text, searchable, pathname]);

  const options = [
    ...navItems
      .filter((item) => matchesQuery(item.name, text))
      .map((item) => ({ key: item.href, href: item.href, icon: item.icon, title: item.name, detail: '', pack: '' })),
    ...(searchable && !searching ? found.rows : []).map((row) => ({
      key: row.id,
      href: `${buildWorkspaceFocusHref(row)}&focusSource=quick_search`,
      icon: FileText,
      title: row.sourceText,
      detail: row.vietnameseText,
      pack: row.sourceScopeKey,
    })),
  ];
  const active = Math.min(highlight, Math.max(0, options.length - 1));

  const open = (href: string) => {
    onClose();
    if (window.dispatchEvent(new Event(BEFORE_PALETTE_OPEN_EVENT, { cancelable: true }))) router.push(href);
  };

  const highlightRow = (index: number) => {
    setHighlight(index);
    listRef.current?.children[index]?.scrollIntoView({ block: 'nearest' });
  };

  const status = searching
    ? 'Đang tìm chuỗi…'
    : searchable && found.failed
      ? 'Không tìm được chuỗi. Thử lại sau.'
      : options.length === 0
        ? 'Không có kết quả.'
        : searchable
          ? `${options.length} kết quả`
          : 'Gõ từ 3 ký tự để tìm cả chuỗi dịch.';

  return (
    <ModalDialog
      labelledBy={`${id}-title`}
      closeOnBackdrop
      onClose={onClose}
      className="mx-auto mt-[12vh] w-[calc(100%-2rem)] max-w-xl overflow-hidden rounded-2xl border border-border bg-popover p-0 text-popover-foreground shadow-2xl backdrop:bg-slate-950/45"
    >
      <h2 id={`${id}-title`} className="sr-only">Tìm nhanh</h2>
      <div className="flex items-center gap-3 border-b border-border px-4">
        {searching ? (
          <LoaderCircle aria-hidden className="h-4 w-4 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none" />
        ) : (
          <Search aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
        )}
        <input
          role="combobox"
          aria-expanded="true"
          aria-controls={`${id}-list`}
          aria-activedescendant={options.length > 0 ? `${id}-${active}` : undefined}
          aria-autocomplete="list"
          aria-label="Tìm trang hoặc chuỗi dịch"
          placeholder="Tìm trang hoặc chuỗi dịch"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            highlightRow(0);
          }}
          onKeyDown={(event) => {
            // Enter and the arrows belong to the input method while a Vietnamese word is being composed.
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              highlightRow(moveHighlight(active, event.key === 'ArrowDown' ? 1 : -1, options.length));
            } else if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && options[active]) {
              event.preventDefault();
              // The dialog is gone before this key reaches the page's own shortcuts.
              event.stopPropagation();
              open(options[active].href);
            }
          }}
          className="h-14 w-full bg-transparent text-base outline-none placeholder:text-muted-foreground"
        />
      </div>
      <ul ref={listRef} id={`${id}-list`} role="listbox" aria-label="Kết quả" className="max-h-[50vh] overflow-y-auto p-2">
        {options.map((option, index) => (
          <li
            key={option.key}
            id={`${id}-${index}`}
            role="option"
            aria-selected={index === active}
            onPointerMove={() => setHighlight(index)}
            onClick={() => open(option.href)}
            className={cn(
              'flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm',
              index === active && 'bg-accent text-accent-foreground'
            )}
          >
            <option.icon aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold">{option.title}</span>
              {option.detail ? <span className="block truncate text-muted-foreground">{option.detail}</span> : null}
            </span>
            {option.pack ? <span className="shrink-0 text-xs text-muted-foreground">{option.pack}</span> : null}
          </li>
        ))}
      </ul>
      <p role="status" className="border-t border-border px-4 py-2.5 text-xs text-muted-foreground">{status}</p>
    </ModalDialog>
  );
}
