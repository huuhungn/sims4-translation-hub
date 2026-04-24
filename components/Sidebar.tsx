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
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { cn } from '@/lib/utils';

export function Sidebar() {
  const pathname = usePathname();
  const [isCollapsed, setIsCollapsed] = useState(false);

  const navItems = [
    { name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
    { name: 'Workspace', href: '/workspace', icon: CheckSquare },
    { name: 'Projects', href: '/projects', icon: FolderKanban },
    { name: 'Dictionary', href: '/dictionary', icon: Database },
    { name: 'Memory', href: '/memory', icon: BrainCircuit },
    { name: 'Glossary', href: '/glossary', icon: Languages },
    { name: 'Upload CSV', href: '/upload', icon: UploadCloud },
    { name: 'Prompt Settings', href: '/prompts', icon: BotMessageSquare },
  ];

  return (
    <aside
      className={cn(
        'relative z-20 flex h-screen shrink-0 flex-col border-r border-zinc-800 bg-zinc-950 text-zinc-300 shadow-2xl transition-all duration-300',
        isCollapsed ? 'w-20' : 'w-64'
      )}
    >
      <div
        className={cn(
          'flex h-16 items-center border-b border-zinc-800/60',
          isCollapsed ? 'justify-center px-2' : 'px-5'
        )}
      >
        <div className={cn('flex items-center', isCollapsed ? 'justify-center' : 'gap-3')}>
          <div className="bg-gradient-to-tr from-blue-600 to-indigo-500 p-2 rounded-xl shadow-[0_0_15px_rgba(37,99,235,0.4)]">
            <Languages className="h-5 w-5 text-white" />
          </div>
          <h1
            className={cn(
              'text-sm font-bold tracking-widest text-zinc-100 uppercase transition-all duration-300',
              isCollapsed ? 'w-0 overflow-hidden opacity-0' : 'w-auto opacity-100'
            )}
          >
            Sims 4 Hub
          </h1>
        </div>
      </div>

      <nav className="mt-4 flex-1 space-y-2 px-3">
        {navItems.map((item) => {
          const isActive = pathname === item.href;
          return (
            <Link
              key={item.name}
              href={item.href}
              title={isCollapsed ? item.name : undefined}
              aria-label={item.name}
              className={cn(
                'group flex rounded-lg py-2.5 text-sm font-semibold transition-all duration-200',
                isCollapsed ? 'justify-center px-2' : 'items-center gap-3 px-3',
                isActive
                  ? 'bg-blue-600/15 text-blue-400 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)] border border-blue-500/20'
                  : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100 border border-transparent'
              )}
            >
              <item.icon
                className={cn(
                  'h-[18px] w-[18px] shrink-0 transition-colors duration-200',
                  isActive ? 'text-blue-500' : 'text-zinc-500 group-hover:text-zinc-300'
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

      <div className="border-t border-zinc-800/60 p-3">
        <div
          className={cn(
            'flex items-center rounded-xl border border-transparent p-2.5 transition-all duration-200 hover:border-zinc-800 hover:bg-zinc-900',
            isCollapsed ? 'justify-center' : 'gap-3'
          )}
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-full border border-zinc-600 bg-gradient-to-br from-zinc-700 to-zinc-800 shadow-inner">
            <span className="text-[11px] font-black text-zinc-300 tracking-wider">AD</span>
          </div>
          <div
            className={cn(
              'flex flex-col transition-all duration-300',
              isCollapsed ? 'w-0 overflow-hidden opacity-0' : 'w-auto opacity-100'
            )}
          >
            <span className="text-sm font-bold text-zinc-200">Administrator</span>
            <span className="text-xs font-medium text-zinc-500">System Admin</span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setIsCollapsed((current) => !current)}
          className={cn(
            'mt-3 inline-flex w-full items-center rounded-xl border border-zinc-800 bg-zinc-900/70 px-3 py-2 text-xs font-semibold text-zinc-300 transition-all duration-200 hover:border-zinc-700 hover:text-zinc-100',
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
