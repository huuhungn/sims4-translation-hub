import { ADMIN_SESSION_COOKIE_NAME, getBasicAuthUser, verifyAdminSessionToken } from '@/lib/admin-session';
import { AppError } from '@/lib/errors';

// Also the key that finds a person's own human draft (translation_suggestions.created_by): a new name hides old drafts.
const SESSION_ACTOR = 'admin@sims4.local';
const MAX_LABEL_LENGTH = 64;

type ActorRequest = {
  headers: Pick<Headers, 'get'>;
  cookies: { get(name: string): { value: string } | undefined };
};

/**
 * The name stored for a write, taken from the sign-in that proxy.ts accepts, in the same order. A client-set
 * `x-editor-id` header never names a session user; with Basic auth (the MCP client, ops scripts) it is only a label.
 */
export async function resolveRequestActor(request: ActorRequest): Promise<string> {
  if (await verifyAdminSessionToken(request.cookies.get(ADMIN_SESSION_COOKIE_NAME)?.value)) {
    return SESSION_ACTOR;
  }
  if (getBasicAuthUser(request.headers.get('authorization'))) {
    const label = request.headers.get('x-editor-id')?.replace(/[^A-Za-z0-9._@-]/g, '').slice(0, MAX_LABEL_LENGTH);
    return `mcp:${label || 'default'}`;
  }
  throw new AppError('Admin authentication is required for this API route.', 401, 'UNAUTHORIZED');
}
