import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  exportWorkspacePackage,
  exportWorkspacePackageBundle,
  exportWorkspaceStbl,
  preflightWorkspacePacks,
  preflightWorkspaceStbl,
} from '@/services/workspace.service';
import { formatErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';

const exportQuerySchema = z.object({
  fileId: z.string().uuid().optional(),
  fileIds: z.array(z.string().uuid()).min(1).max(500).optional(),
  format: z.enum(['stbl', 'package']).default('stbl'),
});

function toBody(binary: Uint8Array): ArrayBuffer {
  const body = new ArrayBuffer(binary.byteLength);
  new Uint8Array(body).set(binary);
  return body;
}

export async function GET(request: NextRequest) {
  try {
    const query = exportQuerySchema.safeParse({
      fileId:
        request.nextUrl.searchParams.get('file_id') ??
        request.nextUrl.searchParams.get('fileId') ??
        undefined,
      // file_ids=a,b,c bundles several packs into one .package.
      fileIds: request.nextUrl.searchParams
        .get('file_ids')
        ?.split(',')
        .map((id) => id.trim())
        .filter(Boolean),
      format: request.nextUrl.searchParams.get('format') ?? undefined,
    });
    const preflightOnly = request.nextUrl.searchParams.get('preflight') === '1';
    const testMode = request.nextUrl.searchParams.get('test') === '1';

    if (testMode && query.success && query.data.format !== 'package') {
      return NextResponse.json(
        {
          success: false,
          error: { code: 'VALIDATION_ERROR', message: 'test=1 requires format=package.' },
        },
        { status: 400 }
      );
    }

    // Marks a response as a test build so it is never mistaken for a shippable file.
    const testHeaders: Record<string, string> = testMode ? { 'X-Export-Test-Mode': '1' } : {};

    if (query.success && query.data.fileIds) {
      const fileIds = [...new Set(query.data.fileIds)];
      if (preflightOnly) {
        return NextResponse.json({ success: true, data: await preflightWorkspacePacks(fileIds) });
      }
      if (query.data.format !== 'package') {
        return NextResponse.json(
          {
            success: false,
            error: { code: 'VALIDATION_ERROR', message: 'Exporting several packs at once requires format=package.' },
          },
          { status: 400 }
        );
      }

      const bundle = await exportWorkspacePackageBundle(fileIds, testMode);
      return new NextResponse(toBody(bundle.binary), {
        headers: {
          ...testHeaders,
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': `attachment; filename="${bundle.filename}"`,
          'X-Export-Record-Count': String(bundle.recordCount),
          'X-Export-Warning-Count': String(bundle.warningCount),
          'X-Export-Pack-Count': String(bundle.packCount),
          'X-Export-Skipped-Count': String(bundle.skippedPacks.length),
          // Capped so the header stays small; the count above carries the full total.
          'X-Export-Skipped-Packs': bundle.skippedPacks.slice(0, 20).join(','),
        },
      });
    }

    if (!query.success || !query.data.fileId) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: query.success
              ? 'file_id is required to export a workspace file.'
              : 'file_id must be a UUID, file_ids a comma-separated list of up to 500 UUIDs, and format stbl or package.',
          },
        },
        { status: 400 }
      );
    }
    const parsed = { ...query.data, fileId: query.data.fileId };

    if (preflightOnly) {
      return NextResponse.json({ success: true, data: await preflightWorkspaceStbl(parsed.fileId) });
    }

    const exported =
      parsed.format === 'package'
        ? await exportWorkspacePackage(parsed.fileId, testMode)
        : await exportWorkspaceStbl(parsed.fileId);

    return new NextResponse(toBody(exported.binary), {
      headers: {
        ...testHeaders,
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
