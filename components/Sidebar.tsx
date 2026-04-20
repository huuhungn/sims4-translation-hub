'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LayoutDashboard, CheckSquare, BotMessageSquare, Languages, UploadCloud } from 'lucide-react';
import { cn } from '@/lib/utils';

export function Sidebar() {
  const pathname = usePathname();

  const navItems = [
    { name: 'Dashboard', href: '/', icon: LayoutDashboard },
    { name: 'Upload Data', href: '/ingest', icon: UploadCloud },
    { name: 'Review Queue', href: '/review', icon: CheckSquare },
    { name: 'Prompt Settings', href: '/prompts', icon: BotMessageSquare },
  ];

  return (
    <div className="flex h-screen w-72 flex-col bg-zinc-950 text-zinc-300 border-r border-zinc-800 transition-all duration-300 shadow-2xl z-20 relative">
      <div className="flex h-16 items-center px-6 border-b border-zinc-800/60">
        <div className="flex items-center gap-3">
          <div className="bg-gradient-to-tr from-blue-600 to-indigo-500 p-2 rounded-xl shadow-[0_0_15px_rgba(37,99,235,0.4)]">
            <Languages className="h-5 w-5 text-white" />
          </div>
          <h1 className="text-sm font-bold tracking-widest text-zinc-100 uppercase">
            Sims 4 Hub
          </h1>
        </div>
      </div>
      
      <nav className="flex-1 space-y-2 p-4 mt-4">
        {navItems.map((item) => {
          const isActive = pathname === item.href;
          return (
            <Link
              key={item.name}
              href={item.href}
              className={cn(
                'group flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold transition-all duration-200',
                isActive
                  ? 'bg-blue-600/15 text-blue-400 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.05)] border border-blue-500/20'
                  : 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-100 border border-transparent'
              )}
            >
              <item.icon className={cn("h-[18px] w-[18px] transition-colors duration-200", isActive ? "text-blue-500" : "text-zinc-500 group-hover:text-zinc-300")} />
              {item.name}
            </Link>
          );
        })}
      </nav>
      
      <div className="border-t border-zinc-800/60 p-4">
        <div className="flex items-center gap-3 rounded-xl p-2.5 hover:bg-zinc-900 transition-all duration-200 cursor-pointer border border-transparent hover:border-zinc-800">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-zinc-700 to-zinc-800 border border-zinc-600 shadow-inner">
            <span className="text-[11px] font-black text-zinc-300 tracking-wider">AD</span>
          </div>
          <div className="flex flex-col">
            <span className="text-sm font-bold text-zinc-200">Administrator</span>
            <span className="text-xs font-medium text-zinc-500">System Admin</span>
          </div>
        </div>
      </div>
    </div>
  );
}
