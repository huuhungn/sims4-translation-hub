import { NextResponse } from 'next/server';
import { formatErrorResponse } from '@/lib/errors';
import { getDictionaryStats } from '@/services/dictionary-strings.service';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    return NextResponse.json({ success: true, data: await getDictionaryStats() });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
