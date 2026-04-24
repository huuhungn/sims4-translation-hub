'use client';

import { useState } from 'react';
import { RefreshCcw, XCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

export type WorkerJobRow = {
  id: string;
  queueName: string;
  kind: string;
  name: string;
  status: string;
  attemptsMade: number;
  failedReason: string | null;
  createdAt: string | null;
};

export function WorkerJobsTable({ initialJobs }: { initialJobs: WorkerJobRow[] }) {
  const [jobs, setJobs] = useState(initialJobs);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const refresh = async () => {
    const response = await fetch('/api/ops/jobs?limit=20', { cache: 'no-store' });
    const payload = (await response.json()) as { success: boolean; data?: { jobs: WorkerJobRow[] }; error?: { message?: string } };
    if (!response.ok || !payload.success || !payload.data) {
      throw new Error(payload.error?.message ?? 'Failed to refresh worker jobs.');
    }
    setJobs(payload.data.jobs);
  };

  const actOnJob = async (jobId: string, action: 'retry' | 'cancel') => {
    setBusyId(jobId);
    setMessage(null);
    try {
      const response = await fetch(`/api/ops/jobs/${encodeURIComponent(jobId)}/${action}`, {
        method: 'POST',
      });
      const payload = (await response.json()) as { success: boolean; error?: { message?: string } };
      if (!response.ok || !payload.success) {
        throw new Error(payload.error?.message ?? `Failed to ${action} job.`);
      }
      await refresh();
      setMessage(`Job ${action === 'retry' ? 'retry queued' : 'canceled'}.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : `Failed to ${action} job.`);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-zinc-200/80 bg-white shadow-sm">
      <div className="flex flex-col gap-3 border-b border-zinc-100 px-5 py-4 md:flex-row md:items-center md:justify-between">
        <div>
          <div className="text-xs font-bold uppercase tracking-[0.22em] text-zinc-500">AI Worker Jobs</div>
          <p className="mt-1 text-sm text-zinc-500">Monitor queue status, failures, and retry/cancel eligible background work.</p>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          className="inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2 text-sm font-bold text-zinc-700 transition hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <RefreshCcw className="h-4 w-4" />
          Refresh
        </button>
      </div>
      {message ? <div className="border-b border-zinc-100 px-5 py-3 text-sm font-semibold text-zinc-600">{message}</div> : null}
      <div className="overflow-x-auto">
        <table className="min-w-full divide-y divide-zinc-100 text-sm">
          <thead className="bg-zinc-50 text-left text-xs uppercase tracking-[0.16em] text-zinc-500">
            <tr>
              <th className="px-4 py-3">Job</th>
              <th className="px-4 py-3">Kind</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Attempts</th>
              <th className="px-4 py-3">Created</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {jobs.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-zinc-500">
                  No recent queue jobs.
                </td>
              </tr>
            ) : (
              jobs.map((job) => (
                <tr key={`${job.queueName}:${job.id}`} className="align-top">
                  <td className="max-w-[260px] px-4 py-3">
                    <div className="truncate font-mono text-xs text-zinc-700">{job.id}</div>
                    {job.failedReason ? <div className="mt-1 line-clamp-2 text-xs text-rose-600">{job.failedReason}</div> : null}
                  </td>
                  <td className="px-4 py-3 text-zinc-700">{job.kind}</td>
                  <td className="px-4 py-3">
                    <span
                      className={cn(
                        'rounded-full border px-2 py-1 text-xs font-bold',
                        job.status === 'failed'
                          ? 'border-rose-200 bg-rose-50 text-rose-700'
                          : job.status === 'completed'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                            : 'border-blue-200 bg-blue-50 text-blue-700'
                      )}
                    >
                      {job.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-zinc-600">{job.attemptsMade}</td>
                  <td className="px-4 py-3 text-zinc-500">{job.createdAt ? new Date(job.createdAt).toLocaleString() : '-'}</td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-2">
                      {job.status === 'failed' ? (
                        <button
                          type="button"
                          disabled={busyId === job.id}
                          onClick={() => void actOnJob(job.id, 'retry')}
                          className="inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-bold text-blue-700 transition hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <RefreshCcw className="h-3.5 w-3.5" />
                          Retry
                        </button>
                      ) : null}
                      {job.status === 'waiting' || job.status === 'delayed' ? (
                        <button
                          type="button"
                          disabled={busyId === job.id}
                          onClick={() => void actOnJob(job.id, 'cancel')}
                          className="inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Cancel
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
