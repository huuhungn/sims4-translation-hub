'use client';

import { useSyncExternalStore } from 'react';
import { Monitor, Moon, Sun } from 'lucide-react';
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

/** Reveals the new theme as a circle growing from the button; a plain switch without the API or with reduced motion. */
function revealTheme(theme: Theme, origin: DOMRect) {
  const root = document.documentElement;
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia(DARK_QUERY).matches);
  if (
    dark === root.classList.contains('dark') ||
    typeof document.startViewTransition !== 'function' ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  ) {
    setTheme(theme);
    return;
  }
  const x = origin.left + origin.width / 2;
  const y = origin.top + origin.height / 2;
  const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  document
    .startViewTransition(() => setTheme(theme))
    .ready.then(() => {
      root.animate(
        { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', pseudoElement: '::view-transition-new(root)' }
      );
    })
    // A skipped transition (hidden tab, second click) still switched the theme.
    .catch(() => {});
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

export function ThemeToggle({ className }: { className?: string }) {
  const theme = useSyncExternalStore(subscribe, readTheme, () => 'system' as Theme);
  const Icon = ICON[theme];
  const next = NEXT_THEME[theme];

  return (
    <button
      type="button"
      onClick={(event) => revealTheme(next, event.currentTarget.getBoundingClientRect())}
      aria-label={`Giao diện: ${LABEL[theme]}. Chuyển sang ${LABEL[next]}.`}
      title={`Giao diện: ${LABEL[theme]}`}
      className={className}
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}
