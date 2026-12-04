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
      title: 'Failed jobs',
      description: `${metrics.queueHealth.failed.toLocaleString()} failed job${metrics.queueHealth.failed === 1 ? '' : 's'} need retry or debug review.`,
      href: '/ai-tasks?tab=failed',
      tone: 'border-rose-500/25 bg-rose-500/10 text-rose-700',
      active: metrics.queueHealth.failed > 0,
    },
    {
      title: 'Stale translations',
      description: `${metrics.staleTranslations.toLocaleString()} translation${metrics.staleTranslations === 1 ? '' : 's'} may need Workspace review or fresh evaluation.`,
      href: '/workspace',
      tone: 'border-amber-500/25 bg-amber-500/10 text-amber-800',
      active: metrics.staleTranslations > 0,
    },
    {
      title: 'Queue health',
      description: `${(metrics.queueHealth.active + metrics.queueHealth.waiting).toLocaleString()} active or waiting background job${metrics.queueHealth.active + metrics.queueHealth.waiting === 1 ? '' : 's'}.`,
      href: '/ai-tasks',
      tone: 'border-blue-500/25 bg-blue-500/10 text-blue-700',
      active: metrics.queueHealth.active + metrics.queueHealth.waiting > 0,
    },
    {
      title: 'Vector health',
      description: 'Check dictionary reindex coverage, preflight, and memory backfill readiness.',
      href: '/prompts',
      tone: 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700',
      active: true,
    },
  ].filter((item) => item.active);

  return (
    <AdminPageShell>
      <AdminToolbar
        eyebrow="Dashboard"
        title="Localization Command Center"
        description="Read-only health overview for translation throughput, active projects, queues, and vector memory."
      />

      <div className="rounded-2xl border border-blue-500/20 bg-blue-500/10 px-5 py-4 text-sm leading-6 text-blue-800">
        Operational actions stay on their owning pages: queue controls in AI Tasks, dictionary vector controls in Prompt Settings, and memory cleanup in Memory.
      </div>

      <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Recommended Next Actions</div>
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {nextActions.map((action) => (
            <Link
              key={action.title}
              href={action.href}
              className={`rounded-xl border px-4 py-3 text-sm transition hover:-translate-y-0.5 hover:shadow-lg ${action.tone}`}
            >
              <div className="font-black">{action.title}</div>
              <p className="mt-2 text-xs font-medium leading-5 text-current/75">{action.description}</p>
            </Link>
          ))}
        </div>
      </section>

      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
        <AdminStatCard title="Active Mod Projects" value={metrics.activeProjects} hint="Vanilla game and archived projects excluded" icon={FolderKanban} accentClassName="text-blue-600" />
        <AdminStatCard
          title="Approved"
          value={`${metrics.progressPercent}%`}
          hint={`${metrics.approvedTranslations.toLocaleString()} of ${metrics.totalTranslations.toLocaleString()} rows`}
          icon={BarChart3}
          accentClassName="text-amber-600"
        />
        <AdminStatCard
          title="Strings Translated"
          value={metrics.translatedStrings}
          hint="Has Vietnamese text, any status"
          icon={CheckCircle2}
          accentClassName="text-emerald-600"
        />
        <AdminStatCard title="Vector Memories" value={metrics.totalVectorMemories} icon={Database} accentClassName="text-fuchsia-600" />
      </div>

      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-4">
        <AdminStatCard title="Queue Active" value={metrics.queueHealth.active} icon={Activity} accentClassName="text-blue-600" />
        <AdminStatCard title="Queue Waiting" value={metrics.queueHealth.waiting} icon={UploadCloud} accentClassName="text-amber-600" />
        <AdminStatCard title="Failed Jobs" value={metrics.queueHealth.failed} icon={AlertTriangle} accentClassName="text-rose-600" />
        <AdminStatCard title="Stale Translations" value={metrics.staleTranslations} icon={AlertTriangle} accentClassName="text-orange-600" />
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <div className="rounded-2xl border border-border bg-card p-6 shadow-sm">
          <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Translation Throughput</div>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-border bg-muted p-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Total</div>
              <div className="mt-2 text-2xl font-black text-foreground">{metrics.totalTranslations.toLocaleString()}</div>
            </div>
            <div className="rounded-xl border border-border bg-muted p-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Approved</div>
              <div className="mt-2 text-2xl font-black text-foreground">{metrics.approvedTranslations.toLocaleString()}</div>
            </div>
            <div className="rounded-xl border border-border bg-muted p-4">
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Translated</div>
              <div className="mt-2 text-2xl font-black text-foreground">{metrics.translatedStrings.toLocaleString()}</div>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-blue-500/20 bg-card p-6 shadow-sm">
          <div className="text-xs font-bold uppercase tracking-[0.22em] text-blue-700">Vector Memory Health</div>
          <h2 className="mt-3 text-2xl font-black tracking-tight text-foreground">{metrics.totalVectorMemories.toLocaleString()} stored embeddings</h2>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            These are approved semantic translation memories. Dictionary vector index coverage is managed separately in Prompt Settings.
          </p>
        </div>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <section className="rounded-2xl border border-border bg-card p-6 shadow-sm">
          <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Recent Upload Runs</div>
          <div className="mt-4 space-y-3">
            {metrics.recentUploadRuns.length === 0 ? (
              <p className="text-sm text-muted-foreground">No recent import runs found.</p>
            ) : (
              metrics.recentUploadRuns.map((run) => (
                <div key={run.id} className="rounded-xl border border-border bg-muted p-4">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm font-bold text-foreground">{run.status}</span>
                    <span className="text-xs text-muted-foreground">{new Date(run.startedAt).toLocaleString()}</span>
                  </div>
                  <div className="mt-2 text-xs text-muted-foreground">
                    Inserted {run.insertedCount.toLocaleString()} | Updated {run.updatedCount.toLocaleString()} | Failed jobs {run.failedJobs.toLocaleString()}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>

        <section className="rounded-2xl border border-border bg-card p-6 shadow-sm">
          <div className="text-xs font-bold uppercase tracking-[0.22em] text-muted-foreground">Project Progress</div>
          <div className="mt-4 space-y-3">
            {metrics.projectProgress.length === 0 ? (
              <p className="text-sm text-muted-foreground">No active mod project translation progress yet.</p>
            ) : (
              metrics.projectProgress.map((project) => (
                <div key={project.projectId} className="rounded-xl border border-border bg-muted p-4">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm font-bold text-foreground">{project.projectName}</span>
                    <span className="text-xs font-bold text-muted-foreground">{project.progressPercent}%</span>
                  </div>
                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-blue-500" style={{ width: `${project.progressPercent}%` }} />
                  </div>
                  <div className="mt-2 text-xs text-muted-foreground">
                    {project.approved.toLocaleString()} approved of {project.total.toLocaleString()} target rows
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
