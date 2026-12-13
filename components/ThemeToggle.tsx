'use client';

import { useSyncExternalStore } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
import { cn } from '@/lib/utils';
import { THEME_STORAGE_KEY } from '@/lib/theme';

type Theme = 'light' | 'dark' | 'system';

const DARK_QUERY = '(prefers-color-scheme: dark)';
const NEXT_THEME: Record<Theme, Theme> = { system: 'light', light: 'dark', dark: 'system' };
const LABEL: Record<Theme, string> = { system: 'Theo hệ thống', light: 'Sáng', dark: 'Tối' };
const ICON = { system: Monitor, light: Sun, dark: Moon };
const listeners = new Set<() => void>();
// Holds the choice when storage is blocked or a write fails, so the toggle keeps cycling.
let memoryTheme: Theme | null = null;

function readTheme(): Theme {
  if (memoryTheme) return memoryTheme;
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    return stored === 'light' || stored === 'dark' ? stored : 'system';
  } catch {
    return 'system';
  }
}

function applyTheme(theme: Theme) {
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia(DARK_QUERY).matches);
  document.documentElement.classList.toggle('dark', dark);
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
}

function setTheme(theme: Theme) {
  try {
    if (theme === 'system') localStorage.removeItem(THEME_STORAGE_KEY);
    else localStorage.setItem(THEME_STORAGE_KEY, theme);
    memoryTheme = null;
  } catch {
    // Storage can be blocked; the choice then lasts for this page view only.
    memoryTheme = theme;
  }
  applyTheme(theme);
  listeners.forEach((listener) => listener());
}

function subscribe(onChange: () => void) {
  const media = window.matchMedia(DARK_QUERY);
  // Follow OS changes live while in system mode, and theme changes made in other tabs.
  const sync = () => {
    applyTheme(readTheme());
    onChange();
  };
  // Catch up on changes made while no toggle was mounted (for example on the login page).
  applyTheme(readTheme());
  media.addEventListener('change', sync);
  window.addEventListener('storage', sync);
  listeners.add(onChange);
  return () => {
    media.removeEventListener('change', sync);
    window.removeEventListener('storage', sync);
    listeners.delete(onChange);
  };
}

export function ThemeToggle({ collapsed = false }: { collapsed?: boolean }) {
  const theme = useSyncExternalStore(subscribe, readTheme, () => 'system' as Theme);
  const Icon = ICON[theme];
  const next = NEXT_THEME[theme];

  return (
    <button
      type="button"
      onClick={() => setTheme(next)}
      aria-label={`Giao diện: ${LABEL[theme]}. Chuyển sang ${LABEL[next]}.`}
      title={collapsed ? `Giao diện: ${LABEL[theme]}` : undefined}
      className={cn(
        'inline-flex min-h-11 w-full items-center rounded-xl border border-white/20 bg-white/8 px-3 py-2 text-xs font-bold text-sidebar-foreground/88 transition-all duration-200 hover:border-white/30 hover:bg-white/14 hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sims-plumbob/70',
        collapsed ? 'justify-center' : 'justify-between'
      )}
    >
      <Icon className="h-4 w-4" />
      <span
        className={cn(
          'whitespace-nowrap transition-all duration-300',
          collapsed ? 'w-0 overflow-hidden opacity-0' : 'w-auto opacity-100'
        )}
      >
        Giao diện: {LABEL[theme]}
      </span>
    </button>
  );
}
