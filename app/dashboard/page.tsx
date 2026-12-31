import { formatNumber } from '@/lib/format-number';
import { Activity, AlertTriangle, BarChart3, CheckCircle2, Database, FolderKanban, UploadCloud } from 'lucide-react';
import Link from 'next/link';
import { AdminPageShell } from '@/components/admin/AdminPageShell';
import { AdminStatCard } from '@/components/admin/AdminStatCard';
import { AdminToolbar } from '@/components/admin/AdminToolbar';

import { getDashboardMetrics } from '@/services/dashboard.service';

export const dynamic = 'force-dynamic';

export default async function DashboardPage() {
  const metrics = await getDashboardMetrics();
  const nextActions = [
    {
      title: 'Tác vụ thất bại',
      description: `${formatNumber(metrics.queueHealth.failed)} tác vụ thất bại cần chạy lại hoặc kiểm tra lỗi.`,
      href: '/ai-tasks?tab=failed',
      tone: 'border-rose-500/25 bg-rose-500/10 text-rose-700',
      active: metrics.queueHealth.failed > 0,
    },
    {
      title: 'Bản dịch cũ',
      description: `${formatNumber(metrics.staleTranslations)} bản dịch có thể cần soát lại trong Không gian dịch hoặc chấm điểm lại.`,
      href: '/workspace',
      tone: 'border-amber-500/25 bg-amber-500/10 text-amber-800',
      active: metrics.staleTranslations > 0,
    },
    {
      title: 'Tình trạng hàng đợi',
      description: `${formatNumber(metrics.queueHealth.active + metrics.queueHealth.waiting)} tác vụ nền đang chạy hoặc đang chờ.`,
      href: '/ai-tasks',
      tone: 'border-blue-500/25 bg-blue-500/10 text-blue-700',
      active: metrics.queueHealth.active + metrics.queueHealth.waiting > 0,
    },
    {
      title: 'Tình trạng vector',
      description: 'Kiểm tra độ phủ chỉ mục lại từ điển, bước kiểm tra trước và mức sẵn sàng bổ sung bộ nhớ.',
      href: '/prompts',
      tone: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700',
      active: true,
    },
  ].filter((item) => item.active);

  return (
    <AdminPageShell>
      <AdminToolbar
        eyebrow="Tổng quan"
        title="Trung tâm điều phối bản địa hóa"
        description="Tổng quan chỉ đọc về tiến độ dịch, dự án đang hoạt động, hàng đợi và bộ nhớ vector."
      />

      <div className="rounded-2xl border border-blue-500/20 bg-blue-500/10 px-5 py-4 text-sm leading-6 text-blue-800">
        Các thao tác vận hành nằm ở trang phụ trách: điều khiển hàng đợi ở Tác vụ AI, điều khiển vector từ điển ở Cài đặt prompt, dọn bộ nhớ ở Bộ nhớ.
      </div>

      <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Việc nên làm tiếp</div>
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {nextActions.map((action) => (
            <Link
              key={action.title}
              href={action.href}
              className={`rounded-xl border px-4 py-3 text-sm transition hover:-translate-y-0.5 hover:shadow-lg ${action.tone}`}
            >
              <div className="font-black">{action.title}</div>
              <p className="mt-2 text-xs font-medium leading-5">{action.description}</p>
            </Link>
          ))}
        </div>
      </section>

      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
        <AdminStatCard title="Dự án mod đang hoạt động" value={metrics.activeProjects} hint="Không tính game gốc và dự án đã lưu trữ" icon={FolderKanban} accentClassName="text-blue-600" />
        <AdminStatCard
          title="Đã duyệt"
          value={`${metrics.progressPercent}%`}
          hint={`${formatNumber(metrics.approvedTranslations)} / ${formatNumber(metrics.totalTranslations)} dòng`}
          icon={BarChart3}
          accentClassName="text-amber-600"
        />
        <AdminStatCard
          title="Chuỗi đã dịch"
          value={metrics.translatedStrings}
          hint="Đã có bản tiếng Việt, mọi trạng thái"
          icon={CheckCircle2}
          accentClassName="text-emerald-600"
        />
        <AdminStatCard title="Bộ nhớ vector" value={metrics.totalVectorMemories} icon={Database} accentClassName="text-fuchsia-600" />
      </div>

      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
        <AdminStatCard title="Hàng đợi đang chạy" value={metrics.queueHealth.active} icon={Activity} accentClassName="text-blue-600" />
        <AdminStatCard title="Hàng đợi đang chờ" value={metrics.queueHealth.waiting} icon={UploadCloud} accentClassName="text-amber-600" />
        <AdminStatCard title="Tác vụ thất bại" value={metrics.queueHealth.failed} icon={AlertTriangle} accentClassName="text-rose-600" />
        <AdminStatCard title="Bản dịch cũ" value={metrics.staleTranslations} icon={AlertTriangle} accentClassName="text-orange-600" />
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <div className="rounded-2xl border border-border bg-card p-6 shadow-sm">
          <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Tiến độ dịch</div>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-border bg-muted p-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Tổng</div>
              <div className="mt-2 text-2xl font-black text-foreground">{formatNumber(metrics.totalTranslations)}</div>
            </div>
            <div className="rounded-xl border border-border bg-muted p-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Đã duyệt</div>
              <div className="mt-2 text-2xl font-black text-foreground">{formatNumber(metrics.approvedTranslations)}</div>
            </div>
            <div className="rounded-xl border border-border bg-muted p-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Đã dịch</div>
              <div className="mt-2 text-2xl font-black text-foreground">{formatNumber(metrics.translatedStrings)}</div>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-blue-500/20 bg-card p-6 shadow-sm">
          <div className="text-xs font-bold uppercase tracking-[0.22em] text-blue-700">Tình trạng bộ nhớ vector</div>
          <h2 className="mt-3 text-2xl font-black tracking-tight text-foreground">{formatNumber(metrics.totalVectorMemories)} embedding đã lưu</h2>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            Đây là các bộ nhớ dịch ngữ nghĩa đã duyệt. Độ phủ chỉ mục vector của từ điển được quản lý riêng ở Cài đặt prompt.
          </p>
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <section className="rounded-2xl border border-border bg-card p-6 shadow-sm">
          <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Lượt tải lên gần đây</div>
          <div className="mt-4 space-y-3">
            {metrics.recentUploadRuns.length === 0 ? (
              <p className="text-sm text-muted-foreground">Chưa có lượt nhập nào gần đây.</p>
            ) : (
              metrics.recentUploadRuns.map((run) => (
                <div key={run.id} className="rounded-xl border border-border bg-muted p-4">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm font-bold text-foreground">{run.status}</span>
                    <span className="text-xs text-muted-foreground">{new Date(run.startedAt).toLocaleString('vi-VN')}</span>
                  </div>
                  <div className="mt-2 text-xs text-muted-foreground">
                    Thêm mới {formatNumber(run.insertedCount)} | Cập nhật {formatNumber(run.updatedCount)} | Tác vụ thất bại {formatNumber(run.failedJobs)}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="rounded-2xl border border-border bg-card p-6 shadow-sm">
          <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Tiến độ dự án</div>
          <div className="mt-4 space-y-3">
            {metrics.projectProgress.length === 0 ? (
              <p className="text-sm text-muted-foreground">Chưa có tiến độ dịch nào cho dự án mod đang hoạt động.</p>
            ) : (
              metrics.projectProgress.map((project) => (
                <div key={project.projectId} className="rounded-xl border border-border bg-muted p-4">
                  <div className="flex items-center justify-between gap-3">
                    <span className="min-w-0 wrap-anywhere text-sm font-bold text-foreground">{project.projectName}</span>
                    <span className="text-xs font-bold text-muted-foreground">{project.progressPercent}%</span>
                  </div>
                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-blue-500" style={{ width: `${project.progressPercent}%` }} />
                  </div>
                  <div className="mt-2 text-xs text-muted-foreground">
                    Đã duyệt {formatNumber(project.approved)} / {formatNumber(project.total)} dòng cần dịch
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>


    </AdminPageShell>
  );
}
