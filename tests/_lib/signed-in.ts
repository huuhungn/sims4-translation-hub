import { ADMIN_SESSION_COOKIE_NAME, createAdminSessionToken } from '@/lib/admin-session';

/** Headers of a request from a signed-in admin, for tests that call a route handler without the proxy. */
export async function signedInHeaders(): Promise<{ cookie: string }> {
  return { cookie: `${ADMIN_SESSION_COOKIE_NAME}=${await createAdminSessionToken({ remember: false })}` };
}
