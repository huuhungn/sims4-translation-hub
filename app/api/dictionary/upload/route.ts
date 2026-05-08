import { NextResponse } from 'next/server';
import { z } from 'zod';
import { formatDebugErrorResponse, ValidationError } from '@/lib/errors';
import { ingestDictionaryPayload } from '@/services/dictionary.service';
import {
  buildDictionaryPayloadFromRows,
  getDictionaryColumnMappingIssues,
  hasDuplicateDictionaryColumnMapping,
  suggestDictionaryColumnMapping,
  type DictionaryColumnMapping,
} from '@/lib/dictionary-import';
import { parseTabularArrayBuffer } from '@/lib/tabular-upload';

export const dynamic = 'force-dynamic';

const MAX_ROWS_PER_CHUNK = 1_500;

const extractorCsvRowSchema = z.object({
  Key: z.string().trim().min(1, 'Key is required.'),
  Pack: z.string().trim().min(1, 'Pack is required.'),
  Locale: z.string().trim().min(1, 'Locale is required.'),
  'Source Text': z.string().trim().min(1, 'Source Text is required.'),
});

const jsonChunkEnvelopeSchema = z.object({
  rows: z.array(z.record(z.string(), z.unknown())).min(1).max(MAX_ROWS_PER_CHUNK),
  chunkIndex: z.number().int().min(1).optional(),
  totalChunks: z.number().int().min(1).optional(),
  importRunId: z.string().uuid().optional(),
  mode: z.enum(['merge', 'merge_mark_missing']).optional().default('merge_mark_missing'),
});

function zodIssues(error: z.ZodError) {
  return error.issues.map((issue) => ({
    path: issue.path,
    message: issue.message,
    code: issue.code,
  }));
}

function parseJsonChunk(body: unknown) {
  const normalizedBody = Array.isArray(body)
    ? {
        rows: body,
        chunkIndex: undefined,
        totalChunks: undefined,
      }
    : body;
  const parsed = jsonChunkEnvelopeSchema.safeParse(normalizedBody);

  if (!parsed.success) {
    const validationErrors = zodIssues(parsed.error);

    return {
      ok: false as const,
      response: NextResponse.json(
        {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: `Payload must be JSON with 1-${MAX_ROWS_PER_CHUNK} dictionary rows.`,
            validationErrors,
            errors: validationErrors,
          },
          validationErrors,
          errors: validationErrors,
        },
        { status: 400 }
      ),
    };
  }

  const exactExtractorRows = z.array(extractorCsvRowSchema).safeParse(parsed.data.rows);
  const payload = exactExtractorRows.success
    ? exactExtractorRows.data.map((row) => ({
        instanceId: row.Key,
        pack: row.Pack,
        locale: row.Locale,
        value: row['Source Text'],
      }))
    : parsed.data.rows;

  return {
    ok: true as const,
    payload,
    chunkIndex: parsed.data.chunkIndex,
    totalChunks: parsed.data.totalChunks,
    importRunId: parsed.data.importRunId,
    mode: parsed.data.mode,
  };
}

async function parseMultipartUpload(request: Request) {
  const formData = await request.formData();
  const file = formData.get('file');

  if (!(file instanceof File)) {
    throw new ValidationError('A file is required in "file".');
  }

  const normalizedName = file.name.trim().toLowerCase();
  const fallbackLocale = String(formData.get('fallbackLocale') ?? '').trim() || undefined;
  const fallbackPackTag = String(formData.get('fallbackPackTag') ?? '').trim() || undefined;
  let payload: unknown;

  if (normalizedName.endsWith('.json') || file.type.includes('json')) {
    const rawJson = await file.text();
    if (!rawJson.trim()) {
      throw new ValidationError('Uploaded JSON file is empty.');
    }

    try {
      payload = JSON.parse(rawJson);
    } catch {
      throw new ValidationError('Uploaded file is not valid JSON.');
    }
  } else if (
    normalizedName.endsWith('.csv') ||
    normalizedName.endsWith('.xlsx')
  ) {
    const sheet = await parseTabularArrayBuffer({
      buffer: await file.arrayBuffer(),
      filename: file.name,
    });
    const mappingInput = String(formData.get('columnMapping') ?? '').trim();
    const suggestedMapping = suggestDictionaryColumnMapping(sheet.headers);
    let mapping: DictionaryColumnMapping;

    if (mappingInput) {
      try {
        mapping = {
          ...suggestedMapping,
          ...(JSON.parse(mappingInput) as DictionaryColumnMapping),
        };
      } catch {
        throw new ValidationError('columnMapping must be valid JSON when provided.');
      }
    } else {
      mapping = suggestedMapping;
    }

    const issues = getDictionaryColumnMappingIssues(mapping);
    if (issues.length > 0) {
      throw new ValidationError(`Missing required column mapping: ${issues.join(', ')}.`);
    }

    if (hasDuplicateDictionaryColumnMapping(mapping)) {
      throw new ValidationError('Each mapped field must point to a different spreadsheet column.');
    }

    payload = buildDictionaryPayloadFromRows(sheet.rows, mapping);
  } else {
    throw new ValidationError('Unsupported file type. Use .json, .csv, or .xlsx. Legacy .xls is not supported.');
  }

  return {
    payload,
    fallbackLocale,
    fallbackPackTag,
  };
}

export async function POST(request: Request) {
  try {
    const contentType = request.headers.get('content-type') ?? '';
    let payload: unknown;
    let fallbackLocale: string | undefined;
    let fallbackPackTag: string | undefined;
    let chunkIndex: number | undefined;
    let totalChunks: number | undefined;
    let importRunId: string | undefined;
    let mode: 'merge' | 'merge_mark_missing' | undefined;
    const isJsonChunk = contentType.includes('application/json');

    if (isJsonChunk) {
      const body = await request.json();
      const parsed = parseJsonChunk(body);

      if (!parsed.ok) {
        return parsed.response;
      }

      payload = parsed.payload;
      chunkIndex = parsed.chunkIndex;
      totalChunks = parsed.totalChunks;
      importRunId = parsed.importRunId;
      mode = parsed.mode;
    } else if (contentType.includes('multipart/form-data')) {
      const parsed = await parseMultipartUpload(request);
      payload = parsed.payload;
      fallbackLocale = parsed.fallbackLocale;
      fallbackPackTag = parsed.fallbackPackTag;
    } else {
      throw new ValidationError('Unsupported content type. Send application/json chunks or multipart/form-data.');
    }

    const result = await ingestDictionaryPayload(payload, {
      fallbackLocale,
      fallbackPackTag,
      importRunId,
      chunkIndex,
      totalChunks,
      mode,
    });
    return NextResponse.json({
      success: true,
      data: result,
      ...result,
      chunkIndex,
      totalChunks,
    });
  } catch (error) {
    console.error('Dictionary upload route failed:', error);
    const formatted = formatDebugErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
