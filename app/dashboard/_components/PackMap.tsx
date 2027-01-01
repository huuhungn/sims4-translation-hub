import Link from 'next/link';
import { formatNumber } from '@/lib/format-number';
import { getPackDisplayName } from '@/lib/sims-reference';
import { squarify } from '@/lib/treemap';
import { cn } from '@/lib/utils';
import type { PackActivity } from '@/services/activity.service';

const LEVELS = [
  { from: 0.3, label: 'từ 30%' },
  { from: 0.2, label: '20-29%' },
  { from: 0.1, label: '10-19%' },
  { from: 0.0001, label: 'dưới 10%' },
];

function levelOf(share: number): number {
  const index = LEVELS.findIndex((level) => share >= level.from);
  return index === -1 ? 0 : LEVELS.length - index;
}

type Tile = { key: string; name: string; value: number; recent: number; href: string | null };

/** A pack under `minShare` of all rows has no room for a label; those packs share one tile. */
function toTiles(packs: PackActivity[], minShare: number): Tile[] {
  const total = packs.reduce((sum, pack) => sum + pack.rows, 0);
  const large = packs.filter((pack) => pack.rows / total >= minShare);
  const small = packs.filter((pack) => pack.rows / total < minShare);
  const tiles: Tile[] = large.map((pack) => ({
    key: pack.pack,
    name: getPackDisplayName(pack.pack),
    value: pack.rows,
    recent: pack.recent,
    href: `/workspace?packs=${encodeURIComponent(pack.pack)}`,
  }));
  if (small.length > 0) {
    tiles.push({
      key: 'small',
      name: `${small.length} pack nhỏ`,
      value: small.reduce((sum, pack) => sum + pack.rows, 0),
      recent: small.reduce((sum, pack) => sum + pack.recent, 0),
      href: null,
    });
  }
  return tiles.sort((a, b) => b.value - a.value);
}

/** "EP03 - City Living" without its code. */
const shortName = (name: string) => name.replace(/^[A-Z0-9_]+ - /, '');

function TileMap({ tiles, aspect, className }: { tiles: Tile[]; aspect: number; className: string }) {
  return (
    <div className={cn('relative', className)} style={{ aspectRatio: aspect }}>
      {squarify(tiles, aspect).map(({ item, x, y, width, height }) => {
        const share = item.recent / item.value;
        const title = `${item.name}: ${formatNumber(item.value)} dòng, ${Math.round(share * 100)}% sửa trong 7 ngày qua`;
        const className = cn(
          'absolute overflow-hidden rounded-md border-2 border-card p-1.5 text-left leading-tight',
          `heat-${levelOf(share)}`,
        );
        const style = { left: `${x}%`, top: `${y}%`, width: `${width}%`, height: `${height}%` };
        const label = (
          <>
            {/* A tile too narrow for a name shows its code. */}
            <span className="line-clamp-2 text-xs font-bold">{width * aspect < 15 && item.href ? item.key : shortName(item.name)}</span>
            <span className="block truncate text-[11px] tabular-nums">{formatNumber(item.value)}</span>
          </>
        );
        return item.href ? (
          <Link
            key={item.key}
            href={item.href}
            prefetch={false}
            title={title}
            aria-label={title}
            style={style}
            className={cn(className, 'transition-[filter] duration-150 hover:brightness-95 focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-ring dark:hover:brightness-115')}
          >
            {label}
          </Link>
        ) : (
          <div key={item.key} title={title} style={style} className={className}>{label}</div>
        );
      })}
    </div>
  );
}

/** Every pack as a tile: its size is the number of rows, its shade the share edited in the last seven days. */
export function PackMap({ packs }: { packs: PackActivity[] }) {
  if (packs.length === 0) return <p className="text-sm text-muted-foreground">Chưa có dòng dịch nào thuộc pack.</p>;
  return (
    <div>
      <TileMap tiles={toTiles(packs, 0.0095)} aspect={2.1} className="max-md:hidden" />
      <TileMap tiles={toTiles(packs, 0.02)} aspect={0.7} className="md:hidden" />
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
        <span>Sửa trong 7 ngày qua:</span>
        {[...LEVELS].reverse().map((level, index) => (
          <span key={level.label} className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className={cn('h-3 w-3 rounded-[3px]', `heat-${index + 1}`)} />
            {level.label}
          </span>
        ))}
      </div>
      <details className="mt-2 text-sm">
        <summary className="inline-flex min-h-11 cursor-pointer items-center rounded-lg font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Xem dạng bảng ({packs.length} pack)
        </summary>
        <div className="max-h-96 overflow-y-auto rounded-xl border border-border">
          <table className="w-full text-left">
            <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2">Pack</th>
                <th scope="col" className="px-3 py-2 text-right">Số dòng</th>
                <th scope="col" className="px-3 py-2 text-right">Sửa 7 ngày</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {packs.map((pack) => (
                <tr key={pack.pack}>
                  <td className="px-3 py-2">
                    <Link prefetch={false} href={`/workspace?packs=${encodeURIComponent(pack.pack)}`} className="underline-offset-4 hover:underline">
                      {getPackDisplayName(pack.pack)}
                    </Link>
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatNumber(pack.rows)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatNumber(pack.recent)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
