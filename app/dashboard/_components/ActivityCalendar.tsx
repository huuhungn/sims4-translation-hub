import Link from 'next/link';
import { buildCalendar, formatDay, type CalendarDay } from '@/lib/activity-calendar';
import { formatNumber } from '@/lib/format-number';
import { cn } from '@/lib/utils';

const WEEKDAYS = ['T2', '', 'T4', '', 'T6', '', 'CN'];
const CELL = 'block aspect-square w-full rounded-[3px]';

function Cell({ entry, tipOnLeft }: { entry: CalendarDay; tipOnLeft: boolean }) {
  // A day without edits has nothing to open, so it stays out of the tab order.
  if (entry.count === 0) return <span className={cn(CELL, 'heat-0')} title={`${formatDay(entry.day)}: không có lượt sửa`} />;
  const label = `${formatDay(entry.day)}: ${formatNumber(entry.count)} lượt sửa`;
  return (
    <Link
      href={`/changes?from=${entry.day}&to=${entry.day}`}
      prefetch={false}
      aria-label={label}
      className={cn(CELL, `heat-${entry.level}`, 'group relative transition-transform duration-150 hover:z-10 hover:scale-125 focus-visible:z-10 focus-visible:scale-125 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring motion-reduce:transition-none')}
    >
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute bottom-full z-20 mb-1.5 hidden scale-80 whitespace-nowrap rounded-lg bg-foreground px-2.5 py-1.5 text-xs font-semibold text-background shadow-lg group-hover:block group-focus-visible:block',
          tipOnLeft ? 'right-0 origin-bottom-right' : 'left-0 origin-bottom-left',
        )}
      >
        {label}
      </span>
    </Link>
  );
}

/** Edits per day over the last weeks. Every day with an edit opens the changes of that day. */
export function ActivityCalendar({ counts, today, weeks }: { counts: Array<{ day: string; count: number }>; today: string; weeks: number }) {
  const columns = buildCalendar(counts, today, weeks);
  return (
    <div>
      <div className="flex gap-2">
        <div aria-hidden="true" className="grid grid-rows-7 gap-[3px] pt-5 text-[11px] leading-none text-muted-foreground">
          {WEEKDAYS.map((name, index) => (
            <span key={index} className="flex items-center">{name}</span>
          ))}
        </div>
        <ol aria-label="Lượt sửa theo ngày" className="grid min-w-0 flex-1 auto-cols-fr grid-flow-col gap-[3px]">
          {columns.map((week, index) => {
            const month = week[0].day.slice(5, 7);
            const newMonth = index > 0 && month !== columns[index - 1][0].day.slice(5, 7);
            return (
              <li key={week[0].day} className="min-w-0">
                <span aria-hidden="true" className="block h-5 overflow-visible whitespace-nowrap text-[11px] leading-none text-muted-foreground">
                  {newMonth ? `Th ${Number(month)}` : ''}
                </span>
                <div className="grid gap-[3px]">
                  {week.map((entry) => (
                    <Cell key={entry.day} entry={entry} tipOnLeft={index > weeks / 2} />
                  ))}
                </div>
              </li>
            );
          })}
        </ol>
      </div>
      <div aria-hidden="true" className="mt-3 flex items-center justify-end gap-1.5 text-xs text-muted-foreground">
        Ít
        {[0, 1, 2, 3, 4].map((level) => (
          <span key={level} className={cn('h-3 w-3 rounded-[3px]', `heat-${level}`)} />
        ))}
        Nhiều
      </div>
    </div>
  );
}
