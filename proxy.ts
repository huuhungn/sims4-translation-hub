import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

const PUBLIC_API_PREFIXES = [
  '/api/debug/seed',
  '/api/workspace',
  '/api/glossary',
  '/api/translations',
  '/api/evaluate',
  '/api/ingest',
  '/api/ollama/models',
  '/api/prompts',
];

function isPublicApiPath(pathname: string): boolean {
  return PUBLIC_API_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

function hasValidAdminBasicAuth(request: NextRequest): boolean {
  const authHeader = request.headers.get('authorization');
  if (!authHeader?.startsWith('Basic ')) {
    return false;
  }

  const encoded = authHeader.slice('Basic '.length).trim();
  if (!encoded) {
    return false;
  }

  try {
    const decoded = atob(encoded);
    const separatorIndex = decoded.indexOf(':');
    if (separatorIndex === -1) {
      return false;
    }

    const user = decoded.slice(0, separatorIndex);
    const password = decoded.slice(separatorIndex + 1);

    return user === 'admin' && password === process.env.ADMIN_PASSWORD;
  } catch {
    return false;
  }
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
    {
      status: 401,
      headers: {
        'WWW-Authenticate': 'Basic realm="Sims 4 Translation Hub"',
      },
    }
  );
}

function unauthorizedPageResponse(): NextResponse {
  return new NextResponse('Auth required', {
    status: 401,
    headers: {
      'WWW-Authenticate': 'Basic realm="Secure Dashboard"',
    },
  });
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname === '/api/debug/seed') {
    return NextResponse.next();
  }

  if (pathname.startsWith('/api')) {
    if (isPublicApiPath(pathname)) {
      return NextResponse.next();
    }

    if (hasValidAdminBasicAuth(request)) {
      return NextResponse.next();
    }

    return unauthorizedApiResponse();
  }

  if (hasValidAdminBasicAuth(request)) {
    return NextResponse.next();
  }

  return unauthorizedPageResponse();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt).*)'],
};
