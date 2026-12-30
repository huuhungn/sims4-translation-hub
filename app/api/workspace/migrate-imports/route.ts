import { NextResponse } from 'next/server';
import { formatErrorResponse } from '@/lib/errors';
import { migrateImports } from '@/services/workspace/migrate-imports.service';

export const dynamic = 'force-dynamic';

export async function POST() {
  try {
    return NextResponse.json({ success: true, data: await migrateImports() });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
