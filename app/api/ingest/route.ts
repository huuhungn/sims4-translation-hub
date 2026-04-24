import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  normalizeIngestPayload,
  resolveDefaultWorkspaceAssignment,
  upsertIngestedTranslation,
} from '@/services/translation.service';
import { formatErrorResponse, ValidationError } from '@/lib/errors';

export const dynamic = 'force-dynamic';

const ingestItemSchema = z.object({
  instanceId: z.string().trim().min(1),
  dlcTag: z.string().trim().optional(),
  englishText: z.string().trim().min(1),
  options: z.array(z.union([z.string(), z.number(), z.boolean()])).min(1),
});

const ingestPayloadSchema = z.array(ingestItemSchema);

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = ingestPayloadSchema.safeParse(body);

    if (!parsed.success) {
      throw new ValidationError('Payload must be a JSON array of translation items with instanceId, optional dlcTag, englishText, and options.');
    }

    const normalized = normalizeIngestPayload(parsed.data);
    if (normalized.length === 0) {
      throw new ValidationError('No valid translation items were found after normalization.');
    }

    const assignment = await resolveDefaultWorkspaceAssignment();

    let insertedCount = 0;
    let updatedCount = 0;

    for (const item of normalized) {
      const result = await upsertIngestedTranslation({
        ...item,
        projectId: assignment.projectId,
        fileId: assignment.fileId,
      });

      if (result.created) {
        insertedCount += 1;
      } else {
        updatedCount += 1;
      }
    }

    return NextResponse.json({
      success: true,
      message: `Processed ${normalized.length} canonical strings.`,
      data: {
        canonicalCount: normalized.length,
        insertedCount,
        updatedCount,
      },
    });
  } catch (error) {
    console.error('Ingestion Error:', error);
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
