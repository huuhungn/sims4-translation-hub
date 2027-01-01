'use client';

import { ChevronRight } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { GameStringUse } from '@/db/schema/gameStringContexts';
import { mayLeavePage } from '@/lib/command-palette';
import { GAME_OBJECT_STRING_LIMIT, type GameObjectString } from '@/lib/game-string-context';
import { findPartner, gameFrameOf, isHeadingField, renderGameText, type GameFrame } from '@/lib/game-text';
import { cn } from '@/lib/utils';
import { buildWorkspaceFocusHref } from '@/lib/workspace-url';

type Gender = 'M' | 'F';

const FRAME_LABEL: Record<GameFrame, string> = {
  moodlet: 'Tâm trạng',
  bubble: 'Bong bóng tương tác',
  choice: 'Nút lựa chọn',
  notification: 'Thông báo',
  card: 'Thẻ thông tin',
};

function GameText({ text, gender }: { text: string; gender: Gender }) {
  return renderGameText(text, gender).map((run, index) => (
    <span
      key={index}
      title={run.sample ? 'Từ ví dụ, trong game là giá trị thật' : undefined}
      className={cn(run.bold && 'font-bold', run.italic && 'italic', run.sample && 'underline decoration-dotted decoration-1 underline-offset-4')}
      style={run.color ? { color: run.color } : undefined}
    >
      {run.text}
    </span>
  ));
}

/** The text in the shape the game gives it. The frames keep the game's own light look in both themes, so stored colours read as they do there. */
function Frame({ frame, heading, body, gender }: { frame: GameFrame; heading: string; body: string; gender: Gender }) {
  const title = heading ? <GameText text={heading} gender={gender} /> : null;
  const content = body ? <GameText text={body} gender={gender} /> : null;
  if (frame === 'bubble' || frame === 'choice') {
    return (
      <div className={cn('game-paper mx-auto w-fit max-w-64 whitespace-pre-wrap wrap-anywhere text-center text-sm font-semibold leading-snug', frame === 'bubble' ? 'rounded-3xl px-5 py-2.5' : 'rounded-lg px-6 py-2.5')}>
        {title ?? content}
      </div>
    );
  }
  return (
    <div className={cn('game-paper mx-auto w-full max-w-sm overflow-hidden rounded-2xl', frame === 'notification' && 'border-l-4 border-l-[#3f9be0]')}>
      {title ? (
        <p className={cn('whitespace-pre-wrap wrap-anywhere px-4 pt-3 text-base font-bold leading-snug', frame === 'moodlet' && 'bg-[#d9f2d0] pb-2.5', !content && 'pb-3')}>{title}</p>
      ) : null}
      {content ? <p className="whitespace-pre-wrap wrap-anywhere px-4 py-3 text-sm leading-relaxed">{content}</p> : null}
    </div>
  );
}

/** The open text as the game draws it, and the other strings of the same game object. */
export function GamePreview({ stringKey, uses, text }: { stringKey: string; uses: GameStringUse[]; text: string }) {
  const [gender, setGender] = useState<Gender>('F');
  const [strings, setStrings] = useState<GameObjectString[]>([]);
  // A use that names its frame says more than a plain card.
  const use = uses.find((entry) => gameFrameOf(entry) !== 'card') ?? uses[0];
  const className = use?.class ?? '';
  const name = use?.name ?? '';

  useEffect(() => {
    if (!className || !name) return;
    const controller = new AbortController();
    // Walking through rows with the arrow keys asks nothing of the server.
    const timer = setTimeout(() => {
      fetch(`/api/workspace/game-object?${new URLSearchParams({ class: className, name })}`, { signal: controller.signal })
        .then((response) => (response.ok ? response.json() : null))
        .then((payload) => setStrings(payload?.data ?? []))
        .catch(() => {});
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [className, name]);

  if (!use || !text) return null;
  const frame = gameFrameOf(use);
  const heading = isHeadingField(use.field);
  const partner = findPartner(use.field, stringKey, strings)?.vietnameseText ?? '';
  const others = strings.filter((entry) => entry.stringKey !== stringKey);
  const changesWithGender = JSON.stringify([text, partner].map((value) => renderGameText(value, 'M'))) !== JSON.stringify([text, partner].map((value) => renderGameText(value, 'F')));

  return (
    <section aria-label="Xem như trong game" className="rounded-2xl border border-border bg-card/90 px-4 py-3 text-sm">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">
          Xem như trong game <span className="normal-case tracking-normal">· {FRAME_LABEL[frame]}</span>
        </h3>
        {changesWithGender ? (
          <div role="group" aria-label="Giới tính của Sim" className="flex rounded-xl border border-border p-0.5">
            {([['F', 'Sim nữ'], ['M', 'Sim nam']] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={gender === value}
                onClick={() => setGender(value)}
                className={cn(
                  'min-h-10 rounded-lg px-3 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  gender === value ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <div className="game-stage mt-2 rounded-xl px-4 py-6">
        <Frame frame={frame} heading={heading ? text : partner} body={heading ? partner : text} gender={gender} />
      </div>
      {others.length > 0 ? (
        <details className="group mt-2">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-lg font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden />
            {strings.length === GAME_OBJECT_STRING_LIMIT ? 'Hơn ' : ''}{others.length} câu khác của cùng đối tượng
          </summary>
          <ul className="max-h-80 divide-y divide-border overflow-y-auto">
            {others.map((entry) => (
              <li key={entry.stringKey}>
                <Link
                  href={buildWorkspaceFocusHref({ translationId: entry.translationId })}
                  onClick={(event) => {
                    if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !mayLeavePage()) event.preventDefault();
                  }}
                  className="block rounded-lg px-2 py-2 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="font-mono text-xs text-muted-foreground">{entry.field}</span>
                  <span className="line-clamp-2 wrap-anywhere text-foreground">{entry.vietnameseText || 'Chưa dịch'}</span>
                  <span className="line-clamp-1 wrap-anywhere text-xs text-muted-foreground" lang="en">{entry.englishText}</span>
                </Link>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
