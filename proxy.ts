import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import {
  ADMIN_SESSION_COOKIE_NAME,
  getBasicAuthUser,
  verifyAdminSessionToken,
} from '@/lib/admin-session';

const PUBLIC_API_PREFIXES = [
  '/api/debug/seed',
  '/api/auth',
];

const PUBLIC_PAGE_PREFIXES = ['/login'];

function isPublicApiPath(pathname: string): boolean {
  return PUBLIC_API_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

function isPublicPagePath(pathname: string): boolean {
  return PUBLIC_PAGE_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function unauthorizedApiResponse(): NextResponse {
  return NextResponse.json(
    {
      success: false,
      error: {
        code: 'UNAUTHORIZED',
        message: 'Admin authentication is required for this API route.',
      },
    },
    { status: 401 }
  );
}

async function getSessionAdmin(request: NextRequest) {
  const session = await verifyAdminSessionToken(request.cookies.get(ADMIN_SESSION_COOKIE_NAME)?.value);
  if (session) {
    return session;
  }

  return null;
}

async function getApiAuthenticatedAdmin(request: NextRequest) {
  const session = await getSessionAdmin(request);
  if (session) {
    return session;
  }

  return getBasicAuthUser(request.headers.get('authorization'));
}

function buildLoginRedirect(request: NextRequest): NextResponse {
  const loginUrl = new URL('/login', request.nextUrl);
  const nextPath = `${request.nextUrl.pathname}${request.nextUrl.search}`;
  if (nextPath && nextPath !== '/login') {
    loginUrl.searchParams.set('next', nextPath);
  }
  return NextResponse.redirect(loginUrl);
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname === '/api/debug/seed') {
    return NextResponse.next();
  }

  if (pathname.startsWith('/api')) {
    if (isPublicApiPath(pathname)) {
      return NextResponse.next();
    }

    if (await getApiAuthenticatedAdmin(request)) {
      return NextResponse.next();
    }

    return unauthorizedApiResponse();
  }

  const admin = await getSessionAdmin(request);

  if (isPublicPagePath(pathname)) {
    if (admin) {
      const nextPath = request.nextUrl.searchParams.get('next');
      return NextResponse.redirect(new URL(nextPath && nextPath.startsWith('/') ? nextPath : '/dashboard', request.nextUrl));
    }
    return NextResponse.next();
  }

  if (admin) {
    return NextResponse.next();
  }

  return buildLoginRedirect(request);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt).*)'],
};
