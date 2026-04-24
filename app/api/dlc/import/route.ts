import { NextRequest, NextResponse } from 'next/server';
import { importDlcXmlRules } from '@/services/dlc-context.service';
import { formatErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get('file');
    const dlcTag = String(formData.get('dlcTag') ?? '').trim();
    const displayName = String(formData.get('displayName') ?? '').trim();
    const categoryTag = String(formData.get('categoryTag') ?? '').trim();

    if (!(file instanceof File)) {
      return NextResponse.json(
        { success: false, error: { message: 'XML file is required.' } },
        { status: 400 }
      );
    }

    const xmlContent = await file.text();
    const result = await importDlcXmlRules({
      fileName: file.name,
      xmlContent,
      dlcTag,
      displayName: displayName || dlcTag,
      categoryTag: categoryTag || null,
    });

    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
