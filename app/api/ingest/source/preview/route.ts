import { NextResponse } from 'next/server';
import { z } from 'zod';
import { fail } from '@/app/api/_lib/api-response';
import { AppError } from '@/lib/errors';
import { getDictionarySnapshotModeErrors } from '@/lib/dictionary-import-validation';
import {
  previewDictionarySourceSnapshot,
  previewDictionarySourceSnapshotScopes,
} from '@/services/dictionary.service';

export const dynamic = 'force-dynamic';

const MAX_PREVIEW_ROWS = 250_000;

const extractorPreviewRowSchema = z.object({
  Key: z.string().trim().min(1, 'Key is required.'),
  Pack: z.string().trim().min(1, 'Pack is required.'),
  Locale: z.string().trim().min(1, 'Locale is required.'),
});

const extractorPreviewScopeSchema = z.object({
  Pack: z.string().trim().min(1, 'Pack is required.'),
  Locale: z.string().trim().min(1, 'Locale is required.'),
  Keys: z.string().min(1, 'Keys are required.'),
});

const sourceSnapshotPreviewSchema = z.object({
  fullSnapshot: z.boolean().optional(),
  shape: z.enum(['single', 'multipart']).optional(),
  fileNames: z.array(z.string().trim().min(1)).optional(),
});

const sourcePreviewRowsSchema = z.object({
  rows: z.array(extractorPreviewRowSchema).min(1).max(MAX_PREVIEW_ROWS),
  snapshot: sourceSnapshotPreviewSchema,
});

const sourcePreviewScopesSchema = z.object({
  scopes: z.array(extractorPreviewScopeSchema).min(1),
  snapshot: sourceSnapshotPreviewSchema,
});

const sourcePreviewSchema = z.union([sourcePreviewRowsSchema, sourcePreviewScopesSchema]);

async function previewFromBody(body: z.infer<typeof sourcePreviewSchema>) {
  if ('rows' in body) {
    return await previewDictionarySourceSnapshot(body.rows);
  }

  return await previewDictionarySourceSnapshotScopes(body.scopes);
}

export async function POST(request: Request) {
  try {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw new AppError('Request body must be valid JSON.', 400, 'INVALID_JSON');
    }

    const body = sourcePreviewSchema.parse(rawBody);
    const snapshotErrors = getDictionarySnapshotModeErrors({
      mode: 'merge_mark_missing',
      snapshot: body.snapshot,
      requireUploadChunkMetadata: false,
    });
    if (snapshotErrors.length > 0) {
      throw new AppError(snapshotErrors.join(' '), 400, 'INVALID_FULL_SNAPSHOT');
    }

    const result = await previewFromBody(body);
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    return fail(error);
  }
}
