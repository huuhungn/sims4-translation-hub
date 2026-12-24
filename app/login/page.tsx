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
        setErrorMessage(payload?.error?.message ?? 'Không đăng nhập được với thông tin này.');
        return;
      }

      router.replace(nextPath);
      router.refresh();
    } catch {
      setErrorMessage('Dịch vụ đăng nhập đang không khả dụng. Vui lòng thử lại.');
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
                <p className="text-sm font-semibold text-muted-foreground">Không gian Việt hóa riêng tư</p>
              </div>
            </div>
            <p className="text-balance text-5xl font-black tracking-tight text-foreground">
              Quyền quản trị cho công việc dịch.
            </p>
            <p className="mt-5 text-lg font-medium leading-8 text-muted-foreground">
              Quản lý chuỗi trong không gian dịch, hàng đợi AI, bộ nhớ từ điển, quy tắc bảng thuật ngữ và tài nguyên dịch sẵn
              sàng xuất từ một bảng điều khiển bảo mật.
            </p>
            <div className="mt-8 grid gap-3 text-sm font-semibold text-foreground">
              {['Chế độ một quản trị viên', 'Quyền Super Admin', 'Cookie phiên, tùy chọn ghi nhớ 30 ngày'].map(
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
              <p className="text-xs font-black uppercase tracking-[0.28em] text-primary">Đăng nhập bảo mật</p>
              <h1 className="mt-2 text-3xl font-black tracking-tight text-foreground">Chào mừng trở lại</h1>
              <p className="mt-2 text-sm font-semibold text-muted-foreground">Đăng nhập với tư cách quản trị viên không gian dịch.</p>
            </div>
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl border border-blue-300/50 bg-blue-500/10 text-blue-700">
              <ShieldCheck className="h-6 w-6" />
            </span>
          </div>

          <form className="space-y-5" onSubmit={handleSubmit}>
            <label className="block">
              <span className="mb-2 block text-xs font-black uppercase tracking-[0.18em] text-muted-foreground">
                Tên đăng nhập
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
                Mật khẩu
              </span>
              <span className="flex min-h-12 items-center gap-3 rounded-2xl border border-input bg-white px-4 shadow-sm focus-within:border-primary focus-within:ring-4 focus-within:ring-primary/10">
                <KeyRound className="h-5 w-5 text-muted-foreground" />
                <input
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="current-password"
                  className="min-w-0 flex-1 bg-transparent text-base font-semibold outline-none"
                  placeholder="Mật khẩu quản trị"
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
                <span className="block text-sm font-bold text-foreground">Ghi nhớ trình duyệt này trong 30 ngày</span>
                <span className="mt-1 block text-xs font-semibold leading-5 text-muted-foreground">
                  Bỏ trống để chỉ đăng nhập trong phiên trình duyệt, hết hạn khi phiên trình duyệt kết thúc.
                </span>
              </span>
            </label>

            {errorMessage ? (
              <div role="alert" className="rounded-2xl border border-rose-300/70 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-700">
                {errorMessage}
              </div>
            ) : null}

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-12 w-full items-center justify-center gap-3 rounded-2xl bg-primary px-5 py-3 text-base font-black text-primary-foreground shadow-lg shadow-blue-950/18 transition hover:-translate-y-0.5 hover:bg-blue-600 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <LockKeyhole className="h-5 w-5" />
              {submitting ? 'Đang đăng nhập…' : 'Đăng nhập'}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
