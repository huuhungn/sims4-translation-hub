'use client';

import { FormEvent, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, KeyRound, Languages, LockKeyhole, ShieldCheck, UserRound } from 'lucide-react';
import { getSafeNextPath } from '@/lib/safe-next-path';

function getNextPathFromLocation(): string {
  if (typeof window === 'undefined') {
    return getSafeNextPath(null);
  }
  return getSafeNextPath(new URLSearchParams(window.location.search).get('next'));
}

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const nextPath = useMemo(() => getNextPathFromLocation(), []);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setErrorMessage('');

    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ username, password, remember }),
      });
      const payload = (await response.json().catch(() => null)) as {
        success?: boolean;
        error?: { message?: string };
      } | null;

      if (!response.ok || !payload?.success) {
        setErrorMessage(payload?.error?.message ?? 'Unable to sign in with those credentials.');
        return;
      }

      router.replace(nextPath);
      router.refresh();
    } catch {
      setErrorMessage('Login service is unavailable. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[radial-gradient(circle_at_top_left,rgb(var(--sims-plumbob-soft)),transparent_34%),linear-gradient(135deg,#f7fffd_0%,#eef8ff_48%,#f7fbff_100%)] dark:bg-[radial-gradient(circle_at_top_left,rgb(var(--sims-plumbob-soft)),transparent_34%),linear-gradient(135deg,#0b181c_0%,#0d1f26_48%,#0b181c_100%)] px-4 py-8">
      <div className="mx-auto grid min-h-[calc(100vh-4rem)] w-full max-w-6xl items-center gap-8 lg:grid-cols-[1fr_460px]">
        <section className="hidden lg:block">
          <div className="max-w-xl">
            <div className="mb-6 inline-flex items-center gap-3 rounded-2xl border border-emerald-300/60 bg-white/70 px-4 py-3 shadow-sm backdrop-blur">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-sims-plumbob text-white shadow-sm">
                <Languages className="h-5 w-5" />
              </span>
              <div>
                <p className="text-xs font-black uppercase tracking-[0.28em] text-emerald-700">Sims 4 Hub</p>
                <p className="text-sm font-semibold text-muted-foreground">Private localization workspace</p>
              </div>
            </div>
            <h1 className="text-5xl font-black tracking-tight text-foreground">
              Admin access for translation operations.
            </h1>
            <p className="mt-5 text-lg font-medium leading-8 text-muted-foreground">
              Manage workspace strings, AI queues, dictionary memory, glossary rules, and export-ready translation
              assets from one secured dashboard.
            </p>
            <div className="mt-8 grid gap-3 text-sm font-semibold text-foreground">
              {['Single administrator mode', 'Super Admin privileges', 'Session cookie with optional 30-day remember'].map(
                (label) => (
                  <div key={label} className="flex items-center gap-3">
                    <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                    <span>{label}</span>
                  </div>
                )
              )}
            </div>
          </div>
        </section>

        <section className="rounded-[28px] border border-border/80 bg-white/88 p-6 shadow-2xl shadow-slate-900/10 backdrop-blur md:p-8">
          <div className="mb-8 flex items-start justify-between gap-4">
            <div>
              <p className="text-xs font-black uppercase tracking-[0.28em] text-primary">Secure Login</p>
              <h2 className="mt-2 text-3xl font-black tracking-tight text-foreground">Welcome back</h2>
              <p className="mt-2 text-sm font-semibold text-muted-foreground">Sign in as the workspace administrator.</p>
            </div>
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-blue-300/50 bg-blue-500/10 text-blue-700">
              <ShieldCheck className="h-6 w-6" />
            </span>
          </div>

          <form className="space-y-5" onSubmit={handleSubmit}>
            <label className="block">
              <span className="mb-2 block text-xs font-black uppercase tracking-[0.18em] text-muted-foreground">
                Username
              </span>
              <span className="flex min-h-12 items-center gap-3 rounded-2xl border border-input bg-white px-4 shadow-sm focus-within:border-primary focus-within:ring-4 focus-within:ring-primary/10">
                <UserRound className="h-5 w-5 text-muted-foreground" />
                <input
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  autoComplete="username"
                  className="min-w-0 flex-1 bg-transparent text-base font-semibold outline-none"
                  placeholder="admin"
                />
              </span>
            </label>

            <label className="block">
              <span className="mb-2 block text-xs font-black uppercase tracking-[0.18em] text-muted-foreground">
                Password
              </span>
              <span className="flex min-h-12 items-center gap-3 rounded-2xl border border-input bg-white px-4 shadow-sm focus-within:border-primary focus-within:ring-4 focus-within:ring-primary/10">
                <KeyRound className="h-5 w-5 text-muted-foreground" />
                <input
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="current-password"
                  className="min-w-0 flex-1 bg-transparent text-base font-semibold outline-none"
                  placeholder="Admin password"
                />
              </span>
            </label>

            <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-border bg-secondary/55 p-4">
              <input
                type="checkbox"
                checked={remember}
                onChange={(event) => setRemember(event.target.checked)}
                className="mt-1 h-4 w-4 rounded border-input text-primary"
              />
              <span>
                <span className="block text-sm font-bold text-foreground">Remember this browser for 30 days</span>
                <span className="mt-1 block text-xs font-semibold leading-5 text-muted-foreground">
                  Leave unchecked for a browser-session login that expires when the browser session ends.
                </span>
              </span>
            </label>

            {errorMessage ? (
              <div className="rounded-2xl border border-rose-300/70 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">
                {errorMessage}
              </div>
            ) : null}

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-12 w-full items-center justify-center gap-3 rounded-2xl bg-primary px-5 py-3 text-base font-black text-primary-foreground shadow-lg shadow-blue-950/18 transition hover:-translate-y-0.5 hover:bg-blue-600 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <LockKeyhole className="h-5 w-5" />
              {submitting ? 'Signing in...' : 'Sign in'}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
