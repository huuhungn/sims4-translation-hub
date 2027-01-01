export const HUB_TIME_ZONE = 'Asia/Ho_Chi_Minh';

const DAY_MS = 86_400_000;
const utcDay = (day: string) => Date.parse(`${day}T00:00:00Z`);
const weekdayOf = (day: string) => (new Date(utcDay(day)).getUTCDay() + 6) % 7;
const toDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The calendar day (YYYY-MM-DD) of a moment, as the owner of the hub sees it. */
export function hubDay(date: Date): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: HUB_TIME_ZONE }).format(date);
}

export function addDays(day: string, days: number): string {
  return toDay(utcDay(day) + days * DAY_MS);
}

/** A real calendar day of this century, not only the right shape: 2026-02-30 is refused. */
export function isDay(value: unknown): value is string {
  return typeof value === 'string' && /^20\d{2}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(utcDay(value)) && toDay(utcDay(value)) === value;
}

/** dd/mm/yyyy without a detour through the time zone of the machine. */
export function formatDay(day: string): string {
  return day.split('-').reverse().join('/');
}

export type HeatLevel = 0 | 1 | 2 | 3 | 4;
export type CalendarDay = { day: string; count: number; level: HeatLevel };

/** 1 to 4 on a square root scale: one bulk pass must not turn every normal day pale. */
export function heatLevel(count: number, max: number): HeatLevel {
  if (count <= 0 || max <= 0) return 0;
  return Math.ceil(Math.sqrt(Math.min(1, count / max)) * 4) as HeatLevel;
}

/** The Monday a calendar of `weeks` weeks starts on. */
export function calendarStart(today: string, weeks: number): string {
  return addDays(today, -weekdayOf(today) - (weeks - 1) * 7);
}

/** Columns of Monday-first weeks that end with the week of `today`; the days after today are left out. */
export function buildCalendar(counts: Array<{ day: string; count: number }>, today: string, weeks: number): CalendarDay[][] {
  const byDay = new Map(counts.map((row) => [row.day, row.count]));
  const first = calendarStart(today, weeks);
  const days = Array.from({ length: (weeks - 1) * 7 + weekdayOf(today) + 1 }, (_, index) => {
    const day = addDays(first, index);
    return { day, count: byDay.get(day) ?? 0 };
  });
  const max = Math.max(0, ...days.map((entry) => entry.count));
  const columns: CalendarDay[][] = [];
  days.forEach((entry, index) => {
    if (index % 7 === 0) columns.push([]);
    columns.at(-1)!.push({ ...entry, level: heatLevel(entry.count, max) });
  });
  return columns;
}
