import Link from 'next/link';
import { diffWords, groupChanges } from '@/components/workspace/source-diff';
import { getPackDisplayName } from '@/lib/sims-reference';
import { buildWorkspaceFocusHref } from '@/lib/workspace-url';
import type { TextChange } from '@/services/activity.service';

/** The stored text writes a line break as the two characters the game uses. */
const lines = (text: string) => text.replace(/\\n/g, '\n');

/** Text changes, newest first: the English source, then the words that left and the words that came. */
export function TextChangeList({ changes }: { changes: TextChange[] }) {
  return (
    <ol className="divide-y divide-border">
      {changes.map((change) => (
        <li key={change.id} className="py-4 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <time className="tabular-nums">{change.at}</time>
            {change.pack ? <span className="font-semibold">{getPackDisplayName(change.pack)}</span> : null}
            <Link
              href={`${buildWorkspaceFocusHref({ translationId: change.translationId })}&focusSource=changes`}
              className="-my-2 ml-auto inline-flex min-h-11 items-center rounded-lg px-2 font-mono font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={`Mở dòng ${change.instanceId} trong Không gian dịch`}
            >
              {change.instanceId}
            </Link>
          </div>
          <p className="mt-1 line-clamp-3 whitespace-pre-wrap wrap-anywhere text-sm text-muted-foreground" lang="en">{lines(change.englishText)}</p>
          <p className="mt-1.5 whitespace-pre-wrap wrap-anywhere text-sm leading-relaxed text-foreground">
            {change.previousText === null
              ? lines(change.text)
              : groupChanges(diffWords(lines(change.previousText), lines(change.text))).map((part, index) =>
                  part.kind === 'removed' ? (
                    <del key={index} className="rounded bg-rose-500/15 px-0.5 text-rose-700 decoration-rose-500/60">{part.text}</del>
                  ) : part.kind === 'added' ? (
                    <ins key={index} className="rounded bg-emerald-500/15 px-0.5 text-emerald-800 no-underline">{part.text}</ins>
                  ) : (
                    <span key={index}>{part.text}</span>
                  ),
                )}
          </p>
        </li>
      ))}
    </ol>
  );
}
