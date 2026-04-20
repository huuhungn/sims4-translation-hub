import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export function middleware(req: NextRequest) {
  // Allow API routes to be accessed without basic auth for now
  // (e.g. if an external cron triggers an API, or n8n posts to it).
  // If you want API protected too, simply remove this check.
  if (req.nextUrl.pathname.startsWith('/api')) {
    return NextResponse.next();
  }

  const basicAuth = req.headers.get('authorization');
  const url = req.nextUrl;

  // The expected credentials are: admin : <ADMIN_PASSWORD>
  // We strictly check the password only against process.env.ADMIN_PASSWORD
  if (basicAuth) {
    const authValue = basicAuth.split(' ')[1];
    const [user, pwd] = atob(authValue).split(':');

    if (user === 'admin' && pwd === process.env.ADMIN_PASSWORD) {
      return NextResponse.next();
    }
  }

  url.pathname = '/api/auth'; // Not actually used, just a dummy redirect trigger
  return new NextResponse('Auth required', {
    status: 401,
    headers: {
      'WWW-Authenticate': 'Basic realm="Secure Dashboard"',
    },
  });
}

export const config = {
  // Match all routes except standard Next.js assets
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
