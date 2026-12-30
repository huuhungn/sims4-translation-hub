import { z } from 'zod';
import { TRANSLATION_STATUSES } from '@/types';

/** The scope of a filter delete, the same for the confirmation request and for the delete itself. */
export const bulkDeleteScopeSchema = z.object({
  scope: z.literal('all'),
  filters: z
    // Strict: a filter this delete does not know must refuse it, not widen it.
    .strictObject({
      fileId: z.string().uuid().optional(),
      status: z.enum(TRANSLATION_STATUSES).optional(),
      search: z.string().trim().max(300).optional(),
    })
    .optional()
    .default({}),
  // Approved and human_edited rows are kept unless this is true; the workspace page never sends it.
  includeApproved: z.boolean().optional(),
});
