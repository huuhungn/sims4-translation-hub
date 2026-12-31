import { NextResponse } from 'next/server';
import { z } from 'zod';
import { fail, parseJson } from '@/app/api/_lib/api-response';
import { ingestTranslationDictionaryPayload } from '@/services/dictionary.service';

export const dynamic = 'force-dynamic';

const MAX_ROWS_PER_CHUNK = 1_500;

const extractorCsvRowSchema = z.object({
  Key: z.string().trim().min(1, 'Key is required.'),
  Pack: z.string().trim().min(1, 'Pack is required.'),
  Locale: z.string().trim().min(1, 'Locale is required.'),
  'Source Text': z.string().refine((value) => value.trim().length > 0, 'Source Text is required.'),
});

const translationChunkSchema = z.object({
  rows: z.array(extractorCsvRowSchema).min(1).max(MAX_ROWS_PER_CHUNK),
  chunkIndex: z.number().int().min(1).optional(),
  totalChunks: z.number().int().min(1).optional(),
});

export async function POST(request: Request) {
  try {
    const body = await parseJson(request, translationChunkSchema);
    const payloadRows = body.rows.map((row) => ({
      instanceId: row.Key,
      pack: row.Pack,
      locale: row.Locale,
      value: row['Source Text'],
    }));
    const result = await ingestTranslationDictionaryPayload(payloadRows);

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
