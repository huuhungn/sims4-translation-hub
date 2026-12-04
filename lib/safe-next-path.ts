const DEFAULT_NEXT_PATH = '/dashboard';
const PARSE_BASE = 'http://next-path.invalid';

function isLoginPath(pathname: string): boolean {
  return pathname === '/login' || pathname.startsWith('/login/');
}

/**
 * Returns a same-origin path to continue to after login, or the dashboard.
 * The value is normalized first, so dot segments ("/..//host") cannot turn into a
 * protocol-relative "//host" once a redirect strips the origin.
 */
export function getSafeNextPath(value: string | null | undefined): string {
  if (!value || !value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\') || /[\u0000-\u001f\u007f]/.test(value)) {
    return DEFAULT_NEXT_PATH;
  }

  let url: URL;
  try {
    url = new URL(value, PARSE_BASE);
  } catch {
    return DEFAULT_NEXT_PATH;
  }
  if (url.origin !== PARSE_BASE || url.pathname.startsWith('//') || url.pathname.includes('\\') || isLoginPath(url.pathname)) {
    return DEFAULT_NEXT_PATH;
  }
  return `${url.pathname}${url.search}${url.hash}`;
}
