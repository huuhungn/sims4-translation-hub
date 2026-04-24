import { BarChart3, CheckCircle2, Database, FolderKanban } from 'lucide-react';
import { AdminStatCard } from '@/components/admin/AdminStatCard';
import { getDashboardMetrics } from '@/services/dashboard.service';

export const dynamic = 'force-dynamic';

export default async function DashboardPage() {
  const metrics = await getDashboardMetrics();

  return (
    <div className="p-10 mx-auto max-w-7xl space-y-8">
      <div className="rounded-2xl border border-zinc-200/80 bg-white px-6 py-6 shadow-sm">
        <div className="text-xs font-bold uppercase tracking-[0.24em] text-zinc-500">Dashboard</div>
        <h1 className="mt-2 text-3xl font-black tracking-tight text-zinc-900">Localization Command Center</h1>
        <p className="mt-2 max-w-3xl text-sm text-zinc-500">
          Track translation throughput, active mod portfolio, and vector memory health from one operational surface.
        </p>
      </div>

      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
        <AdminStatCard title="Active Projects" value={metrics.activeProjects} icon={FolderKanban} accentClassName="text-blue-600" />
        <AdminStatCard title="Translation Progress" value={`${metrics.progressPercent}%`} icon={BarChart3} accentClassName="text-amber-600" />
        <AdminStatCard title="Strings Translated" value={metrics.translatedStrings} icon={CheckCircle2} accentClassName="text-emerald-600" />
        <AdminStatCard title="Vector Memories" value={metrics.totalVectorMemories} icon={Database} accentClassName="text-fuchsia-600" />
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <div className="rounded-2xl border border-zinc-200/80 bg-white p-6 shadow-sm">
          <div className="text-xs font-bold uppercase tracking-[0.22em] text-zinc-500">Translation Throughput</div>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Total</div>
              <div className="mt-2 text-2xl font-black text-zinc-900">{metrics.totalTranslations.toLocaleString()}</div>
            </div>
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Approved</div>
              <div className="mt-2 text-2xl font-black text-zinc-900">{metrics.approvedTranslations.toLocaleString()}</div>
            </div>
            <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-zinc-500">Translated</div>
              <div className="mt-2 text-2xl font-black text-zinc-900">{metrics.translatedStrings.toLocaleString()}</div>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-zinc-900 bg-gradient-to-br from-zinc-900 to-black p-6 text-white shadow-xl shadow-zinc-900/20">
          <div className="text-xs font-bold uppercase tracking-[0.22em] text-blue-300">Vector Memory Health</div>
          <h2 className="mt-3 text-2xl font-black tracking-tight">{metrics.totalVectorMemories.toLocaleString()} stored embeddings</h2>
          <p className="mt-3 text-sm leading-relaxed text-zinc-400">
            Use the Memory manager to inspect semantic recall quality, search noisy embeddings, and clean low-value context at scale.
          </p>
        </div>
      </div>
    </div>
  );
}
