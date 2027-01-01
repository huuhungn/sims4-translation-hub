import { Suspense } from 'react';
import Link from 'next/link';
import { AdminPageShell } from '@/components/admin/AdminPageShell';
import { AdminToolbar } from '@/components/admin/AdminToolbar';
import { TextChangeList } from '@/components/TextChangeList';
import { addDays, formatDay, hubDay, isDay } from '@/lib/activity-calendar';
import { adminTokens } from '@/lib/design-tokens';
import { formatNumber } from '@/lib/format-number';
import { getPackDisplayName } from '@/lib/sims-reference';
import { cn } from '@/lib/utils';
import { getEditsByPack, listTextChanges } from '@/services/activity.service';

export const dynamic = 'force-dynamic';

type Range = { from: string; to: string; pack?: string };

const hrefOf = (range: Range, before?: number) => {
  const params = new URLSearchParams({ from: range.from, to: range.to });
  if (range.pack) params.set('pack', range.pack);
  if (before) params.set('before', String(before));
  return `/changes?${params}`;
};

async function Changes({ range, before }: { range: Range; before?: number }) {
  const [{ changes, nextBefore }, edits] = await Promise.all([
    listTextChanges({ ...range, before }),
    getEditsByPack(range.from, range.to),
  ]);
  const total = edits.reduce((sum, row) => sum + row.count, 0);
  const packs = edits.filter((row): row is { pack: string; count: number } => row.pack !== null);
  // The open pack stays visible wherever it ranks.
  const isTop = (row: { pack: string }, index: number) => index < 8 || row.pack === range.pack;
  const top = packs.filter(isTop);
  const rest = packs.filter((row, index) => !isTop(row, index));
  const chip = 'inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

  const renderChip = (row: { pack?: string; count: number }) => {
    const active = row.pack === range.pack;
    return (
      <Link
        key={row.pack ?? 'all'}
        href={hrefOf({ ...range, pack: row.pack })}
        prefetch={false}
        aria-current={active ? 'true' : undefined}
        className={cn(chip, active ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground hover:bg-accent')}
      >
        {row.pack ? getPackDisplayName(row.pack) : 'Tất cả'}
        <span className="font-normal tabular-nums">{formatNumber(row.count)}</span>
      </Link>
    );
  };

  return (
    <>
      {total > 0 ? (
        <nav aria-label="Lọc theo pack" className="flex flex-wrap items-center gap-2">
          <p className="w-full text-sm text-muted-foreground">Lượt sửa theo pack, tính cả lượt lưu mà chữ không đổi.</p>
          {[{ pack: undefined, count: total }, ...top].map(renderChip)}
          {rest.length > 0 ? (
            <details className="w-full">
              <summary className={cn(chip, 'w-fit cursor-pointer border-transparent text-primary')}>Thêm {rest.length} pack</summary>
              <div className="mt-2 flex flex-wrap gap-2">{rest.map(renderChip)}</div>
            </details>
          ) : null}
        </nav>
      ) : null}
      <section aria-label="Danh sách thay đổi" className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        {changes.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            {before ? 'Không còn câu nào cũ hơn.' : 'Không có câu nào đổi chữ trong khoảng ngày này. Chọn khoảng ngày khác.'}
          </p>
        ) : (
          <TextChangeList changes={changes} />
        )}
      </section>
      {before || nextBefore ? (
        <nav aria-label="Trang" className="flex justify-between gap-3">
          {before ? (
            <Link href={hrefOf(range)} className={cn(adminTokens.button, adminTokens.secondaryButton)}>Về mới nhất</Link>
          ) : <span />}
          {nextBefore ? (
            <Link href={hrefOf(range, nextBefore)} className={cn(adminTokens.button, adminTokens.secondaryButton)}>Cũ hơn</Link>
          ) : null}
        </nav>
      ) : null}
    </>
  );
}

export default async function ChangesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const today = hubDay(new Date());
  const to = isDay(query.to) ? query.to : today;
  // A range typed backwards still shows the days between.
  const [from, end] = [isDay(query.from) ? query.from : addDays(to, -6), to].sort();
  const pack = typeof query.pack === 'string' && /^[A-Z0-9_]{2,20}$/.test(query.pack) ? query.pack : undefined;
  const beforeId = Number(query.before);
  // The id column is a 32-bit integer.
  const before = Number.isInteger(beforeId) && beforeId > 0 && beforeId <= 2_147_483_647 ? beforeId : undefined;
  const range = { from, to: end, pack };

  return (
    <AdminPageShell>
      <AdminToolbar
        title="Thay đổi"
        description={`Câu tiếng Việt đổi chữ ${from === end ? `ngày ${formatDay(from)}` : `từ ${formatDay(from)} đến ${formatDay(end)}`}, mới nhất trước.`}
        actionsSlot={
          // Plain GET form: the URL is the state, so a range can be bookmarked and the back button works.
          <form key={`${from} ${end}`} action="/changes" className="flex flex-wrap items-end gap-3">
            {pack ? <input type="hidden" name="pack" value={pack} /> : null}
            <label className="text-sm font-semibold text-foreground">
              Từ ngày
              <input type="date" name="from" defaultValue={from} max={today} className={cn(adminTokens.input, 'mt-1 block')} />
            </label>
            <label className="text-sm font-semibold text-foreground">
              Đến ngày
              <input type="date" name="to" defaultValue={end} max={today} className={cn(adminTokens.input, 'mt-1 block')} />
            </label>
            <button type="submit" className={cn(adminTokens.button, adminTokens.primaryButton, 'min-h-12')}>Xem</button>
          </form>
        }
      />
      <Suspense key={hrefOf(range, before)} fallback={<p role="status" className="rounded-2xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">Đang tải các thay đổi…</p>}>
        <Changes range={range} before={before} />
      </Suspense>
    </AdminPageShell>
  );
}
