import Link from 'next/link';
import { DiffText, gameLines } from '@/components/DiffText';
import { getPackDisplayName } from '@/lib/sims-reference';
import { buildWorkspaceFocusHref } from '@/lib/workspace-url';
import type { TextChange } from '@/services/activity.service';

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
          <p className="mt-1 line-clamp-3 whitespace-pre-wrap wrap-anywhere text-sm text-muted-foreground" lang="en">{gameLines(change.englishText)}</p>
          <p className="mt-1.5 whitespace-pre-wrap wrap-anywhere text-sm leading-relaxed text-foreground">
            {change.previousText === null ? (
              gameLines(change.text)
            ) : (
              <DiffText before={change.previousText} after={change.text} />
            )}
          </p>
        </li>
      ))}
    </ol>
  );
}
