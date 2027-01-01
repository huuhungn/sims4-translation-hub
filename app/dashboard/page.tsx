import { Suspense, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { ActivityCalendar } from '@/app/dashboard/_components/ActivityCalendar';
import { PackMap } from '@/app/dashboard/_components/PackMap';
import { AdminPageShell } from '@/components/admin/AdminPageShell';
import { Plumbob } from '@/components/Plumbob';
import { TextChangeList } from '@/components/TextChangeList';
import { addDays, calendarStart, formatDay, HUB_TIME_ZONE, hubDay } from '@/lib/activity-calendar';
import { formatNumber } from '@/lib/format-number';
import { cn } from '@/lib/utils';
import { getDailyEdits, getPackActivity, listTextChanges } from '@/services/activity.service';
import { getDashboardMetrics } from '@/services/dashboard.service';

export const dynamic = 'force-dynamic';

const WEEKS = 16;
const linkClassName =
  'inline-flex min-h-11 items-center gap-1.5 rounded-lg text-sm font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function Panel({ title, action, children, className }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('min-w-0 rounded-2xl border border-border bg-card p-5 shadow-sm', className)}>
      <div className="mb-3 flex min-h-11 flex-wrap items-center justify-between gap-x-4">
        <h2 className="text-lg font-bold tracking-tight text-foreground">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function Skeleton({ className }: { className: string }) {
  return <div aria-hidden="true" className={cn('animate-pulse rounded-xl bg-muted motion-reduce:animate-none', className)} />;
}

async function Edits({ today }: { today: string }) {
  const counts = await getDailyEdits(calendarStart(today, WEEKS), today);
  const since = addDays(today, -6);
  const week = counts.filter((row) => row.day >= since).reduce((sum, row) => sum + row.count, 0);
  const busiest = counts.reduce<{ day: string; count: number } | null>((best, row) => (best && best.count >= row.count ? best : row), null);
  return (
    <>
      <dl className="mb-5 flex flex-wrap gap-x-10 gap-y-3">
        {[
          ['Hôm nay', formatNumber(counts.find((row) => row.day === today)?.count ?? 0)],
          ['7 ngày qua', formatNumber(week)],
          ...(busiest ? [[`Nhiều nhất, ${formatDay(busiest.day)}`, formatNumber(busiest.count)]] : []),
        ].map(([label, value]) => (
          <div key={label} className="flex flex-col-reverse">
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="text-2xl font-bold tracking-tight text-foreground tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <ActivityCalendar counts={counts} today={today} weeks={WEEKS} />
    </>
  );
}

async function Packs({ today }: { today: string }) {
  return <PackMap packs={await getPackActivity(addDays(today, -6), today)} />;
}

async function LatestChanges({ today }: { today: string }) {
  const { changes } = await listTextChanges({ from: addDays(today, -29), to: today, limit: 5 });
  if (changes.length === 0) return <p className="text-sm text-muted-foreground">30 ngày qua chưa có câu nào đổi chữ.</p>;
  return <TextChangeList changes={changes} />;
}

export default async function DashboardPage() {
  const metrics = await getDashboardMetrics();
  const today = hubDay(new Date());
  const queue = metrics.queueHealth;
  const status: Array<{ label: string; value: string; href: string; alert?: boolean }> = [
    { label: 'Tác vụ đang chạy hoặc chờ', value: queue ? formatNumber(queue.active + queue.waiting) : 'Không đọc được', href: '/ai-tasks' },
    { label: 'Tác vụ thất bại', value: queue ? formatNumber(queue.failed) : 'Không đọc được', href: '/ai-tasks?tab=failed', alert: !queue || queue.failed > 0 },
    { label: 'Dòng cần soát lại', value: formatNumber(metrics.staleTranslations), href: '/workspace', alert: metrics.staleTranslations > 0 },
    { label: 'Bộ nhớ vector', value: formatNumber(metrics.totalVectorMemories), href: '/memory' },
  ];

  return (
    <AdminPageShell>
      <section className="grid gap-6 rounded-2xl border border-border bg-card p-6 shadow-sm lg:grid-cols-[1fr_minmax(0,26rem)] lg:items-center lg:p-8">
        <div className="flex items-center gap-6 md:gap-8">
          <Plumbob percent={metrics.progressPercent} className="h-32 w-auto shrink-0 md:h-44" />
          <div className="min-w-0">
            <h1 className="text-sm font-semibold text-muted-foreground">Tiến độ Việt hóa The Sims 4</h1>
            <p className="mt-1 text-5xl font-bold tracking-tighter text-foreground tabular-nums md:text-7xl">{metrics.progressPercent}%</p>
            <p className="mt-2 text-sm text-muted-foreground">
              Đã duyệt {formatNumber(metrics.approvedTranslations)} / {formatNumber(metrics.totalTranslations)} dòng
            </p>
            <Link href="/workspace" className={cn(linkClassName, 'mt-1')}>
              Mở Không gian dịch
              <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </Link>
          </div>
        </div>
        <ul className="divide-y divide-border lg:border-l lg:border-border lg:pl-6">
          {status.map((item) => (
            <li key={item.label}>
              <Link
                href={item.href}
                className="flex min-h-11 items-center justify-between gap-4 rounded-lg px-2 py-2 text-sm transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="text-muted-foreground">{item.label}</span>
                <span className={cn('font-bold tabular-nums', item.alert ? 'text-rose-700' : 'text-foreground')}>{item.value}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title={`Lượt sửa ${WEEKS} tuần qua`}>
          <Suspense fallback={<Skeleton className="h-72" />}>
            <Edits today={today} />
          </Suspense>
        </Panel>
        <Panel
          title="Câu vừa đổi"
          action={
            <Link href="/changes" className={linkClassName}>
              Xem tất cả
              <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </Link>
          }
        >
          <Suspense fallback={<Skeleton className="h-72" />}>
            <div className="max-h-[26rem] overflow-y-auto">
              <LatestChanges today={today} />
            </div>
          </Suspense>
        </Panel>
      </div>

      <Panel title="Bản đồ pack">
        <Suspense fallback={<Skeleton className="aspect-[0.7] md:aspect-[2.1]" />}>
          <Packs today={today} />
        </Suspense>
      </Panel>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Dự án mod">
          {metrics.projectProgress.length === 0 ? (
            <p className="text-sm text-muted-foreground">Chưa có dự án mod nào đang hoạt động.</p>
          ) : (
            <ul className="space-y-4">
              {metrics.projectProgress.map((project) => (
                <li key={project.projectId}>
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="min-w-0 wrap-anywhere font-semibold text-foreground">{project.projectName}</span>
                    <span className="shrink-0 text-muted-foreground tabular-nums">
                      {formatNumber(project.approved)} / {formatNumber(project.total)} dòng, {project.progressPercent}%
                    </span>
                  </div>
                  <div aria-hidden="true" className="mt-2 h-2 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-sims-plumbob" style={{ width: `${project.progressPercent}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Lượt tải lên gần đây">
          {metrics.recentUploadRuns.length === 0 ? (
            <p className="text-sm text-muted-foreground">Chưa có lượt nhập nào gần đây.</p>
          ) : (
            <ul className="divide-y divide-border">
              {metrics.recentUploadRuns.map((run) => (
                <li key={run.id} className="py-3 text-sm first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-3">
                    <span className="font-semibold text-foreground">{run.status}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">{new Date(run.startedAt).toLocaleString('vi-VN', { timeZone: HUB_TIME_ZONE })}</span>
                  </div>
                  <p className="mt-1 text-muted-foreground">
                    Thêm mới {formatNumber(run.insertedCount)}, cập nhật {formatNumber(run.updatedCount)}, tác vụ thất bại {formatNumber(run.failedJobs)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </AdminPageShell>
  );
}
