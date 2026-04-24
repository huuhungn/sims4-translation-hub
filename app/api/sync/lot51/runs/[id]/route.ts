import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(
    {
      success: false,
      error: {
        code: 'ENDPOINT_RETIRED',
        message:
          'Lot51 web-sync run detail endpoint is retired. Manual dictionary upload replaces automated sync runs.',
      },
    },
    { status: 410 }
  );
}
