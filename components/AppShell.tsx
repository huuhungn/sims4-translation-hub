'use client';

import { useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { MotionConfig } from 'framer-motion';
import { Languages, Menu, Search } from 'lucide-react';
import { CommandPalette } from '@/components/CommandPalette';
import { Sidebar } from '@/components/Sidebar';
import { pageTitle } from '@/components/nav-items';

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  // framer-motion animations ignore the CSS reduced-motion rule; this makes them honor the OS setting too.
  return (
    <MotionConfig reducedMotion="user">
      <title>{pageTitle(pathname)}</title>
      <AppShellContent>{children}</AppShellContent>
    </MotionConfig>
  );
}

function AppShellContent({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isAuthPage = pathname === '/login' || pathname?.startsWith('/login/');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [navPathname, setNavPathname] = useState(pathname);
  // Any route change closes the drawer, including logout and the back gesture, not only nav clicks.
  if (pathname !== navPathname) {
    setNavPathname(pathname);
    setMobileNavOpen(false);
  }

  const menuButtonRef = useRef<HTMLButtonElement>(null);

  // While open the drawer is modal: the page column is inert, focus moves in and returns to the menu button on close.
  useEffect(() => {
    if (!mobileNavOpen) return;
    const close = () => setMobileNavOpen(false);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    const desktop = window.matchMedia('(min-width: 48rem)');
    const onBreakpoint = (event: MediaQueryListEvent) => {
      if (event.matches) close();
    };
    window.addEventListener('keydown', onKeyDown);
    desktop.addEventListener('change', onBreakpoint);
    document.getElementById('app-sidebar')?.querySelector<HTMLElement>('a[href]')?.focus();
    const menuButton = menuButtonRef.current;
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      desktop.removeEventListener('change', onBreakpoint);
      menuButton?.focus();
    };
  }, [mobileNavOpen]);

  useEffect(() => {
    if (isAuthPage) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'k' || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      event.preventDefault();
      // Another open dialog may hold typed text: leave it alone.
      if (document.querySelector('dialog[open]')) return;
      setMobileNavOpen(false);
      setPaletteOpen(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isAuthPage]);

  if (isAuthPage) {
    return <main className="relative isolate min-h-screen w-full flex-1 overflow-y-auto">{children}</main>;
  }

  return (
    <>
      <a
        href="#main-content"
        className="sr-only z-50 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground focus:not-sr-only focus:fixed focus:left-3 focus:top-3"
      >
        Chuyển tới nội dung chính
      </a>
      <Sidebar
        mobileOpen={mobileNavOpen}
        onMobileClose={() => setMobileNavOpen(false)}
        onOpenPalette={() => {
          setMobileNavOpen(false);
          setPaletteOpen(true);
        }}
      />
      {paletteOpen ? <CommandPalette onClose={() => setPaletteOpen(false)} /> : null}
      {mobileNavOpen ? (
        <button
          type="button"
          aria-label="Đóng menu điều hướng"
          onClick={() => setMobileNavOpen(false)}
          className="fixed inset-0 z-30 bg-slate-950/45 backdrop-blur-[2px] md:hidden"
        />
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col" inert={mobileNavOpen}>
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-sidebar-foreground/15 bg-sidebar px-4 text-sidebar-foreground md:hidden">
          <button
            ref={menuButtonRef}
            type="button"
            onClick={() => setMobileNavOpen(true)}
            aria-label="Mở menu điều hướng"
            aria-expanded={mobileNavOpen}
            aria-controls="app-sidebar"
            className="-ml-2 inline-flex h-11 w-11 items-center justify-center rounded-lg transition-colors hover:bg-white/12 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sims-plumbob/70"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="rounded-lg border border-white/15 bg-sims-plumbob p-1.5">
            <Languages className="h-4 w-4 text-white" />
          </div>
          <span className="text-sm font-bold uppercase tracking-widest">Sims 4 Hub</span>
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            aria-label="Tìm nhanh"
            className="-mr-2 ml-auto inline-flex h-11 w-11 items-center justify-center rounded-lg transition-colors hover:bg-white/12 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sims-plumbob/70"
          >
            <Search className="h-5 w-5" />
          </button>
        </header>
        <main
          id="main-content"
          tabIndex={-1}
          className="relative isolate w-full flex-1 overflow-y-auto transition-all duration-300 focus:outline-none"
        >{children}</main>
      </div>
    </>
  );
}
