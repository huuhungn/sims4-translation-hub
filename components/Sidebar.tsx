'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState, useSyncExternalStore } from 'react';
import type { MouseEvent } from 'react';
import {
  Database,
  LayoutDashboard,
  CheckSquare,
  BotMessageSquare,
  Languages,
  UploadCloud,
  FolderKanban,
  BrainCircuit,
  PackageOpen,
  ArrowRightLeft,
  BookOpenText,
  ListChecks,
  ChevronLeft,
  ChevronRight,
  ServerCog,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { ThemeToggle } from '@/components/ThemeToggle';

// Same breakpoint as Tailwind's md (48rem), so it tracks the user's font size like the CSS does.
const MOBILE_QUERY = '(width < 48rem)';
const subscribeMobile = (onChange: () => void) => {
  const query = window.matchMedia(MOBILE_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
};

export function Sidebar({ mobileOpen = false, onMobileClose }: { mobileOpen?: boolean; onMobileClose?: () => void }) {
  const pathname = usePathname();
  const router = useRouter();
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const isMobile = useSyncExternalStore(subscribeMobile, () => window.matchMedia(MOBILE_QUERY).matches, () => false);
  // The mobile drawer always shows labels; the collapsed rail is a desktop preference.
  const collapsed = isCollapsed && !mobileOpen;

  const toggleCollapsed = () => setIsCollapsed((current) => !current);

  const handleNavClick = (event: MouseEvent<HTMLAnchorElement>, href: string) => {
    onMobileClose?.();
    if (href === '/workspace' && pathname === '/workspace') {
      event.preventDefault();
      router.replace('/workspace');
    }
  };

  const navItems = [
    { name: 'Tổng quan', href: '/dashboard', icon: LayoutDashboard },
    { name: 'Không gian dịch', href: '/workspace', icon: CheckSquare },
    { name: 'Tác vụ AI', href: '/ai-tasks', icon: ListChecks },
    { name: 'Dự án', href: '/projects', icon: FolderKanban },
    { name: 'Từ điển', href: '/dictionary', icon: Database },
    { name: 'Pack', href: '/packs', icon: PackageOpen },
    { name: 'Bộ nhớ', href: '/memory', icon: BrainCircuit },
    { name: 'Bảng thuật ngữ', href: '/glossary', icon: Languages },
    { name: 'Tải lên CSV', href: '/upload', icon: UploadCloud },
    { name: 'Chuyển đổi', href: '/converter', icon: ArrowRightLeft },
    { name: 'Cài đặt prompt', href: '/prompts', icon: BotMessageSquare },
    { name: 'Kho tri thức', href: '/knowledge-base', icon: ServerCog },
    { name: 'Tài liệu', href: '/docs', icon: BookOpenText },
  ];

  return (
    <aside
      id="app-sidebar"
      // Closed off-canvas drawer: keep it out of the tab order and the accessibility tree.
      inert={isMobile && !mobileOpen}
      className={cn(
        'fixed inset-y-0 left-0 z-40 flex h-screen w-72 shrink-0 flex-col border-r border-sidebar-foreground/15 bg-sidebar text-sidebar-foreground shadow-xl transition-[transform,width] duration-300 ease-out selection:bg-sims-sky/70 selection:text-sidebar-foreground motion-reduce:transition-none md:relative md:z-20 md:translate-x-0',
        mobileOpen ? 'translate-x-0' : '-translate-x-full',
        isCollapsed ? 'md:w-20' : 'md:w-64'
      )}
    >
      <div
        className={cn(
          'flex h-16 items-center border-b border-sidebar-foreground/15',
          collapsed ? 'justify-center px-2' : 'px-5'
        )}
      >
        <div className={cn('flex items-center', collapsed ? 'justify-center' : 'gap-3')}>
          <div className="rounded-xl border border-white/15 bg-sims-plumbob p-2 shadow-sm shadow-emerald-950/20">
            <Languages className="h-5 w-5 text-white" />
          </div>
          <h1
            className={cn(
              'text-sm font-bold tracking-widest text-sidebar-foreground uppercase transition-all duration-300',
              collapsed ? 'w-0 overflow-hidden opacity-0' : 'w-auto opacity-100'
            )}
          >
            Sims 4 Hub
          </h1>
        </div>
      </div>

      <nav aria-label="Điều hướng chính" className="sidebar-scrollbar mt-4 flex-1 space-y-2 overflow-y-auto px-3 pr-2 pb-2">
        {navItems.map((item) => {
          const isActive = pathname === item.href;
          return (
            <Link
              key={item.name}
              href={item.href}
              onClick={(event) => handleNavClick(event, item.href)}
              title={collapsed ? item.name : undefined}
              aria-label={item.name}
              className={cn(
                'group flex min-h-11 items-center rounded-lg py-2.5 text-sm font-semibold transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sims-plumbob/70',
                collapsed ? 'justify-center px-2' : 'items-center gap-3 px-3',
                isActive
                  ? 'border border-white/25 bg-white/18 text-sidebar-foreground shadow-[inset_0_1px_0_0_rgba(255,255,255,0.14)]'
                  : 'border border-transparent text-sidebar-foreground/88 hover:bg-white/12 hover:text-sidebar-foreground'
              )}
            >
              <item.icon
                className={cn(
                  'h-[18px] w-[18px] shrink-0 transition-colors duration-200',
                  isActive ? 'text-sims-plumbob' : 'text-sidebar-foreground/75 group-hover:text-sidebar-foreground'
                )}
              />
              <span
                className={cn(
                  'truncate transition-all duration-300',
                  collapsed ? 'w-0 overflow-hidden opacity-0' : 'w-auto opacity-100'
                )}
              >
                {item.name}
              </span>
            </Link>
          );
        })}
      </nav>

      <div className="space-y-2 border-t border-sidebar-foreground/15 p-3">
        <div
          className={cn(
            'flex items-center rounded-xl border border-transparent p-2.5 transition-all duration-200 hover:border-white/20 hover:bg-white/12',
            collapsed ? 'justify-center' : 'gap-3'
          )}
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-full border border-white/25 bg-white/16 shadow-inner">
            <span className="text-[11px] font-black tracking-wider text-sidebar-foreground">AD</span>
          </div>
          <div
            className={cn(
              'flex min-w-0 flex-col transition-all duration-300',
              collapsed ? 'w-0 overflow-hidden opacity-0' : 'w-auto opacity-100'
            )}
          >
            <span className="text-sm font-bold text-sidebar-foreground">Quản trị viên</span>
            <span className="mt-1 inline-flex w-fit items-center gap-1 rounded-full border border-emerald-200/30 bg-emerald-300/14 px-2 py-0.5 text-[10px] font-black uppercase tracking-wide text-emerald-100">
              <ShieldCheck className="h-3 w-3" />
              Quản trị viên
            </span>
          </div>
        </div>

        <ThemeToggle collapsed={collapsed} />

        <button
          type="button"
          onClick={async () => {
            setLoggingOut(true);
            try {
              const response = await fetch('/api/auth/logout', { method: 'POST' });
              if (!response.ok) {
                throw new Error('Yêu cầu đăng xuất thất bại');
              }
              router.replace('/login');
              router.refresh();
            } catch {
              setLoggingOut(false);
            }
          }}
          disabled={loggingOut}
          className={cn(
            'inline-flex min-h-11 w-full items-center rounded-xl border border-white/20 bg-white/8 px-3 py-2 text-xs font-bold text-sidebar-foreground/88 transition-all duration-200 hover:border-white/30 hover:bg-white/14 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sims-plumbob/70 disabled:cursor-not-allowed disabled:opacity-60',
            collapsed ? 'justify-center' : 'justify-between'
          )}
          aria-label="Đăng xuất"
          title={collapsed ? 'Đăng xuất' : undefined}
        >
          <LogOut className="h-4 w-4" />
          <span
            className={cn(
              'whitespace-nowrap transition-all duration-300',
              collapsed ? 'w-0 overflow-hidden opacity-0' : 'w-auto opacity-100'
            )}
          >
            {loggingOut ? 'Đang đăng xuất…' : 'Đăng xuất'}
          </span>
        </button>

        <button
          type="button"
          onClick={toggleCollapsed}
          className={cn(
            'hidden min-h-11 w-full items-center rounded-xl border border-white/20 bg-white/12 px-3 md:inline-flex py-2 text-xs font-bold text-sidebar-foreground/88 transition-all duration-200 hover:border-white/30 hover:bg-white/16 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sims-plumbob/70',
            collapsed ? 'justify-center' : 'justify-between'
          )}
          aria-label={collapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
        >
          {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          <span
            className={cn(
              'whitespace-nowrap transition-all duration-300',
              collapsed ? 'w-0 overflow-hidden opacity-0' : 'w-auto opacity-100'
            )}
          >
            {collapsed ? 'Mở rộng' : 'Thu gọn'}
          </span>
        </button>
      </div>
    </aside>
  );
}
