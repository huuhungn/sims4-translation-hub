import { z } from 'zod';
import { TRANSLATION_STATUSES, type TranslationStatus } from '@/types';

// Undo of a workspace bulk approve: each row goes back to the status it had before, but only while it is still
// the approval this undo refers to (status approved at the version the approve wrote).

export type BulkApprovalUndoEntry = {
  id: number;
  previousStatus: TranslationStatus;
  approvedVersion: number;
};

export const bulkApprovalUndoSchema = z.object({
  entries: z
    .array(
      z.object({
        id: z.number().int().positive(),
        previousStatus: z.enum(TRANSLATION_STATUSES).refine((status) => status !== 'approved', {
          message: 'An undo cannot restore a row to approved.',
        }),
        approvedVersion: z.number().int().positive(),
      })
    )
    .min(1)
    .max(1000),
});

/** Entries for the rows a bulk approve actually changed; rows without both a previous status and a new version are left out. */
export function toBulkApprovalUndoEntries(data: {
  approvedIds: number[];
  updated: Array<{ id: number; version: number }>;
  previousStatuses?: Array<{ id: number; status: TranslationStatus }>;
}): BulkApprovalUndoEntry[] {
  const versionById = new Map(data.updated.map((row) => [row.id, row.version]));
  const statusById = new Map((data.previousStatuses ?? []).map((row) => [row.id, row.status]));
  const entries: BulkApprovalUndoEntry[] = [];
  for (const id of data.approvedIds) {
    const previousStatus = statusById.get(id);
    const approvedVersion = versionById.get(id);
    if (previousStatus && previousStatus !== 'approved' && approvedVersion !== undefined) {
      entries.push({ id, previousStatus, approvedVersion });
    }
  }
  return entries;
}
