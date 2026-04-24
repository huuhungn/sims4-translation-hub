import { NextResponse } from 'next/server';
import { count } from 'drizzle-orm';
import { db } from '@/db';
import { lot51StringSources } from '@/db/schema';
import { formatErrorResponse } from '@/lib/errors';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const [row] = await db.select({ count: count() }).from(lot51StringSources);

    return NextResponse.json({
      success: true,
      data: {
        totalRecords: Number(row?.count ?? 0),
      },
    });
  } catch (error) {
    const formatted = formatErrorResponse(error);
    return NextResponse.json({ success: false, error: formatted.error }, { status: formatted.status });
  }
}
