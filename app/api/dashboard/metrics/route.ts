import { NextResponse } from 'next/server';
import { formatErrorResponse } from '@/lib/errors';
import { getDashboardMetrics } from '@/services/dashboard.service';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const data = await getDashboardMetrics();
    return NextResponse.json({ success: true, data });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
