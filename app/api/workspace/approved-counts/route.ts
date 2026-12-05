import { NextResponse } from 'next/server';
import { getApprovedCountsByFile } from '@/services/project.service';
import { formatErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const data = await getApprovedCountsByFile();
    return NextResponse.json({ success: true, data });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
