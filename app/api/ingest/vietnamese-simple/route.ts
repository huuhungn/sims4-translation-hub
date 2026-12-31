import { NextResponse } from 'next/server';
import { z } from 'zod';
import { fail } from '@/app/api/_lib/api-response';
import { ingestSimpleVietnameseTranslations } from '@/services/dictionary.service';
import { AppError } from '@/lib/errors';

export const dynamic = 'force-dynamic';

const MAX_ROWS_PER_CHUNK = 1_500;

const simpleVietnameseRowSchema = z.object({
  Key: z.string().trim().min(1, 'Key is required.'),
  'Translated Text': z.string().trim().min(1, 'Translated Text is required.'),
});

const simpleVietnameseChunkSchema = z.object({
  rows: z.array(simpleVietnameseRowSchema).min(1).max(MAX_ROWS_PER_CHUNK),
  chunkIndex: z.number().int().min(1).optional(),
  totalChunks: z.number().int().min(1).optional(),
  importRunId: z.string().uuid().optional(),
  mode: z.enum(['merge_only', 'full_snapshot']).optional(),
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export async function POST(request: Request) {
  try {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw new AppError('Request body must be valid JSON.', 400, 'INVALID_JSON');
    }

    if (isRecord(rawBody) && Array.isArray(rawBody.rows)) {
      rawBody = {
        ...rawBody,
        rows: rawBody.rows.filter((row) => {
          if (!isRecord(row)) {
            return false;
          }

          const text = row['Translated Text'];
          const key = row['Key'];
          const isTextEmpty = text === undefined || text === null || String(text).trim() === '';
          const isKeyEmpty = key === undefined || key === null || String(key).trim() === '';
          return !isTextEmpty && !isKeyEmpty;
        }),
      };

      if ((rawBody as { rows: unknown[] }).rows.length === 0) {
        throw new AppError('No valid data rows found in the uploaded file.', 400, 'EMPTY_FILE');
      }
    }

    const body = simpleVietnameseChunkSchema.parse(rawBody);
    const result = await ingestSimpleVietnameseTranslations(body.rows, {
      importRunId: body.importRunId,
      chunkIndex: body.chunkIndex,
      totalChunks: body.totalChunks,
      mode: body.mode ?? 'merge_only',
    });

    return NextResponse.json({
      success: true,
      data: result,
      ...result,
      chunkIndex: body.chunkIndex,
      totalChunks: body.totalChunks,
    });
  } catch (error) {
    return fail(error);
  }
}
