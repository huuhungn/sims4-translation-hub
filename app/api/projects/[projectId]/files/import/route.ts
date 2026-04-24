import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { formatErrorResponse, ValidationError } from '@/lib/errors';
import { parseTabularArrayBuffer } from '@/lib/tabular-upload';
import {
  buildProjectSourceRecordsFromJson,
  buildProjectSourceRecordsFromSheet,
  type ProjectSourceColumnMapping,
} from '@/lib/project-source-import';
import { importProjectSourceStrings } from '@/services/project-source.service';
import { createProjectFileFromUpload } from '@/services/project.service';

export const dynamic = 'force-dynamic';

const paramsSchema = z.object({
  projectId: z.string().uuid(),
});

const mappingSchema = z.object({
  instanceId: z.string().trim().min(1).nullable(),
  englishText: z.string().trim().min(1).nullable(),
});

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ projectId: string }> }
) {
  try {
    const params = paramsSchema.parse(await context.params);
    const formData = await request.formData();
    const rawFileId = String(formData.get('fileId') ?? '').trim();
    const fileId = rawFileId ? z.string().uuid().parse(rawFileId) : null;
    const file = formData.get('file');

    if (!(file instanceof File)) {
      throw new ValidationError('A file is required in "file".');
    }

    const normalizedName = file.name.trim().toLowerCase();
    let records;

    if (normalizedName.endsWith('.json') || file.type.includes('json')) {
      const rawJson = await file.text();
      if (!rawJson.trim()) {
        throw new ValidationError('Uploaded JSON file is empty.');
      }
      records = buildProjectSourceRecordsFromJson(JSON.parse(rawJson));
    } else if (
      normalizedName.endsWith('.csv') ||
      normalizedName.endsWith('.xls') ||
      normalizedName.endsWith('.xlsx')
    ) {
      const sheet = parseTabularArrayBuffer({
        buffer: await file.arrayBuffer(),
        filename: file.name,
      });
      const mappingValue = String(formData.get('columnMapping') ?? '').trim();
      const parsedMapping: ProjectSourceColumnMapping | undefined = mappingValue
        ? mappingSchema.parse(JSON.parse(mappingValue))
        : undefined;
      records = buildProjectSourceRecordsFromSheet(sheet, parsedMapping).records;
    } else {
      throw new ValidationError('Unsupported file type. Use .json, .csv, .xls, or .xlsx.');
    }

    const resolvedFile =
      fileId
        ? { id: fileId, created: false }
        : {
            id: (
              await createProjectFileFromUpload({
                projectId: params.projectId,
                originalFilename: file.name,
              })
            ).id,
            created: true,
          };

    const result = await importProjectSourceStrings({
      projectId: params.projectId,
      fileId: resolvedFile.id,
      records,
    });

    return NextResponse.json({
      success: true,
      data: {
        ...result,
        fileCreated: resolvedFile.created,
      },
    });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
