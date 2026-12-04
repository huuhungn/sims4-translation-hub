const DEFAULT_NEXT_PATH = '/dashboard';

/**
 * Returns a same-origin path to continue to after login, or the dashboard.
 * Rejects protocol-relative values ("//host", "/\host") that browsers resolve to another origin.
 */
export function getSafeNextPath(value: string | null | undefined): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) {
    return DEFAULT_NEXT_PATH;
  }
  if (/[\u0000-\u001f\u007f]/.test(value) || value === '/login' || value.startsWith('/login?') || value.startsWith('/login/')) {
    return DEFAULT_NEXT_PATH;
  }
  return value;
}
