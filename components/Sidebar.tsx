'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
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
} from 'lucide-react';
import { cn } from '@/lib/utils';

export function Sidebar() {
  const pathname = usePathname();
  const [isCollapsed, setIsCollapsed] = useState(false);

  const navItems = [
    { name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
    { name: 'Workspace', href: '/workspace', icon: CheckSquare },
    { name: 'AI Tasks', href: '/ai-tasks', icon: ListChecks },
    { name: 'Projects', href: '/projects', icon: FolderKanban },
    { name: 'Dictionary', href: '/dictionary', icon: Database },
    { name: 'Packs', href: '/packs', icon: PackageOpen },
    { name: 'Memory', href: '/memory', icon: BrainCircuit },
    { name: 'Glossary', href: '/glossary', icon: Languages },
    { name: 'Upload CSV', href: '/upload', icon: UploadCloud },
    { name: 'Converter', href: '/converter', icon: ArrowRightLeft },
    { name: 'Prompt Settings', href: '/prompts', icon: BotMessageSquare },
    { name: 'Knowledge Base', href: '/knowledge-base', icon: ServerCog },
    { name: 'Docs', href: '/docs', icon: BookOpenText },
  ];

  return (
    <aside
      className={cn(
        'relative z-20 flex h-screen shrink-0 flex-col border-r border-sidebar-foreground/15 bg-sidebar text-sidebar-foreground shadow-xl transition-all duration-300 selection:bg-sims-sky/70 selection:text-sidebar-foreground',
        isCollapsed ? 'w-20' : 'w-64'
      )}
    >
      <div
        className={cn(
          'flex h-16 items-center border-b border-sidebar-foreground/15',
          isCollapsed ? 'justify-center px-2' : 'px-5'
        )}
      >
        <div className={cn('flex items-center', isCollapsed ? 'justify-center' : 'gap-3')}>
          <div className="rounded-xl border border-white/15 bg-sims-plumbob p-2 shadow-sm shadow-emerald-950/20">
            <Languages className="h-5 w-5 text-white" />
          </div>
          <h1
            className={cn(
              'text-sm font-bold tracking-widest text-sidebar-foreground uppercase transition-all duration-300',
              isCollapsed ? 'w-0 overflow-hidden opacity-0' : 'w-auto opacity-100'
            )}
          >
            Sims 4 Hub
          </h1>
        </div>
      </div>

      <nav className="mt-4 flex-1 space-y-2 overflow-y-auto px-3 pb-2">
        {navItems.map((item) => {
          const isActive = pathname === item.href;
          return (
            <Link
              key={item.name}
              href={item.href}
              title={isCollapsed ? item.name : undefined}
              aria-label={item.name}
              className={cn(
                'group flex min-h-11 items-center rounded-lg py-2.5 text-sm font-semibold transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sims-plumbob/70',
                isCollapsed ? 'justify-center px-2' : 'items-center gap-3 px-3',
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
                  isCollapsed ? 'w-0 overflow-hidden opacity-0' : 'w-auto opacity-100'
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
            isCollapsed ? 'justify-center' : 'gap-3'
          )}
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-full border border-white/25 bg-white/16 shadow-inner">
            <span className="text-[11px] font-black tracking-wider text-sidebar-foreground">AD</span>
          </div>
          <div
            className={cn(
              'flex flex-col transition-all duration-300',
              isCollapsed ? 'w-0 overflow-hidden opacity-0' : 'w-auto opacity-100'
            )}
          >
            <span className="text-sm font-bold text-sidebar-foreground">Administrator</span>
            <span className="text-xs font-semibold text-sidebar-foreground/78">System Admin</span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setIsCollapsed((current) => !current)}
          className={cn(
            'inline-flex min-h-11 w-full items-center rounded-xl border border-white/20 bg-white/12 px-3 py-2 text-xs font-bold text-sidebar-foreground/88 transition-all duration-200 hover:border-white/30 hover:bg-white/16 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sims-plumbob/70',
            isCollapsed ? 'justify-center' : 'justify-between'
          )}
          aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          {isCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          <span
            className={cn(
              'whitespace-nowrap transition-all duration-300',
              isCollapsed ? 'w-0 overflow-hidden opacity-0' : 'w-auto opacity-100'
            )}
          >
            {isCollapsed ? 'Expand' : 'Collapse'}
          </span>
        </button>
      </div>
    </aside>
  );
}
