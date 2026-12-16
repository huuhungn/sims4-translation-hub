// Statuses that no automated writer (AI run, evaluation, ingest, delete, autosave) may overwrite, demote or remove:
// approved text and a human's own edit. Every protected-status check reads this list.
export const PROTECTED_STATUSES = ['approved', 'human_edited'] as const;

export type ProtectedStatus = (typeof PROTECTED_STATUSES)[number];

export function isProtectedStatus(status: string | null | undefined): status is ProtectedStatus {
  return (PROTECTED_STATUSES as readonly string[]).includes(status ?? '');
}

// `('approved', 'human_edited')`: inlined as SQL text, not bound parameters, so the queries keep the text they had.
export const PROTECTED_STATUS_SQL_LIST = `(${PROTECTED_STATUSES.map((status) => `'${status}'`).join(', ')})`;
