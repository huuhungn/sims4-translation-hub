import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  ADMIN_REMEMBER_MAX_AGE_SECONDS,
  ADMIN_SESSION_COOKIE_NAME,
  createAdminSessionToken,
  getAdminUser,
  getPasswordThrottleResponse,
  isValidAdminPassword,
} from '@/lib/admin-session';

const loginSchema = z.object({
  username: z.string().trim(),
  password: z.string(),
  remember: z.boolean().default(false),
});

export async function POST(request: NextRequest) {
  // Another website can post a form or text body from the owner's browser and use up the failed attempts.
  // JSON needs a CORS preflight, which this app never grants.
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    return NextResponse.json(
      { success: false, error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Send the sign-in request as JSON.' } },
      { status: 415 }
    );
  }

  const parsed = loginSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || !isValidAdminPassword(parsed.data.username, parsed.data.password)) {
    return (
      getPasswordThrottleResponse() ??
      NextResponse.json(
        {
          success: false,
          error: {
            code: 'INVALID_CREDENTIALS',
            message: 'Invalid administrator credentials.',
          },
        },
        { status: 401 }
      )
    );
  }

  const token = await createAdminSessionToken({ remember: parsed.data.remember });
  const response = NextResponse.json({
    success: true,
    data: {
      user: getAdminUser(),
    },
  });
  response.cookies.set(ADMIN_SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    ...(parsed.data.remember ? { maxAge: ADMIN_REMEMBER_MAX_AGE_SECONDS } : {}),
  });
  return response;
}
