'use client';

import { usePathname } from 'next/navigation';
import { Sidebar } from '@/components/Sidebar';

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isAuthPage = pathname === '/login' || pathname?.startsWith('/login/');

  if (isAuthPage) {
    return <main className="relative isolate min-h-screen w-full flex-1 overflow-y-auto">{children}</main>;
  }

  return (
    <>
      <Sidebar />
      <main className="relative isolate w-full flex-1 overflow-y-auto transition-all duration-300">{children}</main>
    </>
  );
}
