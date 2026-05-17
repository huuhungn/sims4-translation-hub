import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function POST() {
  return NextResponse.json(
    {
      success: false,
      error: {
        code: 'ENDPOINT_RETIRED',
        message:
          'Lot51 web-sync has been retired. Upload TS4 Extractor CSV exports in /upload or via POST /api/ingest/source.',
      },
    },
    { status: 410 }
  );
}
