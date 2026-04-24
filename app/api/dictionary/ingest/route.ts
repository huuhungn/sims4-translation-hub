import { NextResponse } from 'next/server';
import { z } from 'zod';
import { formatDebugErrorResponse } from '@/lib/errors';
import { ingestDictionaryPayload } from '@/services/dictionary.service';

export const dynamic = 'force-dynamic';

const MAX_ROWS_PER_CHUNK = 1_500;

const extractorCsvRowSchema = z.object({
  Key: z.string().trim().min(1, 'Key is required.'),
  Pack: z.string().trim().min(1, 'Pack is required.'),
  Locale: z.string().trim().min(1, 'Locale is required.'),
  'Source Text': z.string().trim().min(1, 'Source Text is required.'),
});

const ingestChunkSchema = z.object({
  rows: z.array(extractorCsvRowSchema).min(1).max(MAX_ROWS_PER_CHUNK),
  chunkIndex: z.number().int().min(1).optional(),
  totalChunks: z.number().int().min(1).optional(),
});

function zodIssues(error: z.ZodError) {
  return error.issues.map((issue) => ({
    path: issue.path,
    message: issue.message,
    code: issue.code,
  }));
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const parsed = ingestChunkSchema.safeParse(body);

    if (!parsed.success) {
      const validationErrors = zodIssues(parsed.error);

      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: `Payload must include 1-${MAX_ROWS_PER_CHUNK} parsed CSV rows with Key, Pack, Locale, and Source Text.`,
            validationErrors,
            errors: validationErrors,
          },
          validationErrors,
          errors: validationErrors,
        },
        { status: 400 }
      );
    }

    const payloadRows = parsed.data.rows.map((row) => ({
      instanceId: row.Key,
      pack: row.Pack,
      locale: row.Locale,
      value: row['Source Text'],
    }));
    const result = await ingestDictionaryPayload(payloadRows);

    return NextResponse.json({
      success: true,
      ...result,
      chunkIndex: parsed.data.chunkIndex,
      totalChunks: parsed.data.totalChunks,
    });
  } catch (error) {
    console.error('Dictionary ingest route failed:', error);
    const formatted = formatDebugErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
