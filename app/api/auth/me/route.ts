import { NextRequest, NextResponse } from 'next/server';
import {
  ADMIN_SESSION_COOKIE_NAME,
  getAdminUser,
  getBasicAuthUser,
  verifyAdminSessionToken,
} from '@/lib/admin-session';

export async function GET(request: NextRequest) {
  const session = await verifyAdminSessionToken(request.cookies.get(ADMIN_SESSION_COOKIE_NAME)?.value);
  const basicUser = getBasicAuthUser(request.headers.get('authorization'));
  const authenticated = Boolean(session || basicUser);

  return NextResponse.json({
    success: true,
    data: authenticated
      ? {
          authenticated: true,
          user: getAdminUser(),
        }
      : {
          authenticated: false,
          user: null,
        },
  });
}
