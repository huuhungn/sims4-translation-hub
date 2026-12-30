import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { getSessionSecret } from '@/lib/admin-session';
import { AppError } from '@/lib/errors';

const CONFIRMATION_TTL_MS = 10 * 60 * 1000;

/** What a person confirmed: the same delete, for the same signed-in actor, and nothing wider. */
export interface BulkDeleteConfirmationScope {
  actor: string;
  fileId: string;
  status?: string;
  search?: string;
  includeApproved: boolean;
}

/** The delete of a whole mod project (`deleteProjectCascade`). */
export interface ProjectDeleteConfirmationScope {
  actor: string;
  projectId: string;
}

type ConfirmationScope = BulkDeleteConfirmationScope | ProjectDeleteConfirmationScope;

export class ConfirmationRequiredError extends AppError {
  constructor(reason: string, scope: ConfirmationScope) {
    const route = 'projectId' in scope
      ? `/api/projects/${scope.projectId}/delete-confirmation`
      : '/api/workspace/strings/bulk-delete/confirmation';
    super(
      `${reason} Request a new token from ${route} and send it as confirmationToken.`,
      409,
      'CONFIRMATION_REQUIRED'
    );
    this.name = 'ConfirmationRequiredError';
  }
}

/** Names the rows of one delete: how many, and a digest of their ids. Takes the ids in ascending order. */
export function bulkDeleteRowSet(ids: number[]): string {
  return `${ids.length}-${createHash('sha256').update(ids.join(',')).digest('base64url')}`;
}

function sign(scope: ConfirmationScope, expiresAt: string, rowSet: string): string {
  // The prefix keeps these signatures apart from each other and from the session cookie, which is signed with the same secret.
  const payload = 'projectId' in scope
    ? `project-delete-confirmation\n${JSON.stringify([scope.actor, scope.projectId, expiresAt, rowSet])}`
    : `bulk-delete-confirmation\n${JSON.stringify([
        scope.actor,
        scope.fileId,
        scope.status ?? null,
        scope.search?.trim() || null,
        scope.includeApproved,
        expiresAt,
        rowSet,
      ])}`;
  return createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
}

export function createBulkDeleteConfirmationToken(scope: ConfirmationScope, ids: number[]): string {
  const expiresAt = String(Date.now() + CONFIRMATION_TTL_MS);
  const rowSet = bulkDeleteRowSet(ids);
  return [expiresAt, rowSet, sign(scope, expiresAt, rowSet)].join('.');
}

/** The `bulkDeleteRowSet` the person confirmed. Throws unless the token was issued for exactly this scope. */
export function readBulkDeleteConfirmationToken(scope: ConfirmationScope, token: string | undefined): string {
  if (!token) throw new ConfirmationRequiredError('Deleting a whole scope needs a confirmation token.', scope);

  const [expiresAt, rowSet = '', signature = '', ...rest] = token.split('.');
  const given = Buffer.from(signature);
  const expected = Buffer.from(sign(scope, expiresAt, rowSet));
  if (rest.length > 0 || given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new ConfirmationRequiredError('The confirmation token does not match this delete.', scope);
  }
  if (Number(expiresAt) < Date.now()) throw new ConfirmationRequiredError('The confirmation token has expired.', scope);
  return rowSet;
}
