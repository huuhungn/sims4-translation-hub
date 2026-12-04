import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { exportWorkspacePackage, exportWorkspaceStbl, preflightWorkspaceStbl } from '@/services/workspace.service';
import { formatErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';

const exportQuerySchema = z.object({
  fileId: z.string().uuid().optional(),
  format: z.enum(['stbl', 'package']).default('stbl'),
});

export async function GET(request: NextRequest) {
  try {
    const query = exportQuerySchema.safeParse({
      fileId:
        request.nextUrl.searchParams.get('file_id') ??
        request.nextUrl.searchParams.get('fileId') ??
        undefined,
      format: request.nextUrl.searchParams.get('format') ?? undefined,
    });

    if (!query.success || !query.data.fileId) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: query.success
              ? 'file_id is required to export a workspace file.'
              : 'file_id must be a UUID and format must be stbl or package.',
          },
        },
        { status: 400 }
      );
    }
    const parsed = { ...query.data, fileId: query.data.fileId };

    if (request.nextUrl.searchParams.get('preflight') === '1') {
      return NextResponse.json({ success: true, data: await preflightWorkspaceStbl(parsed.fileId) });
    }

    const exported =
      parsed.format === 'package'
        ? await exportWorkspacePackage(parsed.fileId)
        : await exportWorkspaceStbl(parsed.fileId);

    const body = new ArrayBuffer(exported.binary.byteLength);
    new Uint8Array(body).set(exported.binary);

    return new NextResponse(body, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${exported.filename}"`,
        'X-Export-Record-Count': String(exported.recordCount),
        'X-Export-Warning-Count': String(exported.preflight.warningCount),
      },
    });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
