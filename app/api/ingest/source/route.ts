import { NextResponse } from 'next/server';
import { z } from 'zod';
import { fail } from '@/lib/api-response';
import { AppError } from '@/lib/errors';
import { ingestSourceDictionaryPayload } from '@/services/dictionary.service';

export const dynamic = 'force-dynamic';

const MAX_ROWS_PER_CHUNK = 1_500;

const extractorCsvRowSchema = z.object({
  Key: z.string().trim().min(1, 'Key is required.'),
  Pack: z.string().trim().min(1, 'Pack is required.'),
  Locale: z.string().trim().min(1, 'Locale is required.'),
  'Source Text': z.string().trim().min(1, 'Source Text is required.'),
});

const sourceChunkSchema = z.object({
  rows: z.array(extractorCsvRowSchema).min(1).max(MAX_ROWS_PER_CHUNK),
  chunkIndex: z.number().int().min(1).optional(),
  totalChunks: z.number().int().min(1).optional(),
  importRunId: z.string().uuid().optional(),
  mode: z.enum(['merge', 'merge_mark_missing']).optional().default('merge_mark_missing'),
});

type SourceRowsPayload = {
  rows: Array<Record<string, unknown>>;
};

function hasSourceRowsPayload(value: unknown): value is SourceRowsPayload {
  return typeof value === 'object' && value !== null && Array.isArray((value as SourceRowsPayload).rows);
}

export async function POST(request: Request) {
  try {
    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      throw new AppError('Request body must be valid JSON.', 400, 'INVALID_JSON');
    }

    if (hasSourceRowsPayload(rawBody)) {
      const filteredRows = rawBody.rows.filter((row) => {
        const text = row['Source Text'];
        const key = row['Key'];
        const isTextEmpty = text === undefined || text === null || String(text).trim() === '';
        const isKeyEmpty = key === undefined || key === null || String(key).trim() === '';
        return !isTextEmpty && !isKeyEmpty;
      });

      rawBody = {
        ...rawBody,
        rows: filteredRows,
      };

      if (filteredRows.length === 0) {
        throw new AppError('No valid data rows found in the uploaded file.', 400, 'EMPTY_FILE');
      }
    }

    const body = sourceChunkSchema.parse(rawBody);
    const payloadRows = body.rows.map((row) => ({
      instanceId: row.Key,
      pack: row.Pack,
      locale: row.Locale,
      value: row['Source Text'],
    }));
    const result = await ingestSourceDictionaryPayload(payloadRows, {
      importRunId: body.importRunId,
      chunkIndex: body.chunkIndex,
      totalChunks: body.totalChunks,
      mode: body.mode,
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
